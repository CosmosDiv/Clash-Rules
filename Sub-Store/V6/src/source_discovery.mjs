import { createHmac } from "node:crypto";

const INTERNAL_MARKERS = ["generated", "isGenerated", "internal", "isInternal"];

function hmac(key, value) {
  return createHmac("sha256", key).update(value).digest("hex").slice(0, 24);
}

function listUrls(value) {
  if (Array.isArray(value)) return value.map(String).map(item => item.trim()).filter(Boolean);
  return String(value || "").split(/[\r\n]+/).map(item => item.trim()).filter(Boolean);
}

function stableValue(value) {
  if (Array.isArray(value)) return `[${value.map(stableValue).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${stableValue(item)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function identityUrls(value) {
  return listUrls(value).map(url => url.split("#", 1)[0]).sort();
}

function isGenerated(sub) {
  if (INTERNAL_MARKERS.some(key => sub?.[key] === true)) return true;
  return ["artifact", "collection", "file", "module"].includes(String(sub?.source || "").toLowerCase());
}

function classify(sub) {
  const type = String(sub?.source || "").toLowerCase();
  if (type === "remote" && listUrls(sub.url).length) {
    const stableId = typeof sub.id === "string" && sub.id.trim() ? sub.id.trim()
      : typeof sub.uuid === "string" && sub.uuid.trim() ? sub.uuid.trim() : "";
    return { kind: "remote", identity: stableId ? `subscription-id:${stableId}` : identityUrls(sub.url).join("\n") };
  }
  if (type === "local" && ((typeof sub.content === "string" && sub.content.trim()) || (sub.content && typeof sub.content === "object"))) {
    const stableId = typeof sub.id === "string" && sub.id.trim() ? sub.id.trim()
      : typeof sub.uuid === "string" && sub.uuid.trim() ? sub.uuid.trim() : "";
    // Local node content is mutable. Without a native record ID, retain its identity
    // by the private Sub-Store label; a rename remains an explicit review case.
    return { kind: "local", identity: stableId ? `subscription-id:${stableId}` : `local-name:${sub.name}`, contentIdentity: stableId ? null : stableValue(sub.content) };
  }
  return null;
}

/**
 * Discovers only first-party Sub-Store subscription records. Collections, files,
 * generated records, malformed records, and explicitly excluded sources are skipped.
 * URL/content-derived fingerprints and the HMAC key remain caller-private.
 */
export function discoverSources(db, { hmacKey, registry = {}, excludedNames = [], excludedSourceIds = [], previousNodes = [] } = {}) {
  if (!Buffer.isBuffer(hmacKey) && !(hmacKey instanceof Uint8Array)) throw new Error("SOURCE_DISCOVERY_HMAC_KEY_REQUIRED");
  if (hmacKey.byteLength < 32) throw new Error("SOURCE_DISCOVERY_HMAC_KEY_TOO_SHORT");
  const subscriptions = Array.isArray(db?.subs) ? db.subs : Array.isArray(db?.subscriptions) ? db.subscriptions : [];
  const excluded = new Set(excludedNames);
  const excludedIds = new Set(excludedSourceIds);
  const fingerprints = registry.fingerprintToSourceId || {};
  const pendingByFingerprint = registry.identityCandidatesByFingerprint || {};
  const localContentToSourceId = registry.localContentFingerprintToSourceId || {};
  const remoteUrlCounts = new Map();
  for (const sub of subscriptions) {
    if (!sub || String(sub.source || "").toLowerCase() !== "remote") continue;
    const stableId = typeof sub.id === "string" && sub.id.trim() ? sub.id.trim()
      : typeof sub.uuid === "string" && sub.uuid.trim() ? sub.uuid.trim() : "";
    if (stableId) continue;
    const identity = identityUrls(sub.url).join("\n");
    if (identity) remoteUrlCounts.set(identity, (remoteUrlCounts.get(identity) || 0) + 1);
  }
  const sources = [];
  const previousIdByName = new Map();
  for (const node of previousNodes) {
    const name = node?._subName;
    const id = node?.p5SourceId || node?.p1SourceId;
    if (typeof name !== "string" || typeof id !== "string") continue;
    const values = previousIdByName.get(name) || new Set();
    values.add(id);
    previousIdByName.set(name, values);
  }

  for (const sub of subscriptions) {
    if (!sub || typeof sub.name !== "string" || !sub.name) continue;
    if (excluded.has(sub.name) || isGenerated(sub)) continue;
    const record = classify(sub);
    if (!record) continue;
    let identity = record.identity;
    if (record.kind === "remote" && !identity.startsWith("subscription-id:") && remoteUrlCounts.get(identity) > 1) {
      identity = `${identity}\0label:${sub.name}`;
    }
    const fingerprint = hmac(hmacKey, `source-fingerprint-v1\0${record.kind}\0${identity}`);
    const localContentFingerprint = record.contentIdentity == null ? null : hmac(hmacKey, `local-content-v1\0${record.contentIdentity}`);
    const previousIds = previousIdByName.get(sub.name);
    const sourceId = fingerprints[fingerprint] || (localContentFingerprint && localContentToSourceId[localContentFingerprint])
      || `src_${hmac(hmacKey, `source-id-v1\0${record.kind}\0${identity}`)}`;
    if (excludedIds.has(sourceId)) continue;
    const identityCandidates = [...new Set(pendingByFingerprint[fingerprint] || [...(previousIds || [])].filter(id => id !== sourceId))].sort();
    const source = {
      sourceId, displayName: sanitizeSourceLabel(sub.name), kind: record.kind,
      subscriptionName: sub.name, fingerprint, identityFingerprint: fingerprint,
      ...(localContentFingerprint ? { localContentFingerprint } : {}),
      identityCandidates, identityReviewRequired: identityCandidates.length > 0,
    };
    // Keep the actual record only in memory for an exact produceArtifact call.
    // It is deliberately non-enumerable so URLs and credentials cannot enter logs/manifests.
    Object.defineProperty(source, "subscription", { value: sub, enumerable: false });
    sources.push(source);
  }
  sources.sort((a, b) => a.sourceId.localeCompare(b.sourceId));
  if (new Set(sources.map(source => source.sourceId)).size !== sources.length) {
    // Identical records without a native record ID cannot be distinguished safely.
    // Refuse the refresh instead of collapsing them or binding rules by array order.
    throw new Error("SOURCE_IDENTITY_AMBIGUOUS");
  }
  return { schemaVersion: "source-discovery/v1", sources, sourceCount: sources.length };
}

export function updateSourceRegistry(discovery, registry = {}) {
  const next = {
    schemaVersion: "source-registry/v1",
    fingerprintToSourceId: { ...(registry.fingerprintToSourceId || {}) },
    identityCandidatesByFingerprint: { ...(registry.identityCandidatesByFingerprint || {}) },
    localContentFingerprintToSourceId: { ...(registry.localContentFingerprintToSourceId || {}) },
  };
  for (const source of discovery.sources || []) {
    next.fingerprintToSourceId[source.fingerprint] ||= source.sourceId;
    if (source.localContentFingerprint) next.localContentFingerprintToSourceId[source.localContentFingerprint] = source.sourceId;
    if (source.identityReviewRequired) next.identityCandidatesByFingerprint[source.fingerprint] = [...source.identityCandidates];
  }
  return next;
}

export function confirmSourceIdentity(registry = {}, fingerprint, sourceId) {
  if (typeof fingerprint !== "string" || !/^([a-f0-9]{24})$/.test(fingerprint)
      || typeof sourceId !== "string" || !/^[A-Za-z0-9._-]{1,160}$/.test(sourceId)) throw new Error("SOURCE_IDENTITY_CONFIRMATION_INVALID");
  const pending = registry.identityCandidatesByFingerprint?.[fingerprint] || [];
  if (!pending.includes(sourceId)) throw new Error("SOURCE_IDENTITY_CANDIDATE_NOT_FOUND");
  const next = updateSourceRegistry({ sources: [] }, registry);
  next.fingerprintToSourceId[fingerprint] = sourceId;
  delete next.identityCandidatesByFingerprint[fingerprint];
  return next;
}

export function sanitizeSourceLabel(value) {
  return String(value || "")
    .replace(/\b(?:vless|vmess|ssr?|trojan|hysteria2?|tuic|wireguard):\/\/\S+/gi, "[node URI]")
    .replace(/https?:\/\/\S+/gi, "[url]")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]")
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}(?::\d{1,5})?\b/g, "[IP]")
    .replace(/\b(?:[A-Z0-9-]+\.)+[A-Z]{2,}:\d{1,5}\b/gi, "[host]")
    .replace(/\b[0-9a-f]{8}-[0-9a-f-]{27,}\b/gi, "[id]")
    .replace(/\b(token|password|secret|uuid|key)\s*[:=]\s*[^\s,;]+/gi, "$1=[redacted]")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .slice(0, 80);
}
