import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHmac } from 'node:crypto';
import { isAllowedHttpMetaHost, planProtectedIPQuality } from '../src/ipquality_gate.mjs';
import { createOperationLock } from '../src/operation_lock.mjs';
import { fragmentCacheKey, forceRefreshUrl } from '../src/subscription_url.mjs';
import { createDefaultGroupConfig } from '../src/default_group_config.mjs';
import p5Logic from '../src/p5_logic.js';

const root = new URL('../', import.meta.url);
const read = path => readFileSync(new URL(path, root), 'utf8');
assert.doesNotMatch(read('src/ipquality.js'), /\b(?:apiKey|key)\s*=\s*["'][A-Za-z0-9]{12,}["']/i, 'IPQuality has no hardcoded provider key');
assert.equal(isAllowedHttpMetaHost('127.0.0.1'), true);
assert.equal(isAllowedHttpMetaHost('http-meta-p1'), true, 'private single-label container service names are allowed');
assert.equal(isAllowedHttpMetaHost('meta.example.com'), false, 'public or dotted hostnames are rejected');
assert.equal(isAllowedHttpMetaHost('169.254.169.254'), false, 'non-loopback IPs are rejected');
const engineSource = read('src/group_engine.js');
const engine = new Function(`${engineSource}\nreturn createP3GroupEngine;`)()();
const configText = read('fixtures/synthetic_group_config.js');
const configMatch = configText.match(/P3_GROUP_CONFIG = Object\.freeze\(\s*([\s\S]*?)\s*\);/);
assert.ok(configMatch, 'synthetic group config has marker');
const config = JSON.parse(configMatch[1]);
assert.deepEqual(engine.validateConfig(config), []);

const builtJs = read('operators/P5-Native.js');
const runnerLink = JSON.parse(read('SubStore-Native-Runner.json')).process[0].args.content;
const dailyLink = JSON.parse(read('SubStore-Native-Daily-Trigger.json')).process[0].args.content;
assert.match(runnerLink, /\/Sub-Store\/V6\/operators\/P5-Native\.js#mode=status$/);
assert.match(dailyLink, /\/Sub-Store\/V6\/operators\/P5-Native\.js#mode=daily$/);
new Function(`return async function operator(input, targetPlatform, context) {\n${builtJs}\n}`);
assert.doesNotMatch(builtJs, /require\(['"]fs['"]\)|\/opt\/app\/data|private_adapter|release_sync/);
assert.match(builtJs, /substore\.write\(all, 'files'\)/);
assert.doesNotMatch(builtJs, /home-via-dmit/);
assert.match(builtJs, /getArg\('mode'\) \|\| 'status'/);
assert.match(builtJs, /withOperationLock\('generate'/, 'manual generation uses the shared operation lock');
assert.match(builtJs, /withOperationLock\('restore'/, 'last-good restore uses the shared operation lock');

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

console.log(JSON.stringify({ result: 'pass', configValidation: true, operatorCompiles: true, runtimeHasNoPathWrapper: true, stableSourceId: true, fragmentPreservation: true, operationLock: true, protectedIdentityGate: true, protectedGroupBlock: true, specialArchive: true, defaultPolicy: true, syntheticGrouping: true, templateCount: 4 }));
