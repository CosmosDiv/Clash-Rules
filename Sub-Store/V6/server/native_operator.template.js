const crypto = require('crypto');
const nativeBundle = {
  engine: __P5_ENGINE_SOURCE__,
  discovery: __P5_DISCOVERY_SOURCE__,
  refresh: __P5_REFRESH_CORE_SOURCE__,
  standardizer: __P5_STANDARDIZER_SOURCE__,
  qualityGate: __P5_IPQUALITY_GATE_SOURCE__,
  ipquality: __P5_IPQUALITY_SOURCE__,
  logic: __P5_LOGIC_SOURCE__,
  operationLock: __P5_OPERATION_LOCK_SOURCE__,
  subscriptionUrl: __P5_SUBSCRIPTION_URL_SOURCE__,
  defaultGroupConfig: __P5_DEFAULT_GROUP_CONFIG_SOURCE__,
  templates: __P5_TEMPLATES__,
  editorHtml: __P5_EDITOR_HTML__,
};

const N = {
  store: 'P5 Native Private Store', a2: 'P5 Native A2', previousA2: 'P5 Native A2 Previous',
  config: 'P5 Native Group Config', exclusions: 'P5 Native Source Exclusions',
  status: 'P5 Native Status', artifact: 'P5 Native B',
  archive: 'P5 Native Special Archive',
  mihomo: 'P5 Native Mihomo V6', openclash: 'P5 Native OpenClash V6',
  smart: 'P5 Native OpenClash Smart V6', surfing: 'P5 Native Surfing V6',
};
const startedAt = Date.now();
const operationLock = new Function(`${nativeBundle.operationLock}\nreturn createOperationLock;`)()(
  { read: key => $substore.read(key), write: (value, key) => $substore.write(value, key) },
  { key: 'p5-native-operation-lock-v1', leaseMs: 6 * 60 * 60 * 1000, now: Date.now, token: () => crypto.randomUUID() },
);
function withOperationLock(mode, task) { return operationLock.run(mode, task); }
const subscriptionUrl = new Function(`${nativeBundle.subscriptionUrl}\nreturn { fragmentCacheKey, forceRefreshUrl };`)();

