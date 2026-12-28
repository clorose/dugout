// 새 버전 확인. 어떻게 깔았는지에 따라 다르다: npm(pnpm)으로 깔았으면 여기서 npm에 최신 버전을 묻고 명령을 알려 준다.
//   맥 앱은 앱이 스스로 확인하고 설치한다 (desktop/src-tauri/src/update.rs). 저장소를 받아 쓰는 곳에서는 하지 않는다
//   화면(ui/app/update.js)이 켜져 있을 때만 부탁한다. 보내는 것은 패키지 이름뿐이다
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const HERE = fileURLToPath(import.meta.url), KEEP = 6 * 3600_000; // 화면을 새로 열 때마다 묻지 않게 6시간은 같은 답을 쓴다
export const installedBy = (path = HERE) => /\.app\/Contents\/Resources\//.test(path) ? 'app' : /[\\/](_npx|dlx)[\\/]/.test(path) ? null : /[\\/]node_modules[\\/]lycao[\\/]/.test(path) ? /[\\/]\.?pnpm[\\/]/.test(path) ? 'pnpm' : 'npm' : null;
export const COMMANDS = { npm: 'npm i -g lycao@latest', pnpm: 'pnpm add -g lycao@latest' };
const nums = v => /^v?(\d+)\.(\d+)\.(\d+)$/.exec(v ?? '')?.slice(1).map(Number);
// a가 b보다 새것인가. 0.10은 0.9보다 새것이다. 시험판(1.0.0-beta)과 읽지 못한 것은 새것으로 치지 않는다
export function newer(a, b) { const x = nums(a), y = nums(b); if (!x || !y) return false; const i = x.findIndex((n, k) => n !== y[k]); return i >= 0 && x[i] > y[i]; }
const current = () => { try { return JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version ?? ''; } catch { return ''; } };

let seen = null; // { at, latest }
export const updateInfo = (how = installedBy()) => ({ how: COMMANDS[how] ? how : null, version: current(), command: COMMANDS[how] ?? null });
// → { how, version, command, latest(새 버전이 있을 때만) } | { …, error }. force = 사용자가 `지금 확인`을 눌렀다
export async function checkUpdate({ force = false, how = installedBy(), version = current(), get = fetch, now = Date.now() } = {}) {
  const info = { ...updateInfo(how), version };
  if (!info.how) return info;
  if (force || !seen || now - seen.at > KEEP) {
    try {
      const r = await get('https://registry.npmjs.org/lycao/latest', { signal: AbortSignal.timeout(10_000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const { version: latest } = await r.json(); if (typeof latest !== 'string' || !latest) throw new Error('no version');
      seen = { at: now, latest };
    } catch (e) { return { ...info, error: e.message }; }
  }
  return newer(seen.latest, version) ? { ...info, latest: seen.latest } : info;
}
