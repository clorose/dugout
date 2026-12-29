// 맥 앱에서 돌 lycao 코드를 한 폴더에 모은다. 앱 전체(build.mjs)와 코드 묶음(code.mjs)이 함께 쓴다
//   파일 목록은 package.json의 files 그대로다 (npm 꾸러미와 같은 내용)
import { cpSync, chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

export const NODE = 'v24.24.0'; // 앱에 넣을 Node(LTS). 올릴 때 여기만 바꾼다
const git = (root, ...a) => { try { return execFileSync('git', ['-C', root, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return ''; } };

// 앱 껍데기의 해시: 창(Rust), 지킴이, 내장 Node. 이것이 바뀌면 코드만 갈아 끼워서는 안 된다
export function shellOf(root) {
  const h = createHash('sha256').update(NODE), t = 'desktop/src-tauri', walk = d => readdirSync(join(root, d), { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : 1).flatMap(e => e.isDirectory() ? walk(`${d}/${e.name}`) : [`${d}/${e.name}`]);
  for (const f of [...walk(`${t}/src`), ...walk(`${t}/icons`), ...walk('desktop/loading'), ...['Cargo.toml', 'Cargo.lock', 'build.rs', 'Info.plist', 'entitlements.plist', 'tauri.conf.json'].map(f => `${t}/${f}`), 'desktop/host.mjs', 'lib/desktop.mjs', 'lib/code-pack.mjs']) if (!f.endsWith('.DS_Store')) h.update(f).update(readFileSync(join(root, f)));
  return h.digest('hex').slice(0, 16);
}
export function gather(root, out, plat, { at = Date.now() } = {}) {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  rmSync(out, { recursive: true, force: true }); mkdirSync(out, { recursive: true });
  for (const f of ['package.json', 'desktop/host.mjs', ...pkg.files]) cpSync(join(root, f), join(out, f), { dereference: true });
  // 실행에 필요한 것만: node-pty는 원본·다른 기기용 파일까지 26MB라 골라 담는다
  const mod = (m, keep) => { for (const f of keep) if (existsSync(join(root, 'node_modules', m, f))) cpSync(join(root, 'node_modules', m, f), join(out, 'node_modules', m, f), { recursive: true, dereference: true }); };
  mod('node-pty', ['package.json', 'LICENSE', 'lib', `prebuilds/${plat}`]);
  mod('@xterm/headless', ['package.json', 'LICENSE', 'lib-headless']);
  if (!existsSync(join(out, 'node_modules/node-pty/prebuilds', plat, 'pty.node'))) throw new Error(`node-pty에 ${plat}용 파일이 없습니다. pnpm install을 먼저 하세요`);
  chmodSync(join(out, 'node_modules/node-pty/prebuilds', plat, 'spawn-helper'), 0o755);
  const build = { version: pkg.version, id: git(root, 'rev-parse', 'HEAD').slice(0, 12) || 'none', at, shell: shellOf(root), plat };
  writeFileSync(join(out, 'build.json'), JSON.stringify(build)); return build;
}
