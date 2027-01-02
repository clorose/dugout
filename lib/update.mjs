// 새 버전 확인. 어떻게 깔았는지에 따라 다르다: npm(pnpm)으로 깔았으면 여기서 npm에 최신 버전을 묻고 명령을 알려 준다.
//   맥 앱은 코드 묶음(lib/code-pack.mjs)만 여기서 받고, 갈아 끼우는 것은 앱의 지킴이(lib/desktop.mjs)가 한다. 앱 껍데기까지 바뀐 버전이면 앱이 전체를 받는다 (desktop/src-tauri/src/update.rs). 저장소를 받아 쓰는 곳에서는 하지 않는다
//   화면(ui/app/update.js)이 켜져 있을 때만 부탁한다. 보내는 것은 패키지 이름뿐이다
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PLAT, buildOf, codeRoot, readJson } from './code-pack.mjs';
import { baseBranch, headAt } from './branch.mjs';
import { ROOT } from './root.mjs';

const HERE = fileURLToPath(import.meta.url), KEEP = 6 * 3600_000; // 화면을 새로 열 때마다 묻지 않게 6시간은 같은 답을 쓴다
export const installedBy = (path = HERE) => /\.app\/Contents\/Resources\//.test(path) ? 'app' : /[\\/](_npx|dlx)[\\/]/.test(path) ? null : /[\\/]node_modules[\\/]lycao[\\/]/.test(path) ? /[\\/]\.?pnpm[\\/]/.test(path) ? 'pnpm' : 'npm' : null;
export const COMMANDS = { npm: 'npm i -g lycao@latest', pnpm: 'pnpm add -g lycao@latest' };
const nums = v => /^v?(\d+)\.(\d+)\.(\d+)$/.exec(v ?? '')?.slice(1).map(Number);
// a가 b보다 새것인가. 0.10은 0.9보다 새것이다. 시험판(1.0.0-beta)과 읽지 못한 것은 새것으로 치지 않는다
export function newer(a, b) { const x = nums(a), y = nums(b); if (!x || !y) return false; const i = x.findIndex((n, k) => n !== y[k]); return i >= 0 && x[i] > y[i]; }
const current = () => { try { return JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version ?? ''; } catch { return ''; } };

