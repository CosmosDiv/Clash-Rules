export function isAllowedHttpMetaHost(host) {
  if (["127.0.0.1", "localhost", "::1"].includes(host)) return true;
  return typeof host === "string" && host.length <= 63
    && /^(?=.*[a-z])[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(host);
}

export function planProtectedIPQuality(a1, a2, config, protectedSources, engine) {
  if (!protectedSources || protectedSources.schemaVersion !== "p5-protected-sources/v1"
      || !Array.isArray(protectedSources.sourceIds) || !Array.isArray(protectedSources.nodeIds ?? [])
      || !Array.isArray(protectedSources.connectionFingerprints ?? [])
      || !protectedSources.sourceIds.length && !(protectedSources.nodeIds || []).length && !(protectedSources.connectionFingerprints || []).length) {
    return { ok: false, error: "PROTECTED_SOURCES_UNCONFIGURED" };
  }
  if (protectedSources.sourceIds.some(id => typeof id !== "string" || !id || id.length > 160)
      || (protectedSources.nodeIds || []).some(id => typeof id !== "string" || !id || id.length > 160)
      || (protectedSources.connectionFingerprints || []).some(value => typeof value !== "string" || !/^[a-f0-9]{32}$/.test(value))
      || Object.keys(protectedSources).some(key => !["schemaVersion", "sourceIds", "nodeIds", "connectionFingerprints"].includes(key))) {
    return { ok: false, error: "PROTECTED_SOURCES_INVALID" };
  }
  const sourceStates = new Map((a2.sourceStates || []).map(state => [state.sourceId, state]));
  const planned = engine.planIPQuality(a2, config);
  if (!planned.ok) return { ok: false, error: "IPQUALITY_PLAN_INVALID" };
  const protectedSourceIds = new Set(protectedSources.sourceIds);
  const protectedNodeIds = new Set(protectedSources.nodeIds || []);
  const protectedConnectionFingerprints = new Set(protectedSources.connectionFingerprints || []);
  const rawById = new Map((a1.nodes || []).map(node => [node.p5NodeId || node.p1NodeId, node]));
  const protectedHistoricalSourceIds = new Set(protectedSourceIds);
  for (const node of a2.nodes || []) {
    const raw = rawById.get(node.nodeId);
    if (node.protected === true || protectedNodeIds.has(node.nodeId)
        || protectedConnectionFingerprints.has(raw?.p5ConnectionFingerprint)) {
      protectedHistoricalSourceIds.add(node.sourceId);
    }
  }
  for (const raw of a1.nodes || []) {
    const sourceId = raw.p5SourceId || raw.p1SourceId;
    if (protectedSourceIds.has(sourceId) || protectedNodeIds.has(raw.p5NodeId || raw.p1NodeId)
        || protectedConnectionFingerprints.has(raw.p5ConnectionFingerprint)) protectedHistoricalSourceIds.add(sourceId);
  }
  const protectedIdentityReviewSourceIds = new Set();
  for (const state of sourceStates.values()) {
    const candidates = new Set([
      ...(Array.isArray(state.identityCandidates) ? state.identityCandidates : []),
      ...(Array.isArray(state.identityCandidateDetails) ? state.identityCandidateDetails.map(item => item?.sourceId) : []),
    ]);
    if ((state.identityReviewRequired || state.identityReviewPending || state.status === "identityReviewPending")
        && [...candidates].some(sourceId => protectedHistoricalSourceIds.has(sourceId))) {
      protectedIdentityReviewSourceIds.add(state.sourceId);
    }
  }
  const matchedConnectionFingerprints = new Set((a2.nodes || []).filter(node => {
    const raw = rawById.get(node.nodeId);
    return raw && protectedConnectionFingerprints.has(raw.p5ConnectionFingerprint);
  }).map(node => rawById.get(node.nodeId).p5ConnectionFingerprint));
  const sourceIdsResolved = protectedSources.sourceIds.every(sourceId => sourceStates.has(sourceId) && sourceStates.get(sourceId).status !== "removed");
  const hasResolvedProtectedNode = (a2.nodes || []).some(node => node.protected === true || protectedNodeIds.has(node.nodeId))
    || matchedConnectionFingerprints.size > 0;
  if ((!sourceIdsResolved && !hasResolvedProtectedNode)
      || ((protectedNodeIds.size || protectedConnectionFingerprints.size) && !hasResolvedProtectedNode)) {
    return { ok: false, error: "PROTECTED_SOURCE_UNRESOLVED" };
  }
  const protectedLandingIds = new Set((config.chainLandings || []).map(item => item.nodeId));
  const selectedIds = new Set(planned.selectedNodeIds);
  const eligibleNodes = (a2.nodes || []).filter(node => selectedIds.has(node.nodeId)
    && !protectedSourceIds.has(node.sourceId)
    && !protectedIdentityReviewSourceIds.has(node.sourceId)
    && !protectedNodeIds.has(node.nodeId)
    && node.protected !== true
    && !protectedConnectionFingerprints.has(rawById.get(node.nodeId)?.p5ConnectionFingerprint)
    && !protectedLandingIds.has(node.nodeId));
  const eligibleRows = eligibleNodes.map(node => ({ manifestNode: node, rawNode: rawById.get(node.nodeId) })).filter(item => item.rawNode);
  return {
    ok: true,
    protectedSourceCount: protectedSourceIds.size,
    protectedNodeCount: protectedNodeIds.size,
    protectedConnectionCount: protectedConnectionFingerprints.size,
    protectedNodeMatches: (a2.nodes || []).filter(node => node.protected === true || protectedSourceIds.has(node.sourceId) || protectedNodeIds.has(node.nodeId)
      || protectedConnectionFingerprints.has(rawById.get(node.nodeId)?.p5ConnectionFingerprint)
      || protectedIdentityReviewSourceIds.has(node.sourceId)).length,
    protectedIdentityReviewMatches: (a2.nodes || []).filter(node => protectedIdentityReviewSourceIds.has(node.sourceId)).length,
    protectedIdentityReviewSourceCount: protectedIdentityReviewSourceIds.size,
    eligibleNodeIds: eligibleRows.map(item => item.manifestNode.nodeId),
    eligibleRows,
    missingRawRows: eligibleNodes.length - eligibleRows.length,
  };
}
