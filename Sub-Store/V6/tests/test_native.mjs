import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHmac } from 'node:crypto';
import { isAllowedHttpMetaHost, planProtectedIPQuality } from '../src/ipquality_gate.mjs';
import { createOperationLock } from '../src/operation_lock.mjs';
import { diagnosticError, safeDiagnostic } from '../src/diagnostics.mjs';
import { refreshSources } from '../src/refresh_core.mjs';
import { fragmentCacheKey, forceRefreshUrl } from '../src/subscription_url.mjs';
import { createDefaultGroupConfig } from '../src/default_group_config.mjs';
import p5Logic from '../src/p5_logic.js';

const root = new URL('../', import.meta.url);
const read = path => readFileSync(new URL(path, root), 'utf8');
const standardizer = new Function('$arguments', 'scriptResourceCache', 'console', `${read('src/node_standardizer.js')}\nreturn operator;`)({}, {}, { log(){}, warn(){}, error(){} });
const standardizerCheck = standardizer.analyzeStructured([
  'Synthetic TLS', 'Synthetic AnyTLS', 'Synthetic TL', 'Synthetic AnyTLS JP', 'Synthetic SG AnyTLS',
].map(name => ({ name, type: 'vless', server: 'synthetic.invalid', port: 443, uuid: 'synthetic-only' })));
assert.equal(standardizerCheck.version, '3.0.0-rc2', 'full Node Standardizer runs for structured metadata');
assert.deepEqual(standardizerCheck.nodes.map(node => node.region), ['Unknown', 'Unknown', 'Unknown', 'JP', 'SG'], 'TLS/TL are not inferred as Timor-Leste while other clear regions remain available');
assert.equal(standardizerCheck.excluded.length, 0, 'unknown region does not exclude nodes');
const legacyRegionNames = standardizer.analyzeStructured([
  'TL @Legacy｜Old Node', 'TL @Legacy Std｜Old Node', 'TLS', 'AnyTLS', 'JP TLS',
].map(name => ({ name, type: 'vless', server: 'synthetic.invalid', port: 443, uuid: 'synthetic-only' })));
assert.deepEqual(legacyRegionNames.nodes.map(node => node.region), ['Unknown', 'Unknown', 'Unknown', 'Unknown', 'JP'], 'legacy TL labels and TLS protocols do not override Unknown or another explicit region');
assert.equal(legacyRegionNames.excluded.length, 0, 'legacy TL names remain in the node list');
const regionTagBlock = read('src/node_standardizer.js').match(/const REGION_TAGS = new Set\(\[([\s\S]*?)\]\);/)?.[1];
assert.ok(regionTagBlock && !/"TL"/.test(regionTagBlock), 'TL is removed from accepted generated region tags');
const localSnapshot = await refreshSources({
  db: { subs: [{ name: 'Synthetic Local Snapshot', source: 'local', content: 'fixture' }] },
  hmacKey: Buffer.alloc(32, 7),
  fetchSource: async () => ({ nodes: [{ name: 'Synthetic local node', type: 'ss', server: 'synthetic.invalid', port: 12345 }], cacheState: 'local-content', remoteFreshness: 'not-applicable' }),
  standardize: async proxies => ({ version: 'test', excluded: [], nodes: proxies.map((proxy, index) => ({ index, originalName: proxy.name, region: 'Unknown', multiplier: null, attributes: {}, displaySuggestion: 'Unknown @Synthetic' })) }),
});
assert.equal(localSnapshot.a2.sourceStates[0].freshness, 'not-applicable', 'local snapshots are not reported as remote refreshes');
assert.equal(localSnapshot.a2.sourceStates[0].lastRemoteSuccessAt, null, 'local snapshots do not advance the remote-success timestamp');
const duplicateSnapshot = await refreshSources({
  db: { subs: [{ name: 'Synthetic Duplicate Snapshot', source: 'local', content: 'fixture' }] },
  hmacKey: Buffer.alloc(32, 8),
  fetchSource: async () => ({ nodes: [
    { name: 'Synthetic One US', type: 'ss', server: 'synthetic.invalid', port: 12345 },
    { name: 'Synthetic Two JP', type: 'ss', server: 'synthetic.invalid', port: 12345 },
  ], remoteFreshness: 'not-applicable' }),
  standardize: async proxies => ({ version: 'test', excluded: [], nodes: proxies.map((proxy, index) => ({ index, originalName: proxy.name, region: proxy.name.endsWith('JP') ? 'JP' : 'US', multiplier: null, attributes: {}, displaySuggestion: proxy.name })) }),
});
assert.equal(duplicateSnapshot.a1.nodes.length, 1, 'identical connection definitions retain one identity');
assert.equal(duplicateSnapshot.evidence.sourceResults[0].duplicateIdentityRows, 1, 'duplicate raw rows are reported separately from Standardizer exclusions');
assert.equal(duplicateSnapshot.evidence.sourceResults[0].duplicateIdentityNameConflictGroups, 1, 'different logical names on one connection are detected');
assert.equal(duplicateSnapshot.a2.nodes[0].region, duplicateSnapshot.a1.nodes[0].p5Structured.region, 'A1 and A2 select the same representative metadata');
assert.deepEqual(duplicateSnapshot.a1.nodes[0].p5Structured.originalNames, ['Synthetic One US', 'Synthetic Two JP'], 'all logical names on a deduplicated identity remain available');
assert.deepEqual(duplicateSnapshot.a2.nodes[0].originalNames, ['Synthetic One US', 'Synthetic Two JP'], 'A2 carries deduplicated logical names');
assert.doesNotMatch(read('src/ipquality.js'), /\b(?:apiKey|key)\s*=\s*["'][A-Za-z0-9]{12,}["']/i, 'IPQuality has no hardcoded provider key');
assert.equal(isAllowedHttpMetaHost('127.0.0.1'), true);
assert.equal(isAllowedHttpMetaHost('http-meta-p1'), true, 'private single-label container service names are allowed');
assert.equal(isAllowedHttpMetaHost('meta.example.com'), false, 'public or dotted hostnames are rejected');
assert.equal(isAllowedHttpMetaHost('169.254.169.254'), false, 'non-loopback IPs are rejected');
const engineSource = read('src/group_engine.js');
const engine = new Function(`${engineSource}\nreturn createP3GroupEngine;`)()();
const aliasConfig = createDefaultGroupConfig(engine.groups);
aliasConfig.rules.push({ id: 'test-original-name-alias', scope: 'condition', op: 'add', selector: { originalNameIncludes: ['Synthetic Two JP'] }, groups: ['Google'] });
const aliasArtifact = engine.buildArtifact({ schemaVersion: 'p3-a2/v1', sourceCount: 1, sourceStates: [{ sourceId: 'src_synthetic', status: 'success' }], nodes: [{ nodeId: 'nd_synthetic', sourceId: 'src_synthetic', originalName: 'Synthetic One US', originalNames: ['Synthetic One US', 'Synthetic Two JP'], region: 'Unknown', quality: 'UNTESTED', networkIdentity: 'UNTESTED', availability: 'UNTESTED', attributes: [] }] }, aliasConfig);
assert.equal(aliasArtifact.ok, true);
assert.ok(aliasArtifact.artifact.nodes[0].groups.includes('Google'), 'logical alias keywords remain selectable after identity deduplication');
const configText = read('fixtures/synthetic_group_config.js');
const configMatch = configText.match(/P3_GROUP_CONFIG = Object\.freeze\(\s*([\s\S]*?)\s*\);/);
assert.ok(configMatch, 'synthetic group config has marker');
const config = JSON.parse(configMatch[1]);
assert.deepEqual(engine.validateConfig(config), []);

const builtJs = read('operators/P5-Native.js');
const operatorTemplate = read('server/native_operator.template.js');
const ipqualitySummarySource = operatorTemplate.match(/function summarizeIPQualityResults\(results\) \{[\s\S]*?\n\}/)?.[0];
assert.ok(ipqualitySummarySource, 'IPQuality task and detection outcomes are summarized separately');
const summarizeIPQualityResults = new Function(`${ipqualitySummarySource}\nreturn summarizeIPQualityResults;`)();
assert.deepEqual(summarizeIPQualityResults([{ p5Detection: { status: 'measured' } }, { p5Detection: { status: 'failed' } }]), {
  taskStatus: 'completed', result: 'partial', detectionStatus: 'partial', checked: 2, measuredCount: 1, failedCount: 1, unsupportedCount: 0,
});
assert.deepEqual(summarizeIPQualityResults([{ p5Detection: { status: 'failed' } }, { p5Detection: { status: 'failed' } }]), {
  taskStatus: 'completed', result: 'failed', detectionStatus: 'failed', checked: 2, measuredCount: 0, failedCount: 2, unsupportedCount: 0,
});
assert.equal(summarizeIPQualityResults([{ p5Detection: { status: 'unsupported' } }]).detectionStatus, 'unrated');
assert.equal(summarizeIPQualityResults([{ p5Detection: { status: 'measured' } }]).detectionStatus, 'pass');
assert.match(operatorTemplate, /detectionStatus: summary\.detectionStatus/);
assert.match(operatorTemplate, /result: result\.ipquality\.result === 'pass' \? 'pass' : 'partial', taskStatus: 'completed'/);
const editorApp = read('editor/app.js');
assert.match(editorApp, /"protectedIdentityReview"/);
assert.match(editorApp, /"lastErrorStage"/);
assert.match(editorApp, /state\.protectedIdentityReview != null && typeof state\.protectedIdentityReview !== "boolean"/);
assert.match(editorApp, /state\.lastErrorStage != null && typeof state\.lastErrorStage !== "string"/);
const runnerLink = JSON.parse(read('SubStore-Native-Runner.json')).process[0].args.content;
const dailyLink = JSON.parse(read('SubStore-Native-Daily-Trigger.json')).process[0].args.content;
assert.match(runnerLink, /\/Sub-Store\/V6\/operators\/P5-Native\.js#mode=status$/);
assert.match(dailyLink, /\/Sub-Store\/V6\/operators\/P5-Native\.js#mode=daily$/);
new Function(`return async function operator(input, targetPlatform, context) {\n${builtJs}\n}`);
const groupConfigTextBody = builtJs.match(/function groupConfigText\(config\) \{([\s\S]*?)\n\}/)?.[1];
assert.ok(groupConfigTextBody, 'operator includes the group config serializer');
const serializeGroupConfig = new Function('config', groupConfigTextBody);
const freshConfigText = serializeGroupConfig(createDefaultGroupConfig(engine.groups));
const freshConfigMatch = freshConfigText.match(/^\/\* P3_GROUP_CONFIG_BEGIN \*\/\s*const P3_GROUP_CONFIG = Object\.freeze\(\s*([\s\S]*?)\s*\);\s*export default P3_GROUP_CONFIG;\s*\/\* P3_GROUP_CONFIG_END \*\/\s*$/);
assert.ok(freshConfigMatch, 'fresh default config is stored as the raw parseable JS contract');
assert.deepEqual(engine.validateConfig(JSON.parse(freshConfigMatch[1])), [], 'fresh default config validates');
assert.match(builtJs, /jsonUpdate\(N\.previousA2, null\), \[N\.config, groupConfigText\(config\), 'text'\]/, 'initialization stores group config as raw text, not a JSON-encoded string');
assert.match(builtJs, /state\.specialArchive = runSyncStage\('group-generation'/, 'configuration errors discovered during refresh retain the generation stage');
assert.doesNotMatch(builtJs, /require\(['"]fs['"]\)|\/opt\/app\/data|private_adapter|release_sync/);
assert.match(builtJs, /substore\.write\(all, 'files'\)/);
assert.doesNotMatch(builtJs, /home-via-dmit/);
assert.match(builtJs, /getArg\('mode'\) \|\| 'status'/);
assert.match(builtJs, /withOperationLock\('generate'/, 'manual generation uses the shared operation lock');
assert.match(builtJs, /withOperationLock\('restore'/, 'last-good restore uses the shared operation lock');
assert.match(builtJs, /function writeRecords\(updates, lock = null\)/, 'private file commits accept the operation lock guard');
assert.match(builtJs, /lock\?\.assertOwned\(\);\s*try \{ \$substore\.write\(all, 'files'\); \}/, 'private file commits verify ownership immediately before writing');
assert.match(builtJs, /function writeNativeCache\(key, value, lock = null\)\s*\{\s*lock\?\.assertOwned\(\);/, 'native cache rollback writes verify lock ownership');
assert.match(builtJs, /writeNativeCache\(cacheKeys\[i\], oldCache\[i\], lock\)/, 'stale refresh tasks cannot restore native cache values');
const sourceFetchPosition = builtJs.indexOf("const fetched = await runAsyncStage('subscription-download'");
assert.ok(sourceFetchPosition >= 0 && builtJs.lastIndexOf('lock?.assertOwned();', sourceFetchPosition) >= 0
  && builtJs.indexOf('lock?.assertOwned();', sourceFetchPosition) > sourceFetchPosition,
'source fetch boundaries verify ownership before and after Sub-Store artifact generation');
assert.match(builtJs, /'subscription-download'/, 'subscription errors retain a safe download stage');
assert.match(builtJs, /'response-parse'/, 'invalid feed bodies retain a safe parse stage');
assert.match(builtJs, /'protection-gate'/, 'protected node errors retain a safe gate stage');
assert.match(builtJs, /detectorStarts: null[\s\S]*providerRequests: null/, 'unknown daily detector and provider counts are not reported as zero');
assert.match(read('src/refresh_core.mjs'), /lastErrorStage: diagnosticStage/, 'per-source failures retain a safe phase');

const unsafeFailure = diagnosticError('subscription-download', new Error('https://private.invalid/secret?uuid=do-not-copy'), { feedAttempts: 1, sourceId: 'private-source', providerRequests: null });
const safeFailure = safeDiagnostic(unsafeFailure, 'operator');
assert.deepEqual(safeFailure, { stage: 'subscription-download', errorCategory: 'SUBSCRIPTION_DOWNLOAD_FAILED', counts: { feedAttempts: 1, providerRequests: null } });
assert.doesNotMatch(JSON.stringify(safeFailure), /private\.invalid|secret|uuid|private-source/);
assert.deepEqual(safeDiagnostic(new Error('SOURCE_RESPONSE_UNPARSEABLE'), 'response-parse').errorCategory, 'SOURCE_RESPONSE_UNPARSEABLE');
assert.deepEqual(safeDiagnostic(new Error('NATIVE_OPERATION_LOCK_LOST'), 'operator').stage, 'operation-lock');
await assert.rejects(refreshSources({
  db: { subs: [{ name: 'Synthetic aggregate', source: 'remote', url: 'https://example.invalid/aggregate' }] },
  hmacKey: Buffer.alloc(32, 11), registry: {},
  previousA1: { nodes: [{ name: 'Synthetic protected', type: 'ss', p5NodeId: 'nd_protected', p5SourceId: 'src_protected', p5ConnectionFingerprint: 'a'.repeat(32), p5Protected: true, _subName: 'Synthetic protected' }] },
  previousA2: { nodes: [{ nodeId: 'nd_protected', sourceId: 'src_protected' }], sourceStates: [{ sourceId: 'src_protected', status: 'success' }] },
  protectedSourceIds: ['src_protected'], protectedConnectionFingerprints: ['a'.repeat(32)],
  fetchSource: async () => { throw diagnosticError('subscription-download', new Error('SYNTHETIC_DOWNLOAD_FAILURE'), { feedAttempts: 1 }); },
  standardize: async () => ({ nodes: [], excluded: [] }),
}), error => {
  const diagnostic = safeDiagnostic(error, 'source-identity');
  assert.equal(diagnostic.stage, 'protection-gate');
  assert.equal(diagnostic.errorCategory, 'PROTECTED_SOURCE_UNRESOLVED');
  assert.equal(diagnostic.relatedStage, 'subscription-download');
  assert.equal(diagnostic.relatedErrorCategory, 'SUBSCRIPTION_DOWNLOAD_FAILED');
  assert.equal(diagnostic.counts.feedAttempts, 1);
  return true;
});

const discoverySource = read('src/source_discovery.mjs')
  .replace(/^import\s+[^\n]+\n/gm, '')
  .replace(/^export\s+(?=(?:async\s+)?function\b)/gm, '');
const discovery = new Function('createHmac', `${discoverySource}\nreturn discoverSources;`)(createHmac);
const key = Buffer.alloc(32, 7);
const first = { name: 'Synthetic Airport', source: 'remote', url: 'https://example.invalid/sub#cacheKey=old', id: 'synthetic-source-1' };
const changed = { ...first, name: 'Renamed Synthetic Airport', url: 'https://example.invalid/sub#cacheKey=new' };
const discover = sub => discovery({ subs: [sub] }, { hmacKey: key });
const sourceA = discover(first).sources[0];
const sourceB = discover(changed).sources[0];
assert.equal(sourceA.sourceId, sourceB.sourceId, 'source ID ignores display name and URL fragment changes when Sub-Store ID is stable');

const cacheUrl = 'https://example.invalid/sub#cacheKey=fixture-cache&headers=%7B%22X-Test%22%3A%22kept%22%7D&noCache=false&insecure=true';
assert.equal(fragmentCacheKey(cacheUrl), '#sub-store-cached-custom-fixture-cache');
const refreshedUrl = forceRefreshUrl(cacheUrl), refreshedFragment = refreshedUrl.split('#')[1];
const refreshedArgs = Object.fromEntries(refreshedFragment.split('&').map(pair => pair.split('=').map(decodeURIComponent)));
assert.equal(refreshedArgs.cacheKey, 'fixture-cache');
assert.equal(refreshedArgs.headers, '{"X-Test":"kept"}');
assert.equal(refreshedArgs.noCache, 'true');
assert.equal(refreshedArgs.insecure, 'true');
const jsonFragment = encodeURIComponent(JSON.stringify({ cacheKey: 'json-cache', headers: '{"UA":"preserved"}', noCache: false, proxy: 'policy' }));
const jsonRefreshed = JSON.parse(decodeURIComponent(forceRefreshUrl(`https://example.invalid/sub#${jsonFragment}`).split('#')[1]));
assert.deepEqual(jsonRefreshed, { cacheKey: 'json-cache', headers: '{"UA":"preserved"}', noCache: true, proxy: 'policy' });

const store = new Map(); let now = 1000, nextToken = 0;
const operationLock = createOperationLock({ read: key => store.get(key), write: (value, key) => store.set(key, value) }, {
  key: 'lock', leaseMs: 100, now: () => now, token: () => `owner-${++nextToken}`,
});
const releaseFirst = operationLock.acquire('refresh');
assert.throws(() => operationLock.acquire('daily'), /NATIVE_OPERATION_IN_PROGRESS/);
releaseFirst();
const releaseStaleOwner = operationLock.acquire('refresh');
now += 101;
const releaseNewOwner = operationLock.acquire('daily');
releaseStaleOwner();
assert.equal(store.get('lock').mode, 'daily', 'stale owner cannot release a newer lock');
releaseNewOwner();
let unblock;
const hold = new Promise(resolve => { unblock = resolve; });
let active = 0, maximumActive = 0;
const firstOperation = operationLock.run('refresh', async () => { active++; maximumActive = Math.max(maximumActive, active); await hold; active--; });
assert.equal(active, 1);
await assert.rejects(operationLock.run('daily', async () => { active++; }), /NATIVE_OPERATION_IN_PROGRESS/);
unblock(); await firstOperation;
assert.equal(maximumActive, 1, 'mutating operations never overlap');

const heartbeatStore = new Map();
const heartbeatLock = createOperationLock({ read: key => heartbeatStore.get(key), write: (value, key) => heartbeatStore.set(key, value) }, {
  key: 'heartbeat-lock', leaseMs: 60, now: Date.now, token: () => 'heartbeat-owner',
});
const longOperation = heartbeatLock.run('refresh', () => new Promise(resolve => setTimeout(resolve, 110)));
await new Promise(resolve => setTimeout(resolve, 80));
assert.throws(() => heartbeatLock.acquire('daily'), /NATIVE_OPERATION_IN_PROGRESS/, 'heartbeat preserves a live lock beyond its initial lease');
await longOperation;
assert.equal(heartbeatStore.get('heartbeat-lock').mode, 'idle', 'completed operation releases its renewed lease');

const renewalFailureStore = new Map(); let failRenewal = false, staleCommitCount = 0;
const renewalFailureLock = createOperationLock({
  read: key => renewalFailureStore.get(key),
  write: (value, key) => {
    if (failRenewal && value?.owner === 'renewal-failure-owner' && value.mode !== 'idle') throw new Error('SYNTHETIC_WRITE_FAILURE');
    renewalFailureStore.set(key, value);
  },
}, { key: 'renewal-failure-lock', leaseMs: 45, now: Date.now, token: () => 'renewal-failure-owner' });
const failedRenewal = renewalFailureLock.run('refresh', async lock => {
  failRenewal = true;
  await new Promise(resolve => setTimeout(resolve, 90));
  lock.assertOwned();
  staleCommitCount++;
});
await assert.rejects(failedRenewal, /NATIVE_OPERATION_LOCK_LOST/, 'renewal storage failures become a guarded ownership loss');
assert.equal(staleCommitCount, 0, 'a task with a failed heartbeat cannot submit data');
assert.equal(renewalFailureStore.get('renewal-failure-lock').owner, null, 'failed task releases its own lock when storage is available');

const ownershipStore = new Map(); let signalStarted, unblockStale;
const startedSignal = new Promise(resolve => { signalStarted = resolve; });
const staleTaskGate = new Promise(resolve => { unblockStale = resolve; });
const ownershipLock = createOperationLock({ read: key => ownershipStore.get(key), write: (value, key) => ownershipStore.set(key, value) }, {
  key: 'ownership-lock', leaseMs: 3000, now: Date.now, token: () => 'old-owner',
});
const oldTask = ownershipLock.run('refresh', async lock => {
  signalStarted();
  await staleTaskGate;
  lock.assertOwned();
  staleCommitCount++;
});
await startedSignal;
ownershipStore.set('ownership-lock', { owner: 'new-owner', mode: 'generate', expiresAt: Date.now() + 10000 });
unblockStale();
await assert.rejects(oldTask, /NATIVE_OPERATION_LOCK_LOST/, 'ownership changes invalidate an older task before submission');
assert.equal(staleCommitCount, 0, 'stale task did not submit after ownership changed');
assert.equal(ownershipStore.get('ownership-lock').owner, 'new-owner', 'old task cleanup cannot delete the new owner lock');

const exceptionStore = new Map();
const exceptionLock = createOperationLock({ read: key => exceptionStore.get(key), write: (value, key) => exceptionStore.set(key, value) }, {
  key: 'exception-lock', leaseMs: 1000, now: Date.now, token: () => 'exception-owner',
});
await assert.rejects(exceptionLock.run('refresh', async () => { throw new Error('SYNTHETIC_TASK_FAILURE'); }), /SYNTHETIC_TASK_FAILURE/);
assert.equal(exceptionStore.get('exception-lock').owner, null, 'task exceptions release the lock owned by that task');

const protectedConfig = JSON.parse(JSON.stringify(config));
protectedConfig.rules = [{ id: 'default-proxy-only', scope: 'default', op: 'default', selector: {}, groups: ['Proxy'] }];
protectedConfig.frontNodes = [{ nodeId: 'nd_pending' }, { nodeId: 'nd_ordinary' }];
protectedConfig.frontSourceIds = ['src_pending'];
protectedConfig.chainLandings = [{ nodeId: 'nd_pending', chainOnly: true, authorized: true }];
protectedConfig.chainPaths = [{ pathId: 'pending-review-path', landingNodeId: 'nd_pending', frontNodeIds: ['nd_ordinary'], businessGroups: ['Dev'], authorized: true, enabled: true }];
const protectedA2 = {
  schemaVersion: 'p3-a2/v1', nodes: [
    { nodeId: 'nd_home', sourceId: 'src_home', displayName: 'Synthetic protected', region: 'US', quality: 'UNTESTED', protected: true },
    { nodeId: 'nd_pending', sourceId: 'src_pending', displayName: 'Synthetic pending', region: 'US', quality: 'UNTESTED', protected: true },
    { nodeId: 'nd_ordinary', sourceId: 'src_ordinary', displayName: 'Synthetic ordinary', region: 'JP', quality: 'UNTESTED' },
  ],
  sourceStates: [
    { sourceId: 'src_home', status: 'identityReviewPending', protectedIdentityReview: true },
    { sourceId: 'src_pending', status: 'success', identityReviewRequired: true, protectedIdentityReview: true, identityCandidates: ['src_home'] },
    { sourceId: 'src_ordinary', status: 'success' },
  ],
};
const protectedA1 = { nodes: [
  { p5NodeId: 'nd_home', p5SourceId: 'src_home', p5ConnectionFingerprint: 'a'.repeat(32), name: 'Synthetic protected', type: 'ss' },
  { p5NodeId: 'nd_pending', p5SourceId: 'src_pending', p5ConnectionFingerprint: 'b'.repeat(32), name: 'Synthetic pending', type: 'ss' },
  { p5NodeId: 'nd_ordinary', p5SourceId: 'src_ordinary', p5ConnectionFingerprint: 'c'.repeat(32), name: 'Synthetic ordinary', type: 'ss' },
] };
const protectedPlan = planProtectedIPQuality(protectedA1, protectedA2, protectedConfig, {
  schemaVersion: 'p5-protected-sources/v1', sourceIds: ['src_home'], nodeIds: [], connectionFingerprints: ['a'.repeat(32)],
}, engine);
assert.equal(protectedPlan.ok, true);
assert.deepEqual(protectedPlan.eligibleNodeIds, ['nd_ordinary'], 'protected and linked pending identities are excluded from detector input');
assert.equal(protectedPlan.protectedIdentityReviewMatches, 1);
const missingProtection = planProtectedIPQuality(protectedA1, protectedA2, protectedConfig, null, engine);
assert.equal(missingProtection.ok, false, 'missing protection configuration fails closed');
const protectedArtifact = engine.buildArtifact(protectedA2, protectedConfig);
assert.equal(protectedArtifact.ok, true);
assert.ok(!protectedArtifact.artifact.nodes.some(node => node.nodeId === 'nd_pending'), 'pending identity cannot inherit Front or Chain roles');
assert.ok(!protectedArtifact.artifact.groups.Chain.some(item => item.id === 'pending-review-path'));
assert.ok(protectedArtifact.artifact.nodes.find(node => node.nodeId === 'nd_ordinary').groups.includes('Proxy'));

const chainConfig = JSON.parse(JSON.stringify(protectedConfig));
chainConfig.frontNodes = [{ nodeId: 'nd_ordinary' }];
chainConfig.frontSourceIds = [];
chainConfig.chainLandings = [{ nodeId: 'nd_home', chainOnly: true, authorized: true }];
chainConfig.chainPaths = [{ pathId: 'authorized-home-chain', landingNodeId: 'nd_home', frontNodeIds: ['nd_ordinary'], businessGroups: ['Dev'], authorized: true, enabled: true }];
const chainA2 = {
  schemaVersion: 'p3-a2/v1', sourceCount: 2,
  sourceStates: [{ sourceId: 'src_home', status: 'success' }, { sourceId: 'src_ordinary', status: 'success' }],
  nodes: [protectedA2.nodes[0], protectedA2.nodes[2]],
};
const protectedChain = engine.buildArtifact(chainA2, chainConfig);
assert.equal(protectedChain.ok, true);
const homeChainNode = protectedChain.artifact.nodes.find(node => node.nodeId === 'nd_home');
assert.ok(homeChainNode.hardBlockReasons.includes('protected-node'), 'chain authorization does not remove probe or direct-exit protection');
assert.ok(!homeChainNode.groups.includes('Proxy') && !homeChainNode.groups.includes('Dev'), 'protected landing is not a direct business exit');
assert.equal(homeChainNode.chainOnly, false, 'protected status does not implicitly assign Chain role');
assert.equal(protectedChain.artifact.chainInstances.find(path => path.pathId === 'authorized-home-chain')?.enabled, true, 'explicitly authorized protected landing may be used by Chain');
assert.ok(protectedChain.artifact.groups.Chain.some(item => item.type === 'chain'), 'authorized Chain path is emitted');
assert.ok(protectedChain.artifact.groups.Dev.some(item => item.type === 'chain'), 'authorized Chain path is limited to its configured business group');
const chainDefinitions = {
  nd_home: { name: 'Synthetic residential', type: 'ss', server: 'home.invalid', port: 12345, cipher: 'aes-128-gcm', password: 'synthetic-only' },
  nd_ordinary: { name: 'Synthetic front', type: 'ss', server: 'front.invalid', port: 23456, cipher: 'aes-128-gcm', password: 'synthetic-only' },
};
const chainTemplate = { proxies: [], 'proxy-groups': engine.groups.map(name => ({ name, type: 'select', proxies: name === 'Dev' ? ['Chain'] : ['REJECT'], 'empty-fallback': 'REJECT' })), rules: [] };
const renderedChain = engine.renderProfile(chainTemplate, protectedChain.artifact, chainConfig, chainDefinitions, 'synthetic-chain.yaml');
assert.equal(renderedChain.ok, true, `authorized protected landing renders safely: ${renderedChain.errors?.join(',') || ''}`);
const renderedHome = renderedChain.profile.proxies.find(proxy => proxy.name.startsWith('Chain @authorized-home-chain'));
assert.equal(renderedHome?.['dialer-proxy'], 'Front @authorized-home-chain', 'chain landing uses the selected ordinary Front');
assert.ok(!renderedChain.profile.proxies.some(proxy => proxy.name === 'Synthetic residential'), 'protected landing is not emitted as a direct proxy');
assert.ok(renderedChain.profile['proxy-groups'].find(group => group.name === 'Dev')?.proxies.includes('Chain [Dev]'), 'the configured business policy can reach its Chain path');
const disabledChainConfig = { ...chainConfig, chainPaths: chainConfig.chainPaths.map(path => ({ ...path, enabled: false })) };
const disabledChain = engine.buildArtifact(chainA2, disabledChainConfig);
assert.equal(disabledChain.ok, true);
assert.ok(!disabledChain.artifact.groups.Chain.some(item => item.id === 'authorized-home-chain'), 'disabling the path removes Chain membership');
assert.ok(!disabledChain.artifact.nodes.find(node => node.nodeId === 'nd_home').groups.includes('Proxy'), 'disabling the path never turns a protected landing into a direct exit');
const unapprovedHomeConfig = { ...chainConfig, chainLandings: [{ nodeId: 'nd_home', chainOnly: true } ] };
const unapprovedHome = engine.buildArtifact(chainA2, unapprovedHomeConfig);
assert.equal(unapprovedHome.artifact.chainInstances.find(path => path.pathId === 'authorized-home-chain')?.enabled, false, 'protected landing requires explicit role authorization');

const emptyProtectionPlan = planProtectedIPQuality(protectedA1, protectedA2, protectedConfig, {
  schemaVersion: 'p5-protected-sources/v1', sourceIds: [], nodeIds: [], connectionFingerprints: [],
}, engine);
assert.equal(emptyProtectionPlan.ok, false, 'an empty protection list remains non-executable for actual IPQuality');
const generationPlanSource = operatorTemplate.match(/function generationQualityPlan\(state\) \{[\s\S]*?\n\}/)?.[0];
assert.ok(generationPlanSource && /generationQualityPlan\(state\)/.test(operatorTemplate.match(/function generate\(state, lock = null\) \{[\s\S]*?\n\}/)?.[0] || ''), 'ordinary generate uses the optional quality-plan path');
const generationQualityPlan = new Function('planQuality', `${generationPlanSource}\nreturn generationQualityPlan;`)(() => ({ planned: null, status: 'unconfigured' }));
assert.deepEqual(generationQualityPlan({}).status, 'unconfigured', 'a new ordinary user without a protection list can generate with IPQuality disabled');
assert.match(operatorTemplate, /const \{ planned, status \} = generationQualityPlan\(state\);[\s\S]*reason: 'PROTECTED_SOURCES_UNCONFIGURED'/, 'plan preview reports the unconfigured state without executing detection');
assert.match(operatorTemplate, /async function runIPQuality[\s\S]*planQuality\(state\)/, 'actual IPQuality execution keeps the strict protection gate');

const protectedRoleConfig = { ...protectedConfig, frontNodes: [{ nodeId: 'nd_home' }], frontSourceIds: [], chainLandings: [{ nodeId: 'nd_home', chainOnly: true, authorized: true }], chainPaths: [] };
const protectedRoleArtifact = engine.buildArtifact({ ...protectedA2, sourceStates: protectedA2.sourceStates.map(state => ({ ...state, status: 'success', identityReviewRequired: false, protectedIdentityReview: false })) }, protectedRoleConfig);
assert.equal(protectedRoleArtifact.ok, true);
const protectedHome = protectedRoleArtifact.artifact.nodes.find(node => node.nodeId === 'nd_home');
assert.deepEqual(protectedRoleArtifact.artifact.excluded.find(node => node.nodeId === 'nd_home')?.reasons, ['protected-node'], 'protection blocks normal use without mislabeling the node as Chain-only');
assert.equal(protectedHome?.chainOnly, false, 'protection does not imply a Chain role');
assert.ok(protectedHome?.hardBlockReasons.includes('protected-node'));
assert.ok(!protectedHome?.groups.includes('Front'), 'protection blocks an explicitly configured Front assignment');

const archiveConfig = { ...protectedConfig, frontNodes: [{ nodeId: 'nd_home' }], frontSourceIds: [], chainLandings: [{ nodeId: 'nd_home', chainOnly: true, authorized: true }], chainPaths: [] };
const archive = p5Logic.archiveSpecialReferences({ nodes: [protectedA2.nodes[0]] }, { nodes: [] }, archiveConfig, [], '2026-12-06T00:00:00.000Z');
assert.equal(archive.length, 1);
assert.deepEqual(archive[0].kinds, ['Chain 落地角色', 'Front 资格']);
assert.equal(p5Logic.compareSnapshots(null, { nodes: [], sourceStates: [] }, archiveConfig, archive).orphans[0].displayName, 'Synthetic protected');

const fixtureA2 = JSON.parse(read('fixtures/synthetic_a2.json'));
assert.equal(fixtureA2.schemaVersion, 'p3-a2/v1');
const artifact = engine.buildArtifact(fixtureA2, config, { nowMs: 1_800_000_000_000 });
assert.equal(artifact.ok, true);
assert.ok(artifact.artifact.nodes.length > 0);
assert.ok(Object.values(artifact.artifact.groups).every(Array.isArray));
const defaultConfig = createDefaultGroupConfig(engine.groups);
assert.deepEqual(engine.validateConfig(defaultConfig), [], 'empty initialization uses the validated candidate default policy');
assert.equal(defaultConfig.naming.mode, 'detailed');
const defaultArtifact = engine.buildArtifact(fixtureA2, defaultConfig);
assert.equal(defaultArtifact.ok, true);
assert.ok(defaultArtifact.artifact.nodes.find(node => node.nodeId === 'nd_11111111111111111111111111111111').groups.includes('YouTube'), 'Bulk and strict quality node enters YouTube');
assert.ok(defaultArtifact.artifact.nodes.find(node => node.nodeId === 'nd_66666666666666666666666666666666').hardBlockReasons.includes('measured-risk'), 'Risk remains blocked despite default rules');

for (const file of [
  'templates/mihomo_pro_v6.0.0-rc1.yaml',
  'templates/openclash_pro_v6.0.0-rc1.yaml',
  'templates/openclash_pro_smart_v6.0.0-rc1.yaml',
  'templates/surfing_pro_v6.0.0-rc1.yaml',
]) {
  const template = read(file);
  assert.ok(template.includes('proxy-groups:'), `${file} includes proxy groups`);
  assert.doesNotMatch(template, /external-controller:\s*(?:0\.0\.0\.0|\*)/i, `${file} keeps management controller private`);
  assert.doesNotMatch(template, /^\s*secret:\s*$/im, `${file} does not retain an empty management secret field`);
}
assert.match(read('SubStore-Editor.html'), /nodeKeys\s*=\s*new Set\(\[[^\]]*"originalNames"/, 'the bundled editor accepts deduplicated logical names in A2');

console.log(JSON.stringify({ result: 'pass', configValidation: true, operatorCompiles: true, runtimeHasNoPathWrapper: true, stableSourceId: true, fragmentPreservation: true, operationLock: true, protectedIdentityGate: true, protectedGroupBlock: true, protectedChainLanding: true, tlRegionDisabled: true, emptyProtectionGenerateOptional: true, specialArchive: true, defaultPolicy: true, syntheticGrouping: true, templateCount: 4 }));
