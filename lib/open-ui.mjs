// `lycao` (인자 없이): 웹 화면을 연다. 서버가 안 떠 있으면 뒤에서 띄운다 (터미널을 닫아도 남는다)
//   서버 기록은 <ROOT>/ui.log(0600). 끄려면 웹 서버 프로세스를 끝내거나 `lycao-ui`로 앞에서 켜서 쓴다
//   브라우저: 맥 open, WSL은 Windows 쪽 기본 브라우저, 리눅스 xdg-open. 못 열면 주소만 알린다
import { execFile, spawn } from 'node:child_process';
import { openSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT } from './room.mjs';
import { tt } from './i18n.mjs';

export const SERVER = join(dirname(fileURLToPath(import.meta.url)), '..', 'ui', 'server.mjs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const isWsl = () => { try { return /microsoft/i.test(readFileSync('/proc/version', 'utf8')); } catch { return false; } };

export async function up(url) {
  try { const r = await fetch(url + '/api/sessions/clis', { signal: AbortSignal.timeout(1500) }); return r.ok; } catch { return false; }
}
function browse(url) {
  const [cmd, args] = process.platform === 'darwin' ? ['open', [url]]
    : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]]
    : isWsl() ? ['cmd.exe', ['/c', 'start', '', url]]
    : ['xdg-open', [url]];
  return new Promise(resolve => {
    const p = spawn(cmd, args, { stdio: 'ignore', detached: true });
    p.on('error', () => resolve(false)); p.on('spawn', () => { p.unref(); resolve(true); });
  });
}

// 이 컴퓨터의 파일 관리자로 폴더를 연다. 맥에서 그냥 open을 쓰면 이름이 .app으로 끝나는 폴더는 프로그램으로 실행된다. WSL의 explorer는 잘 열고도 실패로 끝난다
export function openFolder(at) {
  const [cmd, args, lax] = process.platform === 'darwin' ? ['open', ['-a', 'Finder', at]] : process.platform === 'win32' || isWsl() ? ['explorer.exe', ['.'], true] : ['xdg-open', [at]];
  if (!statSync(at, { throwIfNoEntry: false })?.isDirectory()) return Promise.reject(new Error(tt('err.cwdMissing', { path: at })));
  return new Promise((done, fail) => execFile(cmd, args, { cwd: at, timeout: 10_000 }, e => e && !(lax && typeof e.code === 'number') ? fail(new Error(tt('err.openFolder', { path: at }))) : done()));
}

// VS Code로 폴더를 연다 (채팅의 /vsc). 맥은 앱을 바로 부른다. 앱에서 켠 서버의 PATH에는 code가 없을 수 있다. 윈도우의 code는 배치 파일이라 cmd로 부르고, 경로는 명령줄에 넣지 않고 그 폴더에서 연다
export function openCode(at) {
  const [cmd, args] = process.platform === 'darwin' ? ['open', ['-a', 'Visual Studio Code', at]] : process.platform === 'win32' ? ['cmd', ['/c', 'code', '.']] : ['code', ['.']];
  if (!statSync(at, { throwIfNoEntry: false })?.isDirectory()) return Promise.reject(new Error(tt('err.cwdMissing', { path: at })));
  return new Promise((done, fail) => execFile(cmd, args, { cwd: at, timeout: 20_000, windowsHide: true }, e => e ? fail(new Error(tt('err.openCode'))) : done()));
}

export async function openUi({ port = 4747, browser = true } = {}) {
  const url = `http://localhost:${port}`;
  if (!(await up(url))) {
    mkdirSync(ROOT, { recursive: true });
    const log = join(ROOT, 'ui.log'), fd = openSync(log, 'a', 0o600);
    spawn(process.execPath, [SERVER, '--port', String(port)], { detached: true, stdio: ['ignore', fd, fd] }).unref();
    for (let i = 0; i < 40 && !(await up(url)); i++) await sleep(250);
    if (!(await up(url))) { console.error(tt('ui.startFailed', { log })); return 1; }
    console.log(tt('ui.started', { url }));
  }
  if (!browser || !(await browse(url))) console.log(tt('ui.openInBrowser', { url }));
  else console.log(url);
  return 0;
}
