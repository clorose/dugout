// 데스크톱 앱(desktop/)의 서버 지킴이. desktop/host.mjs가 앱이 켜져 있는 동안 돌린다. 웹 서버를 켜고 지킨다. 앱(Rust)은 창과 메뉴만 맡고 판단은 모두 여기서 한다.
//   이미 켜진 lycao 서버가 있으면 거기에 붙는다. 그 서버가 꺼지면 여기서 켠다. 다른 프로그램이 포트를 쥐고 있으면 다음 번호를 쓴다
//   앱과는 표준 출력으로 한 줄에 JSON 하나씩: { state: 'ready', url, labels } | { state: 'failed', text, labels }
//   앱이 꺼지면(강제 종료 포함) 표준 입력이 닫힌다. 그때 여기서 켠 서버만 끄고 끝난다. 일하던 AI는 따로 도는 프로세스라 계속한다
import { spawn } from 'node:child_process';
import { connect } from 'node:net';
import { openSync, closeSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './root.mjs';
import { SERVER, up } from './open-ui.mjs';
import { tt } from './i18n.mjs';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const taken = port => new Promise(r => { const c = connect(port, '127.0.0.1'); c.on('connect', () => { c.destroy(); r(true); }); c.on('error', () => r(false)); });
const urlOf = port => `http://localhost:${port}`;

// say(글): 앱에 알린다. 돌려주는 stop(): 여기서 켠 서버를 바로 끄고 지키기를 멈춘다
export function host({ port = 4747, tries = 10, every = 3000, env = process.env, say }) {
  let child = null, last = '', off = false, at = null, miss = 0;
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
  const start = async p => {
    if (off) return false;
    mkdirSync(ROOT, { recursive: true });
    const fd = openSync(join(ROOT, 'ui.log'), 'a', 0o600);
    const c = child = spawn(process.execPath, [SERVER, '--port', String(p)], { env, stdio: ['ignore', fd, fd] });
    closeSync(fd);
    for (const e of ['error', 'exit']) c.on(e, () => { if (child === c) child = null; });
    for (let i = 0; i < 60 && child === c; i++) { if (await up(urlOf(p))) return child === c; await sleep(250); }
    if (child === c) kill();
    return false;
  };
  // 붙은 서버가 다시 시작하는 중(node --watch)일 수 있어서 세 번 이어서 답이 없을 때만 새로 찾는다. 여기서 켠 서버가 끝났으면 바로 찾는다
  const check = async () => {
    if (at && !(at.mine && !child)) {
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
  return { stop() { off = true; kill(); }, get pid() { return child?.pid ?? null; } };
}
