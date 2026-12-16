// dugout이 직접 여는 터미널 (lib/ptyd.mjs 데몬에 묻는다). tmux·Orca 없이 대화형 AI를 띄우고, 화면을 읽고, 답장한다.
//   데몬이 없으면 처음 부를 때 띄운다. node-pty를 못 읽는 기기면 hasPty()가 false이고 이유를 알려 준다
import { connect } from 'node:net';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { ROOT } from './room.mjs';
import { CLIS } from './tmux.mjs';
import { resolveModel } from '../adapters/opencode.mjs';

const SOCK = () => join(ROOT, 'pty.sock');
const DAEMON = fileURLToPath(new URL('./ptyd.mjs', import.meta.url));

// node-pty를 읽을 수 있는지 (설치가 안 됐거나 이 기기용 파일이 없으면 이유)
let why;
export function ptyProblem() {
  if (why !== undefined) return why;
  try { createRequire(import.meta.url)('node-pty'); createRequire(import.meta.url)('@xterm/headless'); why = null; }
  catch (e) { why = `node-pty를 읽지 못했습니다 (${e.message.split('\n')[0]}). dugout 폴더에서 pnpm install을 다시 실행해 주세요.`; }
  return why;
}
export const hasPty = () => !ptyProblem();

// 한 번 묻고 답 하나를 받는다
function ask(m, timeout = 10_000) {
  return new Promise((resolve, reject) => {
    const s = connect(SOCK());
    s.setEncoding('utf8');
    let buf = '', done = false;
    const end = (f, v) => { if (done) return; done = true; clearTimeout(t); s.destroy(); f(v); };
    const t = setTimeout(() => end(reject, new Error('터미널 데몬이 답하지 않습니다.')), timeout);
    s.on('connect', () => s.write(JSON.stringify(m) + '\n'));
    s.on('data', d => {
      buf += d; const i = buf.indexOf('\n'); if (i < 0) return;
      const r = JSON.parse(buf.slice(0, i));
      r.ok ? end(resolve, r.result) : end(reject, new Error(r.error));
    });
    s.on('error', e => end(reject, e));
  });
}
const alive = () => ask({ op: 'ping' }, 1500).then(() => true, () => false);

let starting = null;
export async function ensureDaemon() {
  if (ptyProblem()) throw new Error(ptyProblem());
  if (await alive()) return;
  starting ??= (async () => {
    spawn(process.execPath, [DAEMON], { detached: true, stdio: 'ignore', env: process.env }).unref();
    for (let i = 0; i < 50; i++) { await new Promise(r => setTimeout(r, 100)); if (await alive()) return; }
    throw new Error('터미널 데몬을 띄우지 못했습니다.');
  })().finally(() => { starting = null; });
  return starting;
}
export async function request(m) { await ensureDaemon(); return ask(m); }

// 열린 터미널 목록. 데몬이 안 떠 있으면 띄우지 않고 빈 목록 (목록을 보려고 데몬을 켜지 않는다)
export async function ptyList() {
  if (ptyProblem()) return [];
  try { return await ask({ op: 'list' }, 3000); } catch { return []; }
}
export const ptyScreen = (id, lines = 80) => request({ op: 'screen', id, lines });
export const ptyWrite = (id, text) => request({ op: 'write', id, text });
export const ptyKey = (id, key) => request({ op: 'key', id, key });
export const ptyKill = id => request({ op: 'kill', id });

// 웹에서 대화형 세션 띄우기 → { id: 'pty:<id>', ... }
export async function startPtySession({ cli, cwd, text }) {
  const c = CLIS[cli];
  if (!c) throw new Error(`띄울 수 없는 CLI: ${cli}`);
  const first = text?.trim() && c.firstArg ? (c.firstArg === true ? [text.trim()] : [c.firstArg, text.trim()]) : [];
  const env = { ...process.env };
  if (c.model) env.OPENCODE_CONFIG_CONTENT = JSON.stringify({ model: await resolveModel(c.model) });
  const r = await request({ op: 'spawn', cli, cmd: c.cmd[0], args: [...c.cmd.slice(1), ...first], cwd, env });
  return { ...r, id: `pty:${r.id}` };
}

// 명령 이름으로 어느 AI인지 (dugout run -- claude …)
export function cliOf(cmd, args = []) {
  const b = String(cmd).split('/').pop();
  if (b === 'opencode' && args.includes('--standalone')) return 'glm';
  return Object.keys(CLIS).find(k => CLIS[k].cmd[0] === b && k !== 'glm') ?? null;
}

// 이 터미널을 그 세션에 붙인다 (dugout run, dugout attach). Ctrl+] 로 떼어 낸다 (세션은 계속 돈다)
export async function attachHere(id) {
  await ensureDaemon();
  const out = process.stdout, inp = process.stdin;
  return new Promise((resolve, reject) => {
    const s = connect(SOCK());
    let head = '', attached = false;
    const size = () => ({ cols: out.columns || 120, rows: out.rows || 40 });
    const cleanup = code => {
      if (inp.isTTY) inp.setRawMode(false);
      inp.pause(); out.off('resize', onResize);
      resolve(code);
    };
    const onResize = () => ask({ op: 'resize', id, ...size() }).catch(() => {});
    s.on('connect', () => s.write(JSON.stringify({ op: 'attach', id, ...size() }) + '\n'));
    s.on('data', d => {
      if (attached) return out.write(d);
      head += d.toString('utf8'); const i = head.indexOf('\n'); if (i < 0) return;
      const r = JSON.parse(head.slice(0, i));
      if (!r.ok) { s.destroy(); return reject(new Error(r.error)); }
      attached = true;
      if (head.length > i + 1) out.write(head.slice(i + 1));
      if (inp.isTTY) inp.setRawMode(true);
      inp.resume();
      inp.on('data', k => {
        if (k.length === 1 && k[0] === 0x1d) { s.end(); out.write(`\r\n[dugout] 떼어 냈습니다. 세션은 계속 돕니다. 다시 붙이기: dugout attach ${id}\r\n`); return; }
        s.write(k);
      });
      out.on('resize', onResize);
    });
    s.on('close', () => cleanup(0));
    s.on('error', e => attached ? cleanup(1) : reject(e));
  });
}
