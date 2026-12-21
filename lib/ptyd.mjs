#!/usr/bin/env node
// duggle 터미널 데몬: duggle이 직접 연 터미널(node-pty)을 들고 있는 프로세스. tmux·Orca 없이 대화형 AI를 띄우고, 화면을 읽고, 답장한다.
//   웹 서버(4747)와 따로 돈다. 서버가 다시 켜져도(node --watch, 머지) 터미널 안의 AI는 그대로 남는다
//   통로: <ROOT>/pty.sock (유닉스 소켓, 0600). 한 줄에 JSON 하나로 묻고 답한다 (lib/pty.mjs)
//   attach: 그 연결은 그 뒤로 날것의 터미널 바이트를 주고받는다 (duggle run, duggle attach)
//   열린 터미널이 하나도 없이 10분이 지나면 스스로 끝난다
import { createServer, connect } from 'node:net';
import { mkdirSync, rmSync, chmodSync, writeFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { ROOT } from './room.mjs';
import { tt } from './i18n.mjs';

const require = createRequire(import.meta.url);
const pty = require('node-pty');
const { Terminal } = require('@xterm/headless');

export const SOCK = join(ROOT, 'pty.sock');
const SCROLLBACK = 2000;
const IDLE_EXIT = 10 * 60_000;
const sessions = new Map(); // id → { id, cli, cmd, args, cwd, pid, startedAt, changedAt, term, p, viewers:Set<socket>, title }

// 화면 → 글 (줄바꿈으로 끊긴 줄은 잇는다). lines = 마지막 몇 줄
function screenOf(term, lines = 80) {
  const b = term.buffer.active, out = [];
  for (let i = 0; i < b.length; i++) {
    const l = b.getLine(i); if (!l) continue;
    const t = l.translateToString(true);
    if (l.isWrapped && out.length) out[out.length - 1] += t; else out.push(t);
  }
  while (out.length && !out[out.length - 1].trim()) out.pop();
  return out.slice(-lines).join('\n');
}
const view = s => ({ id: s.id, cli: s.cli, cmd: s.cmd, args: s.args, cwd: s.cwd, pid: s.pid, startedAt: s.startedAt, changedAt: s.changedAt, title: s.title, cols: s.term.cols, rows: s.term.rows });

// 키 이름 → 보낼 바이트 (화살표는 프로그램이 켠 커서 모드를 따른다)
function keyBytes(term, key) {
  const app = term.modes.applicationCursorKeysMode;
  const K = { Enter: '\r', Escape: '\x1b', Tab: '\t', Up: app ? '\x1bOA' : '\x1b[A', Down: app ? '\x1bOB' : '\x1b[B' };
  if (!(key in K)) throw new Error(tt('err.keyNotAllowed', { key }));
  return K[key];
}

function spawnSession({ cli, cmd, args = [], cwd, env, cols = 200, rows = 50 }) {
  if (!cmd) throw new Error(tt('err.noCommand'));
  // 사용자의 로그인 셸로 띄운다 (PATH·별칭이 사용자가 터미널에서 쓰는 것과 같게). exec라서 셸은 남지 않는다 → 터미널의 pid = AI의 pid
  let shell = env?.SHELL || process.env.SHELL || '/bin/sh';
  if (!/(^|\/)(zsh|bash|sh|dash|ksh)$/.test(shell)) shell = '/bin/sh'; // fish 등은 "$@"를 못 쓴다
  const id = randomBytes(4).toString('hex');
  const term = new Terminal({ cols, rows, scrollback: SCROLLBACK, allowProposedApi: true });
  const p = pty.spawn(shell, ['-l', '-c', 'exec "$@"', 'duggle', cmd, ...args], { name: 'xterm-256color', cols, rows, cwd, env: { ...(env ?? process.env), DUGOUT_PTY: id } });
  const s = { id, cli: cli ?? null, cmd, args, cwd, pid: p.pid, startedAt: Date.now(), changedAt: Date.now(), term, p, viewers: new Set(), title: null };
  p.onData(d => { term.write(d); s.changedAt = Date.now(); for (const v of s.viewers) v.write(d); });
  term.onTitleChange?.(t => { s.title = t || null; });
  p.onExit(({ exitCode }) => {
    sessions.delete(id);
    for (const v of s.viewers) v.end(tt('pty.ended', { code: exitCode }));
    term.dispose(); idleCheck();
  });
  sessions.set(id, s);
  return view(s);
}
const get = id => { const s = sessions.get(id); if (!s) throw new Error(tt('err.ptyGone')); return s; };

const OPS = {
  ping: () => ({ ok: true, pid: process.pid }),
  list: () => [...sessions.values()].map(view),
  spawn: m => spawnSession(m),
  screen: m => { const s = get(m.id); return { ...view(s), screen: screenOf(s.term, m.lines) }; },
  // 사용자가 친 것처럼: 붙여 넣기(프로그램이 붙여 넣기 모드를 켰으면 그 표시로 감싼다) → 잠깐 뒤 Enter
  write: async m => {
    const s = get(m.id), text = String(m.text ?? '');
    if (!text.trim()) throw new Error(tt('err.nothingToSay'));
    s.p.write(s.term.modes.bracketedPasteMode ? `\x1b[200~${text}\x1b[201~` : text);
    if (m.enter !== false) { await new Promise(r => setTimeout(r, 200)); if (!sessions.has(s.id)) throw new Error(tt('err.ptyEndedWhileSending')); s.p.write('\r'); }
    return { ok: true };
  },
  key: m => { const s = get(m.id); s.p.write(keyBytes(s.term, m.key)); return { ok: true }; },
  resize: m => { const s = get(m.id); const c = Math.max(20, Math.min(500, m.cols | 0)), r = Math.max(5, Math.min(300, m.rows | 0)); s.p.resize(c, r); s.term.resize(c, r); return { ok: true }; },
  // 끝내기: 터미널을 닫은 것처럼(SIGHUP) → 3초 안에 안 끝나면 SIGTERM → 다시 3초 뒤 SIGKILL
  kill: m => {
    const s = get(m.id), sig = x => { if (sessions.has(s.id)) try { process.kill(s.pid, x); } catch {} };
    sig('SIGHUP'); setTimeout(() => sig('SIGTERM'), 3000); setTimeout(() => sig('SIGKILL'), 6000);
    return { ok: true };
  },
};

let idleTimer = null;
function idleCheck() {
  clearTimeout(idleTimer);
  if (!sessions.size) idleTimer = setTimeout(() => { if (!sessions.size) shutdown(); }, IDLE_EXIT);
}
function shutdown() { try { rmSync(SOCK); } catch {} process.exit(0); }

// attach: 지금 화면을 먼저 보여 주고, 그 뒤로는 바이트를 그대로 잇는다. 크기를 한 번 흔들어 AI가 화면을 다시 그리게 한다
function attach(sock, m, rest) {
  const s = get(m.id);
  sock.write(JSON.stringify({ ok: true, result: view(s) }) + '\n');
  sock.write('\x1b[2J\x1b[H' + screenOf(s.term, s.term.rows).replace(/\n/g, '\r\n'));
  s.viewers.add(sock);
  if (m.cols && m.rows) { OPS.resize({ id: s.id, cols: m.cols, rows: m.rows - 1 }); setTimeout(() => sessions.has(s.id) && OPS.resize({ id: s.id, cols: m.cols, rows: m.rows }), 50); }
  const onData = d => { if (sessions.has(s.id)) s.p.write(d.toString('utf8')); };
  if (rest?.length) onData(rest);
  sock.on('data', onData);
  sock.on('close', () => s.viewers.delete(sock));
}

function serve(sock) {
  let buf = Buffer.alloc(0);
  const onData = async chunk => {
    buf = Buffer.concat([buf, chunk]);
    let i;
    while ((i = buf.indexOf(10)) >= 0) {
      const line = buf.subarray(0, i).toString('utf8'); buf = buf.subarray(i + 1);
      let m; try { m = JSON.parse(line); } catch { sock.end(JSON.stringify({ ok: false, error: tt('err.badReq') }) + '\n'); return; }
      if (m.op === 'attach') {
        sock.off('data', onData);
        try { attach(sock, m, buf); } catch (e) { sock.end(JSON.stringify({ ok: false, error: e.message }) + '\n'); }
        return;
      }
      try { const result = await (OPS[m.op] ?? (() => { throw new Error(tt('err.unknownOp', { op: m.op })); }))(m); sock.write(JSON.stringify({ ok: true, result }) + '\n'); }
      catch (e) { sock.write(JSON.stringify({ ok: false, error: e.message }) + '\n'); }
    }
  };
  sock.on('data', onData);
  sock.on('error', () => {});
}

if (process.argv[1] && import.meta.filename === realpathSync(process.argv[1])) {
  mkdirSync(ROOT, { recursive: true, mode: 0o700 });
  // 이미 다른 데몬이 듣고 있으면 그대로 둔다 (둘이 동시에 띄워졌을 때). 죽은 데몬이 남긴 소켓만 지운다
  const taken = await new Promise(r => { const c = connect(SOCK); c.on('connect', () => { c.destroy(); r(true); }); c.on('error', () => r(false)); });
  if (taken) process.exit(0);
  try { rmSync(SOCK); } catch {}
  const server = createServer(serve);
  const old = process.umask(0o077);
  server.listen(SOCK, () => {
    process.umask(old);
    try { chmodSync(SOCK, 0o600); } catch {}
    try { writeFileSync(join(ROOT, 'pty.pid'), String(process.pid)); } catch {}
    idleCheck();
  });
  server.on('error', e => { console.error(e.message); process.exit(1); });
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
  process.on('SIGHUP', () => {}); // 띄운 터미널이 닫혀도 계속 돈다
}