let seen = null; // { at, latest }
export const updateInfo = (how = installedBy()) => SHELL && MINE ? { how: 'code', version: MINE.version, id: MINE.id, at: MINE.at, command: null, got, failed: readJson(join(CODE, 'state.json'))?.failed ?? null } : { how: COMMANDS[how] ? how : null, version: current(), command: COMMANDS[how] ?? null };
// → { how, version, command, latest(새 버전이 있을 때만) } | { …, error }. force = 사용자가 `지금 확인`을 눌렀다
export async function checkUpdate({ force = false, how = installedBy(), version = current(), get = fetch, now = Date.now() } = {}) {
  const info = { ...updateInfo(how), version };
  if (info.how === 'code') return { ...info, ...await checkCode({ force, get, now }) };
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

// ---------- 맥 앱의 코드 묶음 ----------
const HOME = join(dirname(HERE), '..'), MINE = buildOf(HOME), CODE = codeRoot(ROOT), LOCAL = join(CODE, 'local');
const SHELL = process.env.LYCAO_APP_SHELL ?? ''; delete process.env.LYCAO_APP_SHELL; // 앱의 지킴이가 켠 서버에만 있다. 여기서 켜는 AI와 그 AI가 켜는 서버에는 물려주지 않는다
const RELEASE = 'https://github.com/clorose/lycao/releases/', LIMIT = 60 << 20;
// 이 맥에서 lycao를 고치는 사람은 source.json { dir: 저장소 }을 두면, 머지할 때마다 그 자리에서 만든 묶음을 GitHub 대신 받는다. 받는 곳만 다르고 서명 확인부터는 똑같다
const source = () => { const d = readJson(join(CODE, 'source.json'))?.dir; return typeof d === 'string' && existsSync(join(d, 'desktop/code.mjs')) ? d : null; };
export const nextNotes = () => { const d = source(); return d ? join(d, 'notes') : undefined; }; // 받기 전에 보여 줄 새 버전의 업데이트 노트
const localNew = () => { const x = source() && readJson(join(LOCAL, 'code.json')); return x && x.at > MINE.at && x.id !== MINE.id ? x : null; };
export const codeReady = () => SHELL && MINE ? localNew()?.at ?? 0 : 0; // 화면이 이 값이 바뀌면 바로 다시 확인한다
const git = (dir, ...a) => new Promise(r => execFile('git', ['--no-optional-locks', '-C', dir, ...a], { encoding: 'utf8', timeout: 10_000 }, (e, out) => r(e ? null : out.trim())));
const shipped = dir => ['package.json', ...JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).files]; // 앱에 들어가는 파일. 문서나 시험만 고친 커밋은 업데이트로 치지 않는다
let got = 0; // 묶음을 받은 만큼(%). 화면이 진행도로 보인다
let feed = null; // GitHub에서 읽은 안내 { at, x }
// → { latest, id, n(이 맥에서 만든 것이면 앱에 들어가는 파일을 고친 새 커밋 수) } | { app: true } 앱 전체를 받아야 한다 | {} 새것이 없다 | { error }
async function checkCode({ force, get, now }) {
  if (source()) { const x = localNew(); return x ? { latest: x.version, id: x.id, n: Number(await git(source(), 'rev-list', '--count', `${MINE.id}..${x.id}`, '--', ...shipped(source()))) || 1 } : {}; }
  if (force || !feed || now - feed.at > KEEP) {
    try {
      const r = await get(`${RELEASE}latest/download/code.json`, { signal: AbortSignal.timeout(10_000) });
      if (r.status === 404) return { app: true }; // 코드 묶음이 없던 때의 릴리스
      if (!r.ok) throw new Error(`HTTP ${r.status}`); feed = { at: now, x: await r.json() };
    } catch (e) { return { error: e.message }; }
  }
  const x = feed.x; if (!newer(x?.version, MINE.version)) return {};
  return x.shell !== SHELL || !x.files?.[PLAT] ? { app: true } : { latest: x.version, id: x.id };
}
// 묶음을 받아 지킴이가 볼 자리에 둔다. 서명은 지킴이가 풀기 전에 본다. 서명 파일을 마지막에 써서 덜 받은 것을 집어 가지 않게 한다
export async function fetchCode({ get = fetch } = {}) {
  if (!SHELL || !MINE) return { error: 'not app' };
  got = 0;
  try {
    const here = source(), x = here ? localNew() : feed?.x, f = x?.files?.[PLAT]; if (!f) throw new Error('no update');
    let buf;
    if (here) buf = readFileSync(join(LOCAL, `lycao_code_${PLAT}.tar.gz`));
    else {
      if (!String(f.url).startsWith(`${RELEASE}download/`)) throw new Error('bad url');
      const r = await get(f.url, { signal: AbortSignal.timeout(300_000) }); if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const size = Number(r.headers.get('content-length')) || 0; if (size > LIMIT) throw new Error('too big');
      const l = []; let n = 0; for await (const c of r.body) { l.push(c); n += c.length; if (n > LIMIT) throw new Error('too big'); if (size) got = Math.min(100, Math.floor(n / size * 100)); } buf = Buffer.concat(l);
    }
    mkdirSync(CODE, { recursive: true, mode: 0o700 }); writeFileSync(join(CODE, 'next.tar.gz'), buf, { mode: 0o600 }); writeFileSync(join(CODE, 'next.sig'), f.sig, { mode: 0o600 });
    got = 100; return { ok: true, id: x.id };
  } catch (e) { got = 0; return { error: e.message }; }
}
// 저장소의 기본 브랜치에 새 커밋이 오면 묶음을 만든다. 앱에 들어가는 파일이 바뀌지 않았으면(문서, 시험) 만들지 않는다
let tried = null, packing = false;
async function lookSource() {
  const dir = source(); if (!dir || packing) return;
  const b = baseBranch(dir), tip = b.branch && b.branch === b.base ? headAt(dir)?.slice(0, 12) : null; if (!tip || tip === tried || tip === MINE.id || tip === readJson(join(LOCAL, 'code.json'))?.id) return;
  packing = true;
  try {
    if (Number(await git(dir, 'rev-list', '--count', `${tip}..${MINE.id}`)) > 0) return; // 지금 쓰는 코드가 아직 머지하지 않은 것이면 옛것으로 되돌리지 않는다
    const files = shipped(dir), diff = await git(dir, 'diff', '--name-only', '-z', MINE.id, tip);
    tried = tip; if (diff !== null && !diff.split('\0').some(f => files.includes(f))) return;
    await new Promise(r => execFile(process.execPath, [join(dir, 'desktop/code.mjs'), '--out', LOCAL], { timeout: 120_000 }, (e, _, err) => { if (e) console.error(`코드 묶음을 만들지 못함: ${err || e.message}`); r(); }));
  } catch (e) { console.error(e.message); } finally { packing = false; }
}
export function watchSource() { if (SHELL && MINE) { lookSource(); setInterval(lookSource, 5000).unref(); } }
