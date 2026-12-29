// 데스크톱 앱(desktop/)의 서버 지킴이. desktop/host.mjs가 앱이 켜져 있는 동안 돌린다. 웹 서버를 켜고 지킨다. 앱(Rust)은 창과 메뉴만 맡고 판단은 모두 여기서 한다.
//   이미 켜진 lycao 서버가 있으면 거기에 붙는다. 그 서버가 꺼지면 여기서 켠다. 다른 프로그램이 포트를 쥐고 있으면 다음 번호를 쓴다
//   서버는 앱에 든 코드나, 그 뒤에 받은 코드 묶음으로 켠다 (lib/code-pack.mjs). 새 묶음이 오면 앱은 두고 서버만 다시 켜고, 켜지지 않으면 바로 앞 코드로 돌아간다
//   앱과는 표준 출력으로 한 줄에 JSON 하나씩: { state: 'ready', url, labels } | { state: 'failed', text, labels }
//   앱이 꺼지면(강제 종료 포함) 표준 입력이 닫힌다. 그때 여기서 켠 서버만 끄고 끝난다. 일하던 AI는 따로 도는 프로세스라 계속한다
import { execFile, spawn } from 'node:child_process';
import { connect } from 'node:net';
import { openSync, closeSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT } from './root.mjs';
import { up } from './open-ui.mjs';
import { buildOf, cleanCode, noteBad, pickCode, takeNext } from './code-pack.mjs';
import { tt } from './i18n.mjs';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const taken = port => new Promise(r => { const c = connect(port, '127.0.0.1'); c.on('connect', () => { c.destroy(); r(true); }); c.on('error', () => r(false)); });
const HERE = join(dirname(fileURLToPath(import.meta.url)), '..'), DRAIN = 600_000, SHAKY = 20_000; // 하던 일을 마치기를 기다리는 시간, 켜고 이 안에 스스로 꺼지면 못 쓰는 코드로 본다
const urlOf = port => `http://localhost:${port}`;

// say(글): 앱에 알린다. 돌려주는 stop(): 여기서 켠 서버를 바로 끄고 지키기를 멈춘다
export function host({ port = 4747, tries = 10, every = 3000, env = process.env, say, bundle = HERE, pub }) {
  let child = null, last = '', off = false, code = bundle, born = 0, swapping = false, at = null, miss = 0;
  const tell = m => { const s = JSON.stringify({ ...m, labels: { show: tt('desktop.show'), quit: tt('desktop.quit'), close: tt('desktop.close'), reload: tt('common.reload') } }); if (s !== last && !off) say(last = s); };
  // 켜진 lycao가 있는 포트, 없으면 비어 있는 첫 포트
  const find = async () => {
    let free = null;
    for (let p = port; p < port + tries && free !== port; p++) {
      if (!(await taken(p))) free ??= p;
      else if (await up(urlOf(p))) return { port: p, on: true };
    }
    return { port: free, on: false };
  };
  const kill = () => { child?.kill(); child = null; };
  const boot = async (p, dir) => {
    if (off) return false; code = dir; born = Date.now();
    mkdirSync(ROOT, { recursive: true });
    const fd = openSync(join(ROOT, 'ui.log'), 'a', 0o600);
    const c = child = spawn(process.execPath, [join(dir, 'ui/server.mjs'), '--port', String(p)], { env: { ...env, ...(buildOf(bundle) && { LYCAO_APP_SHELL: buildOf(bundle).shell }) }, stdio: ['ignore', fd, fd] });
    closeSync(fd);
    for (const e of ['error', 'exit']) c.on(e, () => { if (child !== c) return; child = null; if (!off && !swapping && dir !== bundle && Date.now() - born < SHAKY) noteBad(ROOT, dir, 'exit'); });
    for (let i = 0; i < 60 && child === c; i++) { if (await up(urlOf(p))) return child === c; await sleep(250); }
    if (child === c) kill();
    return false;
  };
  // 받은 코드로 켜지지 않으면 못 쓰는 것으로 적고 그 앞의 코드로 켠다. 앱에 든 코드가 마지막이다
  const start = async p => { for (;;) { const dir = pickCode(ROOT, bundle), ok = await boot(p, dir); if (ok || off || dir === bundle) return ok; noteBad(ROOT, dir, 'start'); } };
  // 새 코드로 바꾸기. 서버에 하던 일(푸시, 저장 등)을 마치고 끝나라고 하고 기다린다. 채팅과 터미널은 따로 도는 프로세스라 그대로다
  const swap = async p => {
    const c = child; swapping = true;
    try { c.kill('SIGUSR2'); for (const end = Date.now() + DRAIN; child === c && !off && Date.now() < end;) await sleep(100); if (child === c) { kill(); await sleep(500); } } finally { swapping = false; }
    const ok = await start(p); execFile('ps', ['-A', '-o', 'args='], { maxBuffer: 32 << 20 }, (e, out) => { if (!e) try { cleanCode(ROOT, out); } catch {} }); return ok;
  };
  // 붙은 서버가 다시 시작하는 중(node --watch)일 수 있어서 세 번 이어서 답이 없을 때만 새로 찾는다. 여기서 켠 서버가 끝났으면 바로 찾는다
  const check = async () => {
    if (at && !(at.mine && !child)) {
      if (at.mine && buildOf(bundle) && takeNext(ROOT, bundle, { pub }) && pickCode(ROOT, bundle) !== code) { if (!await swap(at.port)) at = null; miss = 0; return; }
      if (await up(urlOf(at.port))) { miss = 0; return; }
      if (++miss < 3) return;
    }
    kill(); miss = 0;
    const f = await find(), ok = f.on || (f.port && await start(f.port));
    at = ok ? { port: f.port, mine: !f.on } : null;
  };
  (async () => {
    while (!off) {
      await check();
      tell(at ? { state: 'ready', url: urlOf(at.port) } : { state: 'failed', text: tt('ui.startFailed', { log: join(ROOT, 'ui.log') }) });
      await sleep(every);
    }
  })();
  return { stop() { off = true; kill(); }, get pid() { return child?.pid ?? null; }, get code() { return code; } };
}
