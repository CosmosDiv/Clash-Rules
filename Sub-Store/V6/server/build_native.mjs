import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = path => readFileSync(resolve(root, path), 'utf8');
const moduleBody = path => read(path).replace(/^import\s+[^\n]+\n/gm, '').replace(/^export\s+(?=(?:async\s+)?function\b)/gm, '');
const template = read('server/native_operator.template.js');
const values = {
  __P5_ENGINE_SOURCE__: read('src/group_engine.js'),
  __P5_DISCOVERY_SOURCE__: moduleBody('src/source_discovery.mjs'),
  __P5_REFRESH_CORE_SOURCE__: moduleBody('src/refresh_core.mjs'),
  __P5_STANDARDIZER_SOURCE__: read('src/node_standardizer.js'),
  __P5_IPQUALITY_GATE_SOURCE__: moduleBody('src/ipquality_gate.mjs'),
  __P5_IPQUALITY_SOURCE__: read('src/ipquality.js'),
  __P5_LOGIC_SOURCE__: read('src/p5_logic.js'),
  __P5_OPERATION_LOCK_SOURCE__: moduleBody('src/operation_lock.mjs'),
  __P5_DIAGNOSTICS_SOURCE__: moduleBody('src/diagnostics.mjs'),
  __P5_SUBSCRIPTION_URL_SOURCE__: moduleBody('src/subscription_url.mjs'),
  __P5_DEFAULT_GROUP_CONFIG_SOURCE__: moduleBody('src/default_group_config.mjs'),
  __P5_TEMPLATES__: Object.fromEntries([
    'mihomo_pro_v6.0.0-rc1.yaml', 'openclash_pro_v6.0.0-rc1.yaml',
    'openclash_pro_smart_v6.0.0-rc1.yaml', 'surfing_pro_v6.0.0-rc1.yaml',
  ].map(name => [name, read(`templates/${name}`)])),
  __P5_EDITOR_HTML__: read('SubStore-Editor.html'),
};
let output = template;
for (const [marker, value] of Object.entries(values)) output = output.replaceAll(marker, () => JSON.stringify(value));
const remaining = output.match(/__P5_[A-Z0-9_]+__/);
if (remaining) throw new Error(`NATIVE_TEMPLATE_MARKER_REMAINS:${remaining[0]}`);
mkdirSync(resolve(root, 'operators'), { recursive: true });
writeFileSync(resolve(root, 'operators/P5-Native.js'), output, { mode: 0o600 });

const rawUrl = 'https://raw.githubusercontent.com/CosmosDiv/Clash-Rules/main/Sub-Store/V6/operators/P5-Native.js';
writeFileSync(resolve(root, 'SubStore-Native-Runner.json'), JSON.stringify({
  name: 'P5 Native Runner', type: 'text', source: 'local', content: ' ',
  process: [{ type: 'Script Operator', args: { mode: 'link', content: `${rawUrl}#mode=status` } }],
}, null, 2) + '\n');
writeFileSync(resolve(root, 'SubStore-Native-Daily-Trigger.json'), JSON.stringify({
  name: 'P5 Native Daily Trigger', type: 'text', source: 'local', content: ' ',
  process: [{ type: 'Script Operator', args: { mode: 'link', content: `${rawUrl}#mode=daily` } }],
}, null, 2) + '\n');

const publicFiles = [
  'README.md', 'build_editor.py',
  'operators/P5-Native.js', 'SubStore-Native-Runner.json', 'SubStore-Native-Daily-Trigger.json', 'SubStore-Editor.html',
  'templates/mihomo_pro_v6.0.0-rc1.yaml', 'templates/openclash_pro_v6.0.0-rc1.yaml',
  'templates/openclash_pro_smart_v6.0.0-rc1.yaml', 'templates/surfing_pro_v6.0.0-rc1.yaml',
  'src/group_engine.js', 'src/source_discovery.mjs', 'src/refresh_core.mjs', 'src/node_standardizer.js',
  'src/ipquality_gate.mjs', 'src/ipquality.js', 'src/p5_logic.js', 'src/operation_lock.mjs', 'src/diagnostics.mjs', 'src/subscription_url.mjs', 'src/default_group_config.mjs', 'server/native_operator.template.js',
  'server/build_native.mjs', 'editor/app.js', 'editor/index.html', 'editor/styles.css',
  'reference/README.md', 'reference/node_standardizer_v2.1.6.js',
  'fixtures/synthetic_a2.json', 'fixtures/synthetic_group_config.js', 'tests/test_native.mjs',
  'DATA_CONTRACT.md', 'FILE_ROLES.md', 'USER_GUIDE.md',
];
const manifest = {
  schemaVersion: 'p5-native-version-manifest/v1',
  version: 'P5-Native-1.0.0',
  sourceBasis: 'P5 Native final release candidate',
  files: Object.fromEntries(publicFiles.map(path => [path, createHash('sha256').update(read(path)).digest('hex')])),
};
writeFileSync(resolve(root, 'VERSION_MANIFEST.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(JSON.stringify({ result: 'pass', output: 'operators/P5-Native.js', bytes: Buffer.byteLength(output), manifestFiles: publicFiles.length }));
