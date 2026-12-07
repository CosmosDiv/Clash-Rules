import { createHmac } from "node:crypto";
import { discoverSources, updateSourceRegistry } from "./source_discovery.mjs";

const clone = value => JSON.parse(JSON.stringify(value));

function stableConnection(value) {
  if (Array.isArray(value)) return `[${value.map(stableConnection).join(",")}]`;
  if (value && typeof value === "object") {
    const fields = Object.entries(value)
      .filter(([key]) => key !== "name" && !key.startsWith("_") && !/^p\d/i.test(key)
        && !["dialer-proxy", "underlying-proxy", "detour", "prev_hop", "chain"].includes(key))
      .sort(([a], [b]) => a.localeCompare(b));
    return `{${fields.map(([key, item]) => `${JSON.stringify(key)}:${stableConnection(item)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function hmac(key, value) { return createHmac("sha256", key).update(value).digest("hex").slice(0, 32); }
function isProxyList(value) { return Array.isArray(value) ? value : []; }
function validRegion(value) { return typeof value === "string" && value !== "Unknown" && /^[A-Z0-9_-]{2,12}$/.test(value); }
function normalizePreviousRows(rows) {
  return rows.map(row => {
    const normalized = { ...row };
    normalized.p5NodeId ||= row.p1NodeId;
    normalized.p5SourceId ||= row.p1SourceId;
    if (!normalized.p5Structured && row.p1OriginalName) normalized.p5Structured = { originalName: row.p1OriginalName };
    if (!normalized.p5Detection && row.p1Detection) normalized.p5Detection = clone(row.p1Detection);
    for (const key of Object.keys(normalized)) if (/^p1/i.test(key)) delete normalized[key];
    return normalized;
  }).filter(row => row.p5NodeId && row.p5SourceId);
}

function normalizePreviousManifest(nodes) {
  return nodes.map(node => ({
    ...node,
    nodeId: node.nodeId || node.p1NodeId,
    sourceId: node.sourceId || node.p1SourceId,
    sourceName: node.sourceName || node.sourceId || node.p1SourceId || "",
  })).filter(node => node.nodeId && node.sourceId);
}

function fetchRecord(value) {
  if (Array.isArray(value)) return { nodes: value, cacheState: "unknown", remoteFreshness: "unknown" };
  if (!value || !Array.isArray(value.nodes)) throw new Error("SOURCE_RESPONSE_INVALID");
  return value;
}

function retainRows(rows, nextRowsById, manifestById, oldManifestById) {
  for (const row of rows) {
    nextRowsById.set(row.p5NodeId, row);
    const manifest = oldManifestById.get(row.p5NodeId);
    if (manifest) manifestById.set(row.p5NodeId, manifest);
  }
}

/** Pure refresh pipeline. Fetching and normalization are injected by the Sub-Store Operator. */
export async function refreshSources({
  db, hmacKey, registry = {}, excludedNames = [], excludedSourceIds = [], previousA1 = {}, previousA2 = {},
  fetchSource, standardize, now = Date.now(), onlySourceId = null, trustedEmptySourceIds = [],
  protectedSourceIds = [], protectedNodeIds = [], protectedConnectionFingerprints = [],
}) {
  if (typeof fetchSource !== "function" || typeof standardize !== "function") throw new Error("REFRESH_DEPENDENCIES_REQUIRED");
  if (![protectedSourceIds, protectedNodeIds, protectedConnectionFingerprints].every(Array.isArray)
      || protectedSourceIds.some(id => typeof id !== "string" || !id)
      || protectedNodeIds.some(id => typeof id !== "string" || !id)
      || protectedConnectionFingerprints.some(value => typeof value !== "string" || !/^[a-f0-9]{32}$/.test(value))) {
    throw new Error("PROTECTED_SOURCES_INVALID");
  }
  const oldRows = normalizePreviousRows(isProxyList(previousA1.nodes));
  const oldManifest = normalizePreviousManifest(isProxyList(previousA2.nodes));
  const previousStates = new Map((previousA2.sourceStates || []).map(state => [state.sourceId, state]));
  const oldRowsBySource = new Map();
  for (const row of oldRows) {
    const rows = oldRowsBySource.get(row.p5SourceId) || [];
    rows.push(row); oldRowsBySource.set(row.p5SourceId, rows);
  }
  const oldManifestById = new Map(oldManifest.map(node => [node.nodeId, node]));
  let discovery = discoverSources(db, { hmacKey, registry, excludedNames, excludedSourceIds, previousNodes: oldRows });
  const readded = discovery.sources.filter(source => previousStates.get(source.sourceId)?.status === "removed");
  if (readded.length) {
    const fingerprintToSourceId = { ...(registry.fingerprintToSourceId || {}) };
    const identityCandidatesByFingerprint = { ...(registry.identityCandidatesByFingerprint || {}) };
    for (const source of readded) {
      fingerprintToSourceId[source.fingerprint] = `src_${hmac(hmacKey, `source-readded-v1\0${source.fingerprint}\0${now}`)}`;
      delete identityCandidatesByFingerprint[source.fingerprint];
    }
    registry = { ...registry, schemaVersion: "source-registry/v1", fingerprintToSourceId, identityCandidatesByFingerprint };
    discovery = discoverSources(db, { hmacKey, registry, excludedNames, excludedSourceIds, previousNodes: oldRows });
  }
  const sourceToRefresh = onlySourceId
    ? discovery.sources.filter(source => source.sourceId === onlySourceId)
    : discovery.sources;
  if (onlySourceId && sourceToRefresh.length !== 1) throw new Error("SOURCE_NOT_FOUND_OR_EXCLUDED");

  const currentIds = new Set(discovery.sources.map(source => source.sourceId));
  const identityCandidateIds = new Set(discovery.sources.flatMap(source => source.identityCandidates || []));
  const sourceStates = [], sourceResults = [], nextRowsById = new Map(), manifestById = new Map();
  let feedFetches = 0, standardizerRuns = 0;
  const trustedEmpty = new Set(trustedEmptySourceIds);
  const protectedSourceSet = new Set(protectedSourceIds), protectedNodeSet = new Set(protectedNodeIds);
  const protectedConnectionSet = new Set(protectedConnectionFingerprints);
  const protectedHistoricalSourceIds = new Set(protectedSourceSet);
  for (const row of oldRows) {
    if (protectedSourceSet.has(row.p5SourceId) || protectedNodeSet.has(row.p5NodeId)
        || protectedConnectionSet.has(row.p5ConnectionFingerprint) || row.p5Protected === true) {
      protectedHistoricalSourceIds.add(row.p5SourceId);
    }
  }
  const protectedIdentityReviewSourceIds = new Set(discovery.sources
    .filter(source => source.identityReviewRequired
      && (source.identityCandidates || []).some(sourceId => protectedHistoricalSourceIds.has(sourceId)))
    .map(source => source.sourceId));
  const attemptedAt = new Date(now).toISOString();

  for (const source of discovery.sources) {
    const previousRows = oldRowsBySource.get(source.sourceId) || [];
    const oldState = previousStates.get(source.sourceId) || {};
    if (onlySourceId && source.sourceId !== onlySourceId) {
      retainRows(previousRows, nextRowsById, manifestById, oldManifestById);
      sourceStates.push({
        ...oldState, sourceId: source.sourceId, status: oldState.status || "notRefreshed",
        nodeCount: previousRows.length, lastGoodUsed: false,
        identityReviewRequired: Boolean(source.identityReviewRequired || oldState.identityReviewRequired),
        protectedIdentityReview: protectedIdentityReviewSourceIds.has(source.sourceId),
        identityFingerprint: source.identityFingerprint, identityCandidates: source.identityCandidates,
        identityCandidateDetails: source.identityCandidates.map(candidateId => {
          const state = previousStates.get(candidateId) || {};
          return { sourceId: candidateId, sourceName: state.sourceName || "", nodeCount: oldRowsBySource.get(candidateId)?.length || 0 };
        }),
      });
      sourceResults.push({ sourceId: source.sourceId, status: "notRefreshed", feedFetches: 0, rawRows: 0, uniqueNodes: previousRows.length, lastGoodUsed: false });
      continue;
    }

    try {
      feedFetches++;
      const fetched = fetchRecord(await fetchSource(source));
      const proxies = fetched.nodes;
      if (proxies.some(proxy => !proxy || typeof proxy !== "object" || Array.isArray(proxy) || typeof proxy.name !== "string" || !proxy.name || typeof proxy.type !== "string" || !proxy.type)) {
        throw new Error("SOURCE_RESPONSE_NODE_INVALID");
      }
      if (!proxies.length && !trustedEmpty.has(source.sourceId)) {
        retainRows(previousRows, nextRowsById, manifestById, oldManifestById);
        sourceStates.push({
          ...oldState, sourceId: source.sourceId, status: previousRows.length ? "emptyUnconfirmed" : "firstEmptyUnconfirmed",
          lastAttemptAt: attemptedAt, lastValidAt: oldState.lastValidAt || oldState.lastSuccessAt || null,
          lastRemoteSuccessAt: oldState.lastRemoteSuccessAt || null,
          lastSuccessAt: oldState.lastSuccessAt || null, cacheState: fetched.cacheState || "unknown",
          cacheValueChanged: Boolean(fetched.cacheValueChanged),
          freshness: "unknown", nodeCount: previousRows.length, lastGoodUsed: Boolean(previousRows.length),
          identityReviewRequired: Boolean(source.identityReviewRequired), protectedIdentityReview: protectedIdentityReviewSourceIds.has(source.sourceId), identityFingerprint: source.identityFingerprint,
          identityCandidates: source.identityCandidates,
          identityCandidateDetails: source.identityCandidates.map(candidateId => {
            const state = previousStates.get(candidateId) || {};
            return { sourceId: candidateId, sourceName: state.sourceName || "", nodeCount: oldRowsBySource.get(candidateId)?.length || 0 };
          }),
        });
        sourceResults.push({ sourceId: source.sourceId, status: previousRows.length ? "emptyUnconfirmed" : "firstEmptyUnconfirmed", feedFetches: 1, rawRows: 0, uniqueNodes: previousRows.length, lastGoodUsed: Boolean(previousRows.length) });
        continue;
      }

      const nextForSource = [], manifestForSource = new Map();
      const identityOccurrences = new Map(), identityNames = new Map(), identityRegions = new Map();
      let standardizerOutputRows = 0, standardizerExcludedRows = 0;
      if (proxies.length) {
        standardizerRuns++;
        const analyzed = await standardize(proxies.map(proxy => ({ ...proxy })), source.sourceId);
        if (!analyzed || !Array.isArray(analyzed.nodes) || !Array.isArray(analyzed.excluded)) throw new Error("STANDARDIZER_RESULT_INVALID");
        standardizerOutputRows = analyzed.nodes.length;
        standardizerExcludedRows = analyzed.excluded.length;
        const seenIndexes = new Set();
        for (const meta of analyzed.nodes) {
          if (!Number.isInteger(meta?.index) || meta.index < 0 || meta.index >= proxies.length || seenIndexes.has(meta.index)) throw new Error("STANDARDIZER_RESULT_INVALID");
          seenIndexes.add(meta.index);
        }
        const excluded = new Set(analyzed.excluded.map(item => item?.index));
        for (const meta of analyzed.nodes) {
          const raw = proxies[meta.index];
          if (excluded.has(meta.index)) continue;
          const connection = stableConnection(raw);
          const nodeId = `nd_${hmac(hmacKey, `node-v1\0${source.sourceId}\0${connection}`)}`;
          identityOccurrences.set(nodeId, (identityOccurrences.get(nodeId) || 0) + 1);
          if (meta.originalName) {
            const names = identityNames.get(nodeId) || new Set();
            names.add(meta.originalName); identityNames.set(nodeId, names);
          }
          const regions = identityRegions.get(nodeId) || new Set();
          regions.add(meta.region || "Unknown"); identityRegions.set(nodeId, regions);
          const old = oldRows.find(row => row.p5NodeId === nodeId) || {};
          const previous = oldManifestById.get(nodeId) || {};
          const declaredRegion = validRegion(meta.region) ? meta.region
            : validRegion(old.p5Structured?.declaredRegion || old.p5Structured?.region) ? (old.p5Structured.declaredRegion || old.p5Structured.region) : "Unknown";
          const priorDetection = old.p5Detection;
          const measuredRegion = validRegion(previous.measuredRegion) ? previous.measuredRegion
            : priorDetection?.status === "measured" && validRegion(priorDetection.country) ? priorDetection.country
              : previous.testedAt && validRegion(previous.region) ? previous.region : null;
          const effectiveRegion = measuredRegion || declaredRegion;
          const connectionFingerprint = hmac(hmacKey, `connection-v1\0${connection}`);
          const oldConnectionFingerprint = old.p5ConnectionFingerprint || (Object.keys(old).length
            ? hmac(hmacKey, `connection-v1\0${stableConnection(old)}`) : null);
          const isProtected = protectedSourceSet.has(source.sourceId) || protectedIdentityReviewSourceIds.has(source.sourceId) || protectedNodeSet.has(nodeId)
            || protectedConnectionSet.has(connectionFingerprint) || old.p5Protected === true;
          const row = {
            ...raw, p5NodeId: nodeId, p5SourceId: source.sourceId,
            p5ConnectionFingerprint: connectionFingerprint,
            ...(isProtected ? { p5Protected: true } : {}),
            p5StandardizerVersion: analyzed.version || "3.0.0-rc2",
            p5Structured: {
              source: source.sourceId, originalName: meta.originalName || "", standardizedName: meta.displaySuggestion || "",
              region: declaredRegion, declaredRegion, measuredRegion, effectiveRegion,
              multiplier: meta.multiplier || null,
              attributes: {
                network: [...(meta.attributes?.network || [])], capability: [...(meta.attributes?.capability || [])],
                route: [...(meta.attributes?.route || [])],
              },
            },
          };
          if (old.p5Detection && oldConnectionFingerprint === connectionFingerprint) row.p5Detection = clone(old.p5Detection);
          nextForSource.push(row);
          const attrs = [...new Set([...row.p5Structured.attributes.network, ...row.p5Structured.attributes.capability, ...row.p5Structured.attributes.route])].sort();
          const displayName = `${source.displayName} · ${effectiveRegion} · ${nodeId.slice(-8)}`;
          manifestForSource.set(nodeId, {
            nodeId, sourceId: source.sourceId, sourceName: source.displayName, displayName,
            region: effectiveRegion, declaredRegion, measuredRegion, multiplier: row.p5Structured.multiplier, attributes: attrs,
            quality: previous.quality || "UNTESTED", networkIdentity: previous.networkIdentity || "UNTESTED",
            availability: previous.availability || "UNTESTED", latencyMs: previous.latencyMs ?? null,
            testedAt: previous.testedAt ?? null, ...(isProtected || previous.protected === true ? { protected: true } : {}),
          });
          if (isProtected || previous.protected === true) manifestForSource.get(nodeId).protected = true;
        }
      }

      for (const row of nextForSource) {
        const originalNames = [...(identityNames.get(row.p5NodeId) || [])].sort((a, b) => a.localeCompare(b));
        if (originalNames.length > 1) row.p5Structured.originalNames = originalNames;
      }
      for (const [nodeId, manifest] of manifestForSource) {
        const originalNames = [...(identityNames.get(nodeId) || [])].sort((a, b) => a.localeCompare(b));
        if (originalNames.length > 1) manifest.originalNames = originalNames;
      }

      // Commit a source only after the response and the full standardizer result validate.
      for (const row of nextForSource) nextRowsById.set(row.p5NodeId, row);
      for (const [nodeId, manifest] of manifestForSource) manifestById.set(nodeId, manifest);
      const uniqueCount = new Set(nextForSource.map(row => row.p5NodeId)).size;
      const duplicateIdentityRows = Math.max(0, standardizerOutputRows - uniqueCount);
      const duplicateIdentityGroups = [...identityOccurrences.values()].filter(count => count > 1).length;
      const duplicateIdentityNameConflictGroups = [...identityNames.entries()].filter(([id, names]) => identityOccurrences.get(id) > 1 && names.size > 1).length;
      const duplicateIdentityRegionConflictGroups = [...identityRegions.entries()].filter(([id, regions]) => identityOccurrences.get(id) > 1 && regions.size > 1).length;
      const isTrustedEmpty = proxies.length === 0 && trustedEmpty.has(source.sourceId);
      const remoteConfirmed = fetched.remoteFreshness === "confirmed";
      const remoteNotApplicable = fetched.remoteFreshness === "not-applicable";
      const state = {
        sourceId: source.sourceId, status: isTrustedEmpty ? "successEmptyConfirmed" : "success",
        lastAttemptAt: attemptedAt, lastValidAt: attemptedAt,
        lastRemoteSuccessAt: remoteConfirmed ? attemptedAt : oldState.lastRemoteSuccessAt || null,
        lastSuccessAt: attemptedAt, cacheState: fetched.cacheState || "unknown",
        cacheValueChanged: Boolean(fetched.cacheValueChanged),
        freshness: remoteConfirmed ? "remote-confirmed" : remoteNotApplicable ? "not-applicable" : "unknown", nodeCount: uniqueCount,
        lastGoodUsed: false, identityReviewRequired: Boolean(source.identityReviewRequired), protectedIdentityReview: protectedIdentityReviewSourceIds.has(source.sourceId),
        identityFingerprint: source.identityFingerprint, identityCandidates: source.identityCandidates,
        identityCandidateDetails: source.identityCandidates.map(candidateId => {
          const state = previousStates.get(candidateId) || {};
          return { sourceId: candidateId, sourceName: state.sourceName || "", nodeCount: oldRowsBySource.get(candidateId)?.length || 0 };
        }),
      };
      sourceStates.push(state);
      sourceResults.push({ sourceId: source.sourceId, status: state.status, feedFetches: 1, rawRows: proxies.length, standardizerOutputRows, standardizerExcludedRows, duplicateIdentityRows, duplicateIdentityGroups, duplicateIdentityNameConflictGroups, duplicateIdentityRegionConflictGroups, uniqueNodes: uniqueCount, lastGoodUsed: false, freshness: state.freshness, cacheState: state.cacheState, cacheValueChanged: state.cacheValueChanged });
    } catch (error) {
      retainRows(previousRows, nextRowsById, manifestById, oldManifestById);
      const status = previousRows.length ? "temporaryFailure" : "firstFailure";
      const diagnosticStage = error?.p5Diagnostic?.stage || "source-identity";
      const category = error?.p5Diagnostic?.errorCategory || "SOURCE_REFRESH_FAILED";
      sourceStates.push({
        ...oldState, sourceId: source.sourceId, status, lastAttemptAt: attemptedAt,
        lastValidAt: oldState.lastValidAt || oldState.lastSuccessAt || null,
        lastRemoteSuccessAt: oldState.lastRemoteSuccessAt || null,
        lastSuccessAt: oldState.lastSuccessAt || null, freshness: "unknown",
        nodeCount: previousRows.length, lastGoodUsed: Boolean(previousRows.length),
        identityReviewRequired: Boolean(source.identityReviewRequired), protectedIdentityReview: protectedIdentityReviewSourceIds.has(source.sourceId), identityFingerprint: source.identityFingerprint,
        identityCandidates: source.identityCandidates, lastErrorCategory: category, lastErrorStage: diagnosticStage,
        identityCandidateDetails: source.identityCandidates.map(candidateId => {
          const state = previousStates.get(candidateId) || {};
          return { sourceId: candidateId, sourceName: state.sourceName || "", nodeCount: oldRowsBySource.get(candidateId)?.length || 0 };
        }),
      });
      sourceResults.push({ sourceId: source.sourceId, status, errorStage: diagnosticStage, errorCategory: category, feedFetches: 1, rawRows: 0, uniqueNodes: previousRows.length, lastGoodUsed: Boolean(previousRows.length) });
    }
  }

  for (const [sourceId] of oldRowsBySource) {
    if (currentIds.has(sourceId)) continue;
    const state = previousStates.get(sourceId) || {};
    if (onlySourceId || identityCandidateIds.has(sourceId)) {
      const pending = identityCandidateIds.has(sourceId);
      const sourceRows = oldRowsBySource.get(sourceId) || [];
      retainRows(sourceRows, nextRowsById, manifestById, oldManifestById);
      sourceStates.push({
        ...state, sourceId, status: pending ? "identityReviewPending" : state.status || "notRefreshed",
        lastSuccessAt: state.lastSuccessAt || null, lastValidAt: state.lastValidAt || state.lastSuccessAt || null,
        lastRemoteSuccessAt: state.lastRemoteSuccessAt || null, nodeCount: sourceRows.length,
        lastGoodUsed: true, identityReviewPending: pending,
        protectedIdentityReview: pending && protectedHistoricalSourceIds.has(sourceId),
      });
      sourceResults.push({ sourceId, status: pending ? "identityReviewPending" : "notRefreshed", feedFetches: 0, rawRows: 0, uniqueNodes: sourceRows.length, lastGoodUsed: true });
      continue;
    }
    sourceStates.push({
      sourceId, status: "removed", lastSuccessAt: state.lastSuccessAt || null,
      lastValidAt: state.lastValidAt || state.lastSuccessAt || null,
      lastRemoteSuccessAt: state.lastRemoteSuccessAt || null, nodeCount: 0, lastGoodUsed: false,
    });
    sourceResults.push({ sourceId, status: "removed", feedFetches: 0, rawRows: 0, uniqueNodes: 0, lastGoodUsed: false });
  }

  const rows = [...nextRowsById.values()].sort((a, b) => a.p5SourceId.localeCompare(b.p5SourceId) || a.p5NodeId.localeCompare(b.p5NodeId));
  const nodes = rows.map(row => manifestById.get(row.p5NodeId) || oldManifestById.get(row.p5NodeId)).filter(Boolean)
    .sort((a, b) => a.sourceId.localeCompare(b.sourceId) || a.nodeId.localeCompare(b.nodeId));
  const protectedStateById = new Map(sourceStates.map(state => [state.sourceId, state]));
  const protectedMatches = rows.some(row => row.p5Protected === true)
    || [...protectedSourceSet].some(id => protectedStateById.has(id) && protectedStateById.get(id).status !== "removed")
    || [...protectedNodeSet].some(id => rows.some(row => row.p5NodeId === id))
    || [...protectedConnectionSet].some(value => rows.some(row => row.p5ConnectionFingerprint === value));
  if ((protectedSourceSet.size || protectedNodeSet.size || protectedConnectionSet.size) && !protectedMatches) {
    const sourceFailure = sourceResults.find(item => item.errorStage || item.errorCategory);
    const error = new Error("PROTECTED_SOURCE_UNRESOLVED");
    error.p5Diagnostic = {
      stage: "protection-gate", errorCategory: "PROTECTED_SOURCE_UNRESOLVED",
      ...(sourceFailure?.errorStage ? { relatedStage: sourceFailure.errorStage } : {}),
      ...(sourceFailure?.errorCategory ? { relatedErrorCategory: sourceFailure.errorCategory } : {}),
      counts: {
        sourceCount: discovery.sources.length, feedAttempts: feedFetches,
        rawNodes: sourceResults.reduce((count, item) => count + (item.rawRows || 0), 0), standardizerRuns,
      },
    };
    throw error;
  }
  const generatedAt = new Date(now).toISOString();
  return {
    discovery, registry: updateSourceRegistry(discovery, registry),
    a1: { schemaVersion: "p3-a1/v1", generatedAt, sourceCount: discovery.sourceCount, nodeCount: rows.length, nodes: rows },
    a2: { schemaVersion: "p3-a2/v1", generatedAt, sourceCount: discovery.sourceCount, nodeCount: nodes.length, sourceStates, nodes },
    evidence: { generatedAt, feedFetches, standardizerRuns, networkDetectorRuns: 0, latencyRuns: 0, sourceResults, onlySourceId },
  };
}
