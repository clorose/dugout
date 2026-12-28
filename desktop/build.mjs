// 데스크톱 앱을 만든다: pnpm app:build. 먼저 앱에 넣을 것을 모으고( 내장 Node(src-tauri/bin)와 lycao 파일(src-tauri/app)) Tauri로 묶는다. 둘 다 git에 올리지 않고 빌드할 때마다 새로 만든다.
//   lycao 파일 목록은 package.json의 files를 그대로 쓴다 (npm 꾸러미와 같은 내용). Node는 nodejs.org에서 받아 공식 SHA-256과 맞는지 본다
//   node desktop/build.mjs [--target aarch64-apple-darwin | x86_64-apple-darwin] [--app(.dmg 없이 앱만)] [--prepare(모으기만)]
//   결과: src-tauri/target/<기기>/release/bundle/{macos/lycao.app, dmg/lycao_<버전>_<기기>.dmg}
//   업데이트 서명 키(~/.tauri/lycao.key, 다른 곳이면 TAURI_SIGNING_PRIVATE_KEY)가 있으면 릴리스에 올릴 것을 src-tauri/target/release-files/<버전>/에 모은다: .dmg, 업데이트용 .app.tar.gz, latest.json
//   세 개를 모두 올려야 깔린 앱이 새 버전을 찾는다. 키가 없으면 앱만 만든다. 키를 잃으면 이미 깔린 앱은 더 업데이트할 수 없다
import { cpSync, chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const NODE = 'v24.24.0'; // LTS. 올릴 때 여기만 바꾼다
const TARGETS = { 'aarch64-apple-darwin': 'darwin-arm64', 'x86_64-apple-darwin': 'darwin-x64' };
const here = dirname(fileURLToPath(import.meta.url)), root = join(here, '..'), tauri = join(here, 'src-tauri');
const i = process.argv.indexOf('--target');
const target = i > 0 ? process.argv[i + 1] : `${process.arch === 'arm64' ? 'aarch64' : 'x86_64'}-apple-darwin`, plat = TARGETS[target];
if (!plat || (i < 0 && process.platform !== 'darwin')) { console.error(`아직 만들 수 없는 기기입니다: ${i > 0 ? target : process.platform}. 지금은 맥만 됩니다 (${Object.keys(TARGETS).join(', ')})`); process.exit(1); }

async function node() {
  const cache = join(here, '.cache'), name = `node-${NODE}-${plat}`, dir = join(cache, name);
  if (!existsSync(join(dir, 'bin', 'node'))) {
    mkdirSync(cache, { recursive: true });
    const get = async f => { const r = await fetch(`https://nodejs.org/dist/${NODE}/${f}`); if (!r.ok) throw new Error(`${f}: HTTP ${r.status}`); return Buffer.from(await r.arrayBuffer()); };
    const file = `${name}.tar.gz`, [tar, sums] = await Promise.all([get(file), get('SHASUMS256.txt')]);
    const want = sums.toString().split('\n').find(l => l.endsWith(`  ${file}`))?.split(' ')[0], got = createHash('sha256').update(tar).digest('hex');
    if (!want || want !== got) throw new Error(`${file}의 SHA-256이 공식 값과 다릅니다`);
    writeFileSync(join(cache, file), tar);
    execFileSync('tar', ['-xzf', join(cache, file), '-C', cache, `${name}/bin/node`, `${name}/LICENSE`]);
    rmSync(join(cache, file));
  }
  mkdirSync(join(tauri, 'bin'), { recursive: true });
  const out = join(tauri, 'bin', `lycao-node-${target}`);
  cpSync(join(dir, 'bin', 'node'), out); chmodSync(out, 0o755);
  return join(dir, 'LICENSE');
}

function app(license) {
  const out = join(tauri, 'app'), pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  rmSync(out, { recursive: true, force: true });
  for (const f of ['package.json', 'desktop/host.mjs', ...pkg.files]) cpSync(join(root, f), join(out, f), { dereference: true });
  cpSync(license, join(out, 'NODE_LICENSE'));
  // 실행에 필요한 것만: node-pty는 원본·다른 기기용 파일까지 26MB라 골라 담는다
  const mod = (m, keep) => { for (const f of keep) if (existsSync(join(root, 'node_modules', m, f))) cpSync(join(root, 'node_modules', m, f), join(out, 'node_modules', m, f), { recursive: true, dereference: true }); };
  mod('node-pty', ['package.json', 'LICENSE', 'lib', `prebuilds/${plat}`]);
  mod('@xterm/headless', ['package.json', 'LICENSE', 'lib-headless']);
  if (!existsSync(join(out, 'node_modules/node-pty/prebuilds', plat, 'pty.node'))) throw new Error(`node-pty에 ${plat}용 파일이 없습니다. pnpm install을 먼저 하세요`);
  chmodSync(join(out, 'node_modules/node-pty/prebuilds', plat, 'spawn-helper'), 0o755);
}

app(await node());
console.log(`준비됨: ${target}, Node ${NODE}`);
// CI: .dmg를 꾸미느라 Finder 창을 띄우지 않게 한다.
// Tauri가 src-tauri/app의 package.json을 화면 프로젝트로 알고 거기서 pnpm을 돌려 pnpm-lock.yaml을 남긴다. 묶기 직전에 지운다 (tauri.conf.json의 beforeBundleCommand)
if (process.argv.includes('--prepare')) process.exit(0);
const keyFile = join(homedir(), '.tauri', 'lycao.key'), key = process.env.TAURI_SIGNING_PRIVATE_KEY || (existsSync(keyFile) ? keyFile : null), appOnly = process.argv.includes('--app');
execFileSync('pnpm', ['exec', 'tauri', 'build', '--target', target, ...(appOnly ? ['--bundles', 'app'] : []), ...(key ? ['--config', '{"bundle":{"createUpdaterArtifacts":true}}'] : [])],
  { cwd: here, stdio: 'inherit', env: { ...process.env, CI: 'true', ...(key && { TAURI_SIGNING_PRIVATE_KEY: key, TAURI_SIGNING_PRIVATE_KEY_PASSWORD: process.env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD ?? '' }) } });
if (key && !appOnly) {
  const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')), made = process.env.CARGO_TARGET_DIR || join(tauri, 'target'), bundle = join(made, target, 'release/bundle'), out = join(made, 'release-files', version), arch = target.split('-')[0];
  const dmg = `lycao_${version}_${arch === 'x86_64' ? 'x64' : arch}.dmg`, tar = `lycao_${version}_${arch}.app.tar.gz`, json = join(out, 'latest.json');
  mkdirSync(out, { recursive: true });
  cpSync(join(bundle, 'dmg', dmg), join(out, dmg)); cpSync(join(bundle, 'macos/lycao.app.tar.gz'), join(out, tar));
  const old = existsSync(json) ? JSON.parse(readFileSync(json, 'utf8')).platforms : {}; // 다른 기기용을 먼저 만들었으면 함께 적는다
  writeFileSync(json, JSON.stringify({ version, pub_date: new Date().toISOString(), platforms: { ...old, [`darwin-${arch}`]: { signature: readFileSync(join(bundle, 'macos/lycao.app.tar.gz.sig'), 'utf8').trim(), url: `https://github.com/clorose/lycao/releases/download/lycao-v${version}/${tar}` } } }, null, 2) + '\n');
  console.log(`릴리스에 올릴 것: ${out}`);
} else if (!key) console.log('업데이트 서명 키가 없어서 앱만 만들었습니다. 이 앱은 자동 업데이트로 나눠 줄 수 없습니다');