function getArg(name) {
  const query = $options?._req?.query?.[name];
  const arg = $arguments?.[name];
  if (typeof query === 'string' && query) return query;
  return typeof arg === 'string' ? arg : '';
}
function files() { return $substore.read('files') || []; }
function record(name, all = files()) { return all.find(item => item?.name === name) || null; }
function text(name, fallback = '') {
  const item = record(name);
  return item && typeof item.content === 'string' ? item.content : fallback;
}
function json(name, fallback = null) {
  try { return JSON.parse(text(name)); } catch { return fallback; }
}
function writeRecords(updates) {
  const all = files();
  for (const [name, content, type = 'text'] of updates) {
    const index = all.findIndex(item => item?.name === name);
    const old = index < 0 ? {} : all[index];
    const next = { ...old, name, type, source: 'local', content: String(content) };
    if (index < 0) all.push(next); else all[index] = next;
  }
  $substore.write(all, 'files');
}
function jsonUpdate(name, value) { return [name, JSON.stringify(value), 'text']; }
function engine() { return new Function(`${nativeBundle.engine}\nreturn createP3GroupEngine;`)()(); }
function sourceModules() {
  const api = new Function('createHmac', `${nativeBundle.discovery}\nreturn { discoverSources, updateSourceRegistry };`)(crypto.createHmac);
  const refreshSources = new Function('createHmac', 'discoverSources', 'updateSourceRegistry', `${nativeBundle.refresh}\nreturn refreshSources;`)(crypto.createHmac, api.discoverSources, api.updateSourceRegistry);
  return { ...api, refreshSources };
}
function groupConfigText(config) {
  return `/* P3_GROUP_CONFIG_BEGIN */\nconst P3_GROUP_CONFIG = Object.freeze(\n${JSON.stringify(config, null, 2)}\n);\nexport default P3_GROUP_CONFIG;\n/* P3_GROUP_CONFIG_END */\n`;
}
function parseGroupConfig(value) {
  const match = String(value).match(/^\/\* P3_GROUP_CONFIG_BEGIN \*\/\s*const P3_GROUP_CONFIG = Object\.freeze\(\s*([\s\S]*?)\s*\);\s*export default P3_GROUP_CONFIG;\s*\/\* P3_GROUP_CONFIG_END \*\/\s*$/);
  if (!match) throw new Error('GROUP_CONFIG_INVALID');
  const config = JSON.parse(match[1]);
  const errors = engine().validateConfig(config);
  if (errors.length) throw new Error('GROUP_CONFIG_REJECTED');
  return config;
}
function defaultConfig() {
  const e = engine();
  return new Function(`${nativeBundle.defaultGroupConfig}\\nreturn createDefaultGroupConfig;`)()(e.groups);
}
function emptyStore() {
  return {
    schemaVersion: 'p5-native-private/v1', hmacKey: crypto.randomBytes(32).toString('hex'),
    sourceRegistry: { schemaVersion: 'source-registry/v1', fingerprintToSourceId: {}, identityCandidatesByFingerprint: {} },
    a1: { schemaVersion: 'p3-a1/v1', sourceCount: 0, nodeCount: 0, nodes: [] },
    a2: { schemaVersion: 'p3-a2/v1', sourceCount: 0, nodeCount: 0, sourceStates: [], nodes: [] },
    previousA2: null, refreshEvidence: null, ipqualityEvidence: null, chainEvidence: null,
    specialArchive: [], protectedSources: { schemaVersion: 'p5-protected-sources/v1', sourceIds: [], nodeIds: [], connectionFingerprints: [] },
    sourcePolicy: { schemaVersion: 'p5-source-policy/v1', trustedEmptySourceIds: [] },
    standardizerSettings: { schemaVersion: 'p5-standardizer-settings/v1', sourceArgs: {} },
    ipqualitySettings: { schemaVersion: 'p5-ipquality-settings/v1', arguments: {} },
    lastGoodConfigText: null, lastGoodArtifact: null, generatedAt: null,
  };
}
function loadStore() {
  const state = json(N.store, null);
  if (!state || state.schemaVersion !== 'p5-native-private/v1' || !Array.isArray(state.a1?.nodes) || !Array.isArray(state.a2?.nodes)) throw new Error('NATIVE_STORE_MISSING_OR_INVALID');
  if (!/^[a-f0-9]{64}$/i.test(state.hmacKey || '')) throw new Error('NODE_ID_KEY_INVALID');
  const archiveFile = json(N.archive, {});
  const archivedItems = Array.isArray(archiveFile) ? archiveFile : Array.isArray(archiveFile?.items) ? archiveFile.items : [];
  const byId = new Map([...(Array.isArray(state.specialArchive) ? state.specialArchive : []), ...archivedItems].filter(item => item?.nodeId).map(item => [item.nodeId, item]));
  state.specialArchive = [...byId.values()];
  return state;
}
function saveStore(state, extra = []) {
  const updates = [jsonUpdate(N.store, state), jsonUpdate(N.a2, state.a2)];
  if (state.previousA2) updates.push(jsonUpdate(N.previousA2, state.previousA2));
  updates.push(jsonUpdate(N.archive, { schemaVersion: 'p5-special-archive/v1', items: state.specialArchive || [] }));
  updates.push(...extra);
  writeRecords(updates);
}
function readExclusions() {
  const value = json(N.exclusions, { schemaVersion: 'p5-source-exclusions/v1', sourceIds: [], subscriptionNames: [] });
  if (value?.schemaVersion !== 'p5-source-exclusions/v1' || !Array.isArray(value.sourceIds) || !Array.isArray(value.subscriptionNames)) throw new Error('SOURCE_EXCLUSIONS_INVALID');
  return value;
}
function statusRecord(patch = {}) {
  const previous = json(N.status, {});
  return { ...previous, schemaVersion: 'p5-native-status/v1', ...patch };
}
function updateStatus(patch) { writeRecords([jsonUpdate(N.status, statusRecord(patch))]); }
function parseRawArtifact(rawOutput) {
  let raw = rawOutput;
  if (typeof raw === 'string') {
    if (!raw.trim()) throw new Error('SOURCE_RESPONSE_EMPTY_BODY');
    try { raw = JSON.parse(raw); } catch { throw new Error('SOURCE_RESPONSE_UNPARSEABLE'); }
  }
  if (raw && !Array.isArray(raw) && Array.isArray(raw.proxies)) raw = raw.proxies;
  if (!Array.isArray(raw)) raw = [raw];
  const nodes = [];
  for (const value of raw) {
    if (value && typeof value === 'object' && Array.isArray(value.proxies)) { nodes.push(...value.proxies); continue; }
    if (value && typeof value === 'object' && value.name && value.type) { nodes.push(value); continue; }
    const body = String(value ?? '').trim();
    if (!body || /^<(?:!doctype\s+html|html)\b/i.test(body) || /<form\b|subscription expired|access denied|登录后|订阅已过期/i.test(body)) throw new Error('SOURCE_RESPONSE_UNPARSEABLE');
    const parsed = ProxyUtils.parse(body);
    if (Array.isArray(parsed)) nodes.push(...parsed);
    else if (Array.isArray(parsed?.proxies)) nodes.push(...parsed.proxies);
    else if (parsed?.name && parsed?.type) nodes.push(parsed);
    else throw new Error('SOURCE_RESPONSE_UNPARSEABLE');
  }
  return nodes;
}
function listUrls(value) { return (Array.isArray(value) ? value : String(value || '').split(/[\r\n]+/)).map(String).map(item => item.trim()).filter(Boolean); }
function readNativeCache(key) { try { return key ? $substore.read(key) : null; } catch { return null; } }
function writeNativeCache(key, value) { if (key && typeof value === 'string') $substore.write(value, key); }
function getConfig() { return parseGroupConfig(text(N.config)); }
function privateManifest(state) {
  const byId = new Map(state.a1.nodes.map(row => [row.p5NodeId || row.p1NodeId, row]));
  return { ...state.a2, nodes: state.a2.nodes.map(node => ({ ...node, originalName: byId.get(node.nodeId)?.p5Structured?.originalName || byId.get(node.nodeId)?.p1OriginalName || '' })) };
}
function buildDiscovery(state, db) {
  const { discoverSources } = sourceModules();
  const ex = readExclusions();
  return discoverSources(db, { hmacKey: Buffer.from(state.hmacKey, 'hex'), registry: state.sourceRegistry, excludedSourceIds: ex.sourceIds, excludedNames: ex.subscriptionNames, previousNodes: state.a1.nodes });
}
async function refresh(state, onlySourceId = null) {
  const { discoverSources, updateSourceRegistry, refreshSources } = sourceModules();
  const key = Buffer.from(state.hmacKey, 'hex');
  const db = { subs: $substore.read('subs') || [] };
  const ex = readExclusions();
  const discovery = discoverSources(db, { hmacKey: key, registry: state.sourceRegistry, excludedSourceIds: ex.sourceIds, excludedNames: ex.subscriptionNames, previousNodes: state.a1.nodes });
  const sourceRegistry = updateSourceRegistry(discovery, state.sourceRegistry);
  const sourceSettings = state.standardizerSettings || { sourceArgs: {} };
  if (sourceSettings.schemaVersion !== 'p5-standardizer-settings/v1' || !sourceSettings.sourceArgs || typeof sourceSettings.sourceArgs !== 'object' || Array.isArray(sourceSettings.sourceArgs)) throw new Error('STANDARDIZER_SETTINGS_INVALID');
  const protectedSources = state.protectedSources || {};
  const previousA2 = state.a2;
  const outcome = await refreshSources({
    db, hmacKey: key, registry: sourceRegistry, excludedSourceIds: ex.sourceIds, excludedNames: ex.subscriptionNames,
    previousA1: state.a1, previousA2: state.a2, onlySourceId,
    trustedEmptySourceIds: state.sourcePolicy?.trustedEmptySourceIds || [],
    protectedSourceIds: protectedSources.sourceIds || [], protectedNodeIds: protectedSources.nodeIds || [],
    protectedConnectionFingerprints: protectedSources.connectionFingerprints || [],
    fetchSource: async source => {
      const urls = listUrls(source.subscription?.url);
      const cacheKeys = urls.map(subscriptionUrl.fragmentCacheKey), oldCache = cacheKeys.map(readNativeCache);
      const fetched = await produceArtifact({
        type: 'subscription', subscription: { ...source.subscription, ...(urls.length ? { url: urls.map(subscriptionUrl.forceRefreshUrl).join('\n') } : {}) },
        platform: 'JSON', produceType: 'raw', includeRaw: true, noFlow: true, noCache: true, awaitCustomCache: true, ignoreFailedRemoteSub: false,
      });
      const bodies = typeof fetched === 'object' && Array.isArray(fetched?.raw) ? [...fetched.raw] : typeof fetched === 'string' ? [fetched] : [];
      const localOffset = source.subscription?.mergeSources === 'localFirst' && source.subscription?.content ? 1 : 0;
      const updatedCache = cacheKeys.map(readNativeCache);
      for (let i = 0; i < cacheKeys.length; i++) if (typeof updatedCache[i] === 'string' && updatedCache[i].trim()) bodies[localOffset + i] = updatedCache[i];
      let nodes;
      try { nodes = parseRawArtifact(bodies); }
      catch (error) {
        for (let i = 0; i < cacheKeys.length; i++) writeNativeCache(cacheKeys[i], oldCache[i]);
        throw error;
      }
      const hasCache = cacheKeys.some(Boolean), hadCustomCache = oldCache.some(value => typeof value === 'string' && value.trim());
      const changed = cacheKeys.some((k, i) => k && typeof updatedCache[i] === 'string' && updatedCache[i] !== oldCache[i]);
      const cacheState = !hasCache ? 'direct-no-cache-request' : changed ? 'native-cache-updated' : cacheKeys.some((k, i) => k && typeof updatedCache[i] === 'string' && updatedCache[i].trim()) ? 'native-cache-unchanged' : 'native-cache-missing';
      return { nodes, cacheState, remoteFreshness: hasCache && hadCustomCache ? 'unknown' : 'confirmed', cacheValueChanged: changed };
    },
    standardize: async (proxies, sourceId) => {
      const args = sourceSettings.sourceArgs[sourceId] || {};
      if (!args || typeof args !== 'object' || Array.isArray(args) || Object.values(args).some(value => !['string','number','boolean'].includes(typeof value))) throw new Error('STANDARDIZER_SETTINGS_INVALID');
      const fn = new Function('$arguments', 'scriptResourceCache', 'console', `${nativeBundle.standardizer}\nreturn operator;`)({ ...args, '机场': sourceId, '保留原名': '1' }, scriptResourceCache, { log(){}, warn(){}, error(){} });
      return fn.analyzeStructured(proxies);
    },
  });
  state.previousA2 = previousA2;
  state.a1 = outcome.a1;
  state.a2 = outcome.a2;
  state.sourceRegistry = outcome.registry || sourceRegistry;
  state.specialArchive = new Function(`${nativeBundle.logic}\nreturn globalThis.P5Logic;`)().archiveSpecialReferences(previousA2, state.a2, getConfig(), state.specialArchive);
  state.refreshEvidence = { ...outcome.evidence, freshness: outcome.evidence.sourceResults.reduce((counts, row) => (counts[row.freshness || 'unknown'] = (counts[row.freshness || 'unknown'] || 0) + 1, counts), {}), elapsedMs: Date.now() - startedAt };
  state.generatedAt = new Date().toISOString();
  const status = statusRecord({ refreshStatus: 'pass', snapshotVersion: digest(state.a2), snapshotGeneratedAt: state.a2.generatedAt, nodeCount: state.a2.nodes.length, sourceCount: state.a2.sourceCount, lastRefresh: state.refreshEvidence, generationStatus: statusRecord().generationStatus || 'unknown' });
  saveStore(state, [jsonUpdate(N.previousA2, previousA2), jsonUpdate(N.status, status)]);
  return { result: 'pass', ...state.refreshEvidence };
}
function digest(value) { return crypto.createHash('sha256').update(typeof value === 'string' ? value : JSON.stringify(value)).digest('hex'); }
function makeDefinitions(state) {
  const map = new Map(state.a1.nodes.map(row => [row.p5NodeId || row.p1NodeId, row]));
  const definitions = {}, structural = {};
  for (const node of state.a2.nodes) {
    const row = map.get(node.nodeId);
    if (!row) { structural[node.nodeId] = 'INVALID'; continue; }
    try {
      const converted = ProxyUtils.produce([row], 'mihomo', 'internal', { 'delete-underscore-fields': true, 'include-unsupported-proxy': true });
      const list = Array.isArray(converted) ? converted : typeof converted === 'string' ? JSON.parse(converted) : converted?.proxies || [];
      if (Array.isArray(list) && list.length === 1 && list[0]?.name && list[0]?.type) definitions[node.nodeId] = list[0];
      else structural[node.nodeId] = list.length ? 'INVALID' : 'UNSUPPORTED';
    } catch { structural[node.nodeId] = 'UNSUPPORTED'; }
  }
  return { definitions, structural };
}
function safeSummary(artifact) {
  const business = artifact.nodes.map(node => node.groups.filter(group => group !== 'Front' && group !== 'Chain'));
  const counts = values => values.reduce((out, key) => (out[key || 'UNKNOWN'] = (out[key || 'UNKNOWN'] || 0) + 1, out), {});
  return { groupCounts: Object.fromEntries(Object.entries(artifact.groups).map(([name, members]) => [name, members.length])), qualityCounts: counts(artifact.nodes.map(node => node.measuredQuality)), availabilityCounts: counts(artifact.nodes.map(node => node.availability)), multipleBusinessGroupNodes: business.filter(groups => groups.length > 1).length, excludedCount: artifact.excluded.length, excludedReasonCounts: counts(artifact.excluded.flatMap(node => node.reasons)), unmatchedRuleCount: artifact.unmatchedRules.length, chainWarnings: artifact.chainWarnings.map(item => item.code) };
}
function sameTopLevel(before, after, stable) {
  const ignore = new Set(['proxies', 'proxy-groups', 'proxy-providers']);
  return Object.keys(before).filter(key => !ignore.has(key) && !/^x-/.test(key) && stable(before[key]) !== stable(after[key]));
}
function generate(state) {
  const config = getConfig(), e = engine();
  const manifest = privateManifest(state);
  const { definitions, structural } = makeDefinitions(state);
  manifest.chainEvidence = Object.fromEntries((state.chainEvidence?.chainInstances || []).map(item => {
    const pathId = item.pathId || item.id;
    const status = item.historicalEvidence || (['FAILED', 'FAILED_HISTORY'].includes(item.status) ? 'FAILED' : item.status || 'UNVERIFIED');
    return pathId ? [pathId, { status }] : null;
  }).filter(Boolean));
  const built = e.buildArtifact(manifest, config, { nowMs: Date.now(), structuralStateByNodeId: structural });
  if (!built.ok) throw new Error('GROUP_BUILD_FAILED');
  const artifact = built.artifact;
  const plan = e.planIPQuality(manifest, config);
  if (!plan.ok) throw new Error('IPQUALITY_PLAN_INVALID');
  const profiles = [
    [nativeBundle.templates['mihomo_pro_v6.0.0-rc1.yaml'], 'mihomo_pro.yaml', N.mihomo],
    [nativeBundle.templates['openclash_pro_v6.0.0-rc1.yaml'], 'openclash_pro.yaml', N.openclash],
    [nativeBundle.templates['openclash_pro_smart_v6.0.0-rc1.yaml'], 'openclash_pro_smart.yaml', N.smart],
    [nativeBundle.templates['surfing_pro_v6.0.0-rc1.yaml'], 'surfing_pro.yaml', N.surfing],
  ];
  const outputs = [], profileSummary = [];
  for (const [source, fileName, outputName] of profiles) {
    if (typeof source !== 'string' || !source) throw new Error('TEMPLATE_MISSING');
    const template = yaml.safeLoad(source);
    const rendered = e.renderProfile(template, artifact, config, definitions, fileName);
    if (!rendered.ok || sameTopLevel(template, rendered.profile, e.stable).length) throw new Error('PROFILE_VALIDATION_FAILED');
    const content = yaml.safeDump(rendered.profile), parsed = yaml.safeLoad(content);
    if (!e.validateProfile(parsed, artifact, config, fileName).ok) throw new Error('SERIALIZED_PROFILE_INVALID');
    outputs.push([outputName, content, 'text']);
    profileSummary.push({ fileName, proxyCount: parsed.proxies?.length || 0, groupCount: parsed['proxy-groups']?.length || 0, ruleCount: parsed.rules?.length || 0, ruleProviderCount: Object.keys(parsed['rule-providers'] || {}).length, yamlBytes: Buffer.byteLength(content), dnsPreserved: e.stable(template.dns || null) === e.stable(parsed.dns || null), rulesPreserved: e.stable(template.rules || []) === e.stable(parsed.rules || []), ruleProvidersPreserved: e.stable(template['rule-providers'] || {}) === e.stable(parsed['rule-providers'] || {}) });
  }
  artifact.privateNodeRefs = Object.fromEntries(artifact.nodes.map(node => [node.nodeId, { sourceId: node.sourceId, nodeId: node.nodeId }]));
  state.lastGoodConfigText = text(N.config);
  state.lastGoodArtifact = artifact;
  const summary = { result: 'pass', configRevision: config.revision, snapshotVersion: artifact.snapshotVersion, rawRows: state.a1.nodes.length, uniqueNodeIdentities: state.a2.nodes.length, ...safeSummary(artifact), structuralStateCounts: Object.values(structural).reduce((out, v) => (out[v] = (out[v] || 0) + 1, out), {}), convertedProxyDefinitions: Object.keys(definitions).length, ipqualityPlan: { selectedCount: plan.selectedNodeIds.length, exemptCount: plan.exemptNodeIds.length, executed: false }, profiles: profileSummary, profileCount: outputs.length, airportRequestsAdded: 0, detectorStartsAdded: 0, elapsedMs: Date.now() - startedAt };
  const status = statusRecord({ generationStatus: 'pass', configRevision: config.revision, runningConfigVersion: config.revision, generatedAt: new Date().toISOString(), snapshotVersion: artifact.snapshotVersion, profileCount: outputs.length, hasLastGoodConfig: true, lastGeneration: summary });
  saveStore(state, [jsonUpdate(N.artifact, artifact), jsonUpdate(N.status, status), ...outputs]);
  return { ...summary, status };
}
function planQuality(state) {
  const config = getConfig(), e = engine();
  const gate = new Function(`${nativeBundle.qualityGate}\nreturn { planProtectedIPQuality, isAllowedHttpMetaHost };`)();
  const planned = gate.planProtectedIPQuality(state.a1, state.a2, config, state.protectedSources, e);
  if (!planned.ok) throw new Error(planned.error || 'IPQUALITY_PLAN_INVALID');
  return { planned, config, engine: e, isAllowedHttpMetaHost: gate.isAllowedHttpMetaHost };
}
async function runIPQuality(state, requestedNodeIds = null) {
  const { planned, isAllowedHttpMetaHost } = planQuality(state);
  let eligibleRows = planned.eligibleRows;
  if (requestedNodeIds != null) {
    if (!Array.isArray(requestedNodeIds) || requestedNodeIds.length < 1 || requestedNodeIds.length > 3
        || new Set(requestedNodeIds).size !== requestedNodeIds.length) throw new Error('IPQUALITY_SELECTION_INVALID');
    const eligibleById = new Map(eligibleRows.map(item => [item.manifestNode.nodeId, item]));
    if (requestedNodeIds.some(id => !eligibleById.has(id))) throw new Error('IPQUALITY_SELECTION_NOT_ELIGIBLE');
    eligibleRows = requestedNodeIds.map(id => eligibleById.get(id));
  }
  if (!eligibleRows.length) return { result: 'pass', checked: 0, detectorStarts: 0, detectorInputCount: 0, reason: 'no-eligible-node' };
  const args = state.ipqualitySettings?.arguments;
  if (!args || typeof args !== 'object' || Array.isArray(args) || !Object.keys(args).length) return { result: 'skipped', checked: 0, detectorStarts: 0, detectorInputCount: 0, reason: 'ipquality-settings-not-configured' };
  const host = String(args.http_meta_host || '127.0.0.1');
  if (!isAllowedHttpMetaHost(host)) throw new Error('HTTP_META_HOST_NOT_LOCAL');
  if (Object.values(args).some(value => !['string','number','boolean'].includes(typeof value))) throw new Error('IPQUALITY_SETTINGS_INVALID');
  Object.assign(args, { '阶段': 'Full', '过滤Risk': '0', '过滤失效': '0', '检测Chain': '0', '诊断': '0', '日志': '0', '日志详情': '0', '地理日志详情': '0', '结构化输出': '1', '出口并发': '1', '数据并发': '1' });
  let detectorStarts = 0, detectorStops = 0;
  const http = $substore.http, monitoredHttp = Object.create(http);
  for (const method of ['get','post','put','delete','patch']) if (typeof http?.[method] === 'function') monitoredHttp[method] = async options => { const url = String(options?.url || ''); if (/\/start(?:\?|$)/.test(url)) detectorStarts++; if (/\/stop(?:\?|$)/.test(url)) detectorStops++; return http[method].call(http, options); };
  const substore = { ...$substore, http: monitoredHttp }, consoleQuiet = { log(){}, info(){}, warn(){}, error(){} };
  const detector = new Function('$arguments', 'scriptResourceCache', 'console', '$substore', 'ProxyUtils', `${nativeBundle.ipquality}\nreturn operator;`)(args, scriptResourceCache, consoleQuiet, substore, ProxyUtils);
  const probes = eligibleRows.map(item => ({ ...item.rawNode, name: item.rawNode.p5Structured?.standardizedName || item.rawNode.name }));
  const protectedSourceIds = new Set(state.protectedSources?.sourceIds || []);
  const protectedNodeIds = new Set(state.protectedSources?.nodeIds || []);
  const protectedFingerprints = new Set(state.protectedSources?.connectionFingerprints || []);
  const protectedReviewSourceIds = new Set((state.a2.sourceStates || []).filter(item => item.protectedIdentityReview).map(item => item.sourceId));
  if (probes.some(node => protectedNodeIds.has(node.p5NodeId) || protectedSourceIds.has(node.p5SourceId)
      || protectedFingerprints.has(node.p5ConnectionFingerprint) || protectedReviewSourceIds.has(node.p5SourceId)
      || node.p5Protected === true)) throw new Error('IPQUALITY_PROTECTED_INPUT_BLOCKED');
  const result = await detector(probes, 'ClashMeta', {});
  if (!Array.isArray(result) || result.length !== probes.length || result.some(node => !node.p5Detection || node.p5Detection.schemaVersion !== 'p5-detection/v1')) throw new Error('STRUCTURED_DETECTION_MISSING');
  const rows = new Map(state.a1.nodes.map(row => [row.p5NodeId || row.p1NodeId, row]));
  const nodes = new Map(state.a2.nodes.map(node => [node.nodeId, node]));
  let partialFailureCount = 0;
  for (let i = 0; i < result.length; i++) {
    const id = eligibleRows[i].manifestNode.nodeId, row = rows.get(id), node = nodes.get(id), detection = result[i].p5Detection;
    if (!row || !node) throw new Error('SNAPSHOT_IDENTITY_MISMATCH');
    if (detection.status === 'failed') { partialFailureCount++; if (!row.p5Detection) row.p5Detection = detection; continue; }
    row.p5Detection = detection;
    if (detection.status === 'measured') {
      if (detection.quality === 'Risk' || detection.scoredEvidenceCount > 0) node.quality = detection.quality;
      if (['ISPIP','HostIP'].includes(detection.networkIdentity) || detection.usableEvidenceCount > 0) node.networkIdentity = detection.networkIdentity;
      if (detection.country && /^[A-Z]{2,3}$/.test(detection.country)) node.region = detection.country;
      node.testedAt = detection.measuredAt;
    }
    node.availability = 'UNTESTED';
  }
  state.previousA2 = state.a2; state.a1.generatedAt = new Date().toISOString(); state.a2.generatedAt = state.a1.generatedAt;
  const evidence = { schemaVersion: 'p5-ipquality-evidence/v1', checked: result.length, detectorInputCount: probes.length, partialFailureCount, detectorStarts, detectorStops, protectedNodeMatches: planned.protectedNodeMatches, protectedIdentityReviewMatches: planned.protectedIdentityReviewMatches, protectedInputsExcluded: true, measuredAt: state.a1.generatedAt, ipqualityVersion: '1.6.0-rc1' };
  state.ipqualityEvidence = evidence;
  saveStore(state, [jsonUpdate(N.previousA2, state.previousA2), jsonUpdate(N.status, statusRecord({ detectionStatus: 'pass', lastIPQuality: evidence }))]);
  return { result: 'pass', ...evidence };
}
function discoveryPreview(state) {
  const discovery = buildDiscovery(state, { subs: $substore.read('subs') || [] });
  const oldStates = new Map((state.a2.sourceStates || []).map(item => [item.sourceId, item]));
  const oldCounts = new Map();
  for (const row of state.a1.nodes) { const id = row.p5SourceId || row.p1SourceId; if (id) oldCounts.set(id, (oldCounts.get(id) || 0) + 1); }
  return { sources: discovery.sources.map(source => ({ sourceId: source.sourceId, sourceName: source.displayName, identityReviewRequired: source.identityReviewRequired, identityFingerprint: source.identityFingerprint, identityCandidates: source.identityCandidates, identityCandidateDetails: source.identityCandidates.map(sourceId => ({ sourceId, sourceName: oldStates.get(sourceId)?.sourceName || '', nodeCount: oldCounts.get(sourceId) || 0 })) })) };
}
async function main() {
  const mode = getArg('mode') || 'status';
  if (mode === 'editor') { $content = nativeBundle.editorHtml; $options._res = { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } }; return; }
  if (mode === 'init') {
    const existing = json(N.store, null);
    if (existing) throw new Error('NATIVE_STORE_ALREADY_INITIALIZED');
    const state = emptyStore(), config = defaultConfig();
    writeRecords([jsonUpdate(N.store, state), jsonUpdate(N.a2, state.a2), jsonUpdate(N.previousA2, null), jsonUpdate(N.config, groupConfigText(config)), jsonUpdate(N.exclusions, { schemaVersion: 'p5-source-exclusions/v1', sourceIds: [], subscriptionNames: [] }), jsonUpdate(N.archive, { schemaVersion: 'p5-special-archive/v1', items: [] }), jsonUpdate(N.status, { schemaVersion: 'p5-native-status/v1', generationStatus: 'unknown', hasLastGoodConfig: false }), jsonUpdate(N.artifact, {})]);
    $content = JSON.stringify({ result: 'pass', initialized: true, airportRequestsAdded: 0, detectorStartsAdded: 0 }); return;
  }
  if (mode === 'status') {
    const status = json(N.status, { schemaVersion: 'p5-native-status/v1', generationStatus: 'unknown', hasLastGoodConfig: false });
    const lock = $substore.read('p5-native-operation-lock-v1');
    $content = JSON.stringify({ ...status, operationInProgress: lock && Number(lock.expiresAt) > Date.now() ? { mode: lock.mode, startedAt: lock.startedAt } : null }); return;
  }
  if (mode === 'discover') { $content = JSON.stringify(discoveryPreview(loadStore())); return; }
  if (mode === 'ipqualityPlan') {
    const state = loadStore();
    const { planned } = planQuality(state);
    $content = JSON.stringify({ result: 'pass', selectedCount: planned.eligibleRows.length, eligibleNodeIds: planned.eligibleRows.map(item => item.manifestNode.nodeId), protectedSourceCount: planned.protectedSourceCount, protectedNodeCount: planned.protectedNodeCount, protectedNodeMatches: planned.protectedNodeMatches, protectedIdentityReviewMatches: planned.protectedIdentityReviewMatches, detectorStarts: 0, executed: false }); return;
  }
  if (mode === 'refresh') {
    const result = await withOperationLock('refresh', () => refresh(loadStore(), getArg('sourceId') || null));
    $content = JSON.stringify({ result: 'pass', ...result, airportRequestsAdded: result.feedFetches || 0, detectorStartsAdded: 0 }); return;
  }
  if (mode === 'ipquality') {
    const requested = getArg('nodeIds').split(',').map(value => value.trim()).filter(Boolean);
    const result = await withOperationLock('ipquality', () => runIPQuality(loadStore(), requested));
    $content = JSON.stringify(result); return;
  }
  if (mode === 'generate') {
    const result = await withOperationLock('generate', () => generate(loadStore()));
    $content = JSON.stringify(result); return;
  }
  if (mode === 'confirmIdentity') {
    const result = await withOperationLock('confirmIdentity', async () => {
      const state = loadStore(), fingerprint = getArg('identityFingerprint'), sourceId = getArg('sourceId');
      if (!/^[a-f0-9]{24}$/i.test(fingerprint) || !/^[A-Za-z0-9._-]{1,160}$/.test(sourceId)) throw new Error('IDENTITY_CONFIRMATION_INVALID');
      state.sourceRegistry.fingerprintToSourceId ||= {}; state.sourceRegistry.identityCandidatesByFingerprint ||= {};
      state.sourceRegistry.fingerprintToSourceId[fingerprint] = sourceId; delete state.sourceRegistry.identityCandidatesByFingerprint[fingerprint];
      saveStore(state); return refresh(state, sourceId);
    });
    $content = JSON.stringify({ result: 'pass', ...result }); return;
  }
  if (mode === 'restore') {
    const result = await withOperationLock('restore', () => {
      const state = loadStore();
      if (!state.lastGoodConfigText) throw new Error('LAST_GOOD_CONFIG_MISSING');
      parseGroupConfig(state.lastGoodConfigText); writeRecords([[N.config, state.lastGoodConfigText, 'text']]);
      return { result: 'pass', restored: true };
    });
    $content = JSON.stringify(result); return;
  }
  if (mode === 'daily') {
    const result = await withOperationLock('daily', async () => {
      const state = loadStore(), refreshResult = await refresh(state);
      let qualityResult;
      try { qualityResult = await runIPQuality(state); }
      catch (error) { qualityResult = { result: 'skipped', errorCategory: /^[A-Z0-9_]{1,80}$/.test(String(error?.message || '')) ? String(error.message) : 'IPQUALITY_FAILED', detectorStarts: 0, detectorInputCount: 0 }; }
      const generationResult = generate(state);
      return { refresh: refreshResult, ipquality: qualityResult, generation: generationResult };
    });
    $content = JSON.stringify({ result: 'pass', ...result }); return;
  }
  throw new Error('MODE_UNSUPPORTED');
}

try {
  await main();
} catch (error) {
  const code = /^[A-Z0-9_]{1,80}$/.test(String(error?.message || '')) ? String(error.message) : 'P5_NATIVE_OPERATOR_FAILED';
  if (getArg('mode') === 'generate' || getArg('mode') === 'daily') {
    try { updateStatus({ generationStatus: 'failed', lastGenerationError: code, hasLastGoodConfig: Boolean(json(N.store)?.lastGoodConfigText) }); } catch {}
  }
  $content = JSON.stringify({ result: 'failed', errorCategory: code, elapsedMs: Date.now() - startedAt });
}
