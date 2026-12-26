// 켜 둔 AI의 공통 뼈대 (codex-live.mjs, agy-live.mjs): JSON-RPC를 한 줄에 하나씩 주고받는 프로세스, 차례의 시간 재기, 허락 요청.
// Claude는 줄 형식이 달라서 따로 있다 (claude-live.mjs). 셋 다 같은 것을 돌려준다: { turn, set, answer, close, kill, alive, sessionId, now }
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { tt } from './i18n.mjs';

const GRACE = 10_000; // 멈추라고 한 뒤 기다리는 시간

// 허락 요청과 시간 재기. 사용자의 답을 기다리는 동안은 재지 않는다
//   begin(timeoutMs) → Promise, end(오류, 값), interrupt() = 시간이 다 됐을 때 멈추라고 하기, kill() = 그래도 안 멈출 때
export function turnClock({ name, interrupt, kill, onAskGone }) {
  const asks = new Map(), talks = new Set(); let cur = null; // asks: id → 답하는 함수(허락 여부, { answers, text }), talks = 그중 허락이 아니라 선택지로 물은 것
  const late = () => { cur.late = true; interrupt(); cur.timer = setTimeout(() => { end(); kill(); }, GRACE); };
  const tick = () => {
    if (!cur || cur.late) return;
    if (asks.size) { if (cur.timer) { clearTimeout(cur.timer); cur.timer = null; cur.left = Math.max(1, cur.left - (Date.now() - cur.from)); } }
    else if (!cur.timer) { cur.from = Date.now(); cur.timer = setTimeout(late, cur.left); }
  };
  function end(e, v) {
    const c = cur; if (!c) return;
    cur = null; clearTimeout(c.timer);
    for (const id of [...asks.keys()]) drop(id);
    if (c.late) c.reject(Object.assign(new Error(tt('err.aiTimeout', { cmd: name, sec: c.sec })), { timeout: true }));
    else e ? c.reject(e) : c.resolve(v);
  }
  const drop = id => { talks.delete(id); if (asks.delete(id)) { onAskGone(id); tick(); } };
  return {
    asks, end, drop,
    get asking() { return [...asks.keys()].some(id => !talks.has(id)); },
    get busy() { return !!cur; },
    begin: timeoutMs => new Promise((resolve, reject) => { cur = { resolve, reject, left: timeoutMs, sec: timeoutMs / 1000 }; tick(); }),
    ask(id, reply, talk = false) { asks.set(id, reply); if (talk) talks.add(id); tick(); },
    //   answers = { 질문: 고른 것 }    text = 고르는 대신 쓴 말
    answer(id, yes, o = {}) { const reply = asks.get(id); if (!reply) return false; asks.delete(id); talks.delete(id); reply(yes, o); tick(); return true; },
    // 권한이 바뀌어 물을 필요가 없어졌다: 기다리던 것도 새 권한대로. 선택지로 물은 것은 그대로 기다린다
    settle(yes) { for (const [id, reply] of [...asks]) { if (talks.has(id)) continue; asks.delete(id); reply(yes); onAskGone(id); } tick(); },
  };
}

// 한 줄에 JSON-RPC 하나. onCall(method, params, reply, fail) = 저쪽이 묻는 것, onNote(method, params) = 알림, onGone(남은 오류 출력) = 꺼졌다
export function rpcProcess({ bin, args, cwd, sandbox, env, version = null, onCall, onNote, onGone }) {
  const [cmd, ...pre] = sandbox ?? [bin], head = version ? { jsonrpc: version } : {};
  const child = spawn(cmd, [...pre, ...(sandbox ? [bin] : []), ...args], { cwd, env: { ...process.env, ...(cwd && { PWD: cwd }), ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
  const p = { alive: true }, waiting = new Map(); let seq = 0, err = '', closed; const ended = new Promise(r => { closed = r; });
  const send = o => { if (p.alive) child.stdin.write(`${JSON.stringify({ ...head, ...o })}\n`); };
  createInterface({ input: child.stdout }).on('line', line => {
    let e; try { e = JSON.parse(line); } catch { return; }
    if (e.method && e.id != null) return onCall(e.method, e.params ?? {}, result => send({ id: e.id, result }), message => send({ id: e.id, error: { code: -32601, message } }), e.id);
    if (e.method) return onNote(e.method, e.params ?? {});
    const w = waiting.get(e.id); if (!w) return;
    waiting.delete(e.id); e.error ? w.reject(new Error(e.error.message ?? JSON.stringify(e.error))) : w.resolve(e.result ?? {});
  });
  child.stderr.on('data', d => { err = (err + d).slice(-2000); });
  child.stdin.on('error', () => {}); // 꺼지는 중에 쓴 것. 꺼진 것은 close에서 안다
  const gone = e => {
    if (!p.alive) return; p.alive = false;
    for (const w of waiting.values()) w.reject(new Error(tt('err.liveGone'))); waiting.clear();
    onGone(e ?? new Error(tt('err.aiParse', { code: child.exitCode, out: err }).slice(0, 800))); closed();
  };
  child.on('error', gone); child.on('close', () => gone());
  p.note = (method, params) => send({ method, ...(params && { params }) });
  p.call = (method, params) => new Promise((resolve, reject) => { if (!p.alive) return reject(new Error(tt('err.liveGone'))); const id = ++seq; waiting.set(id, { resolve, reject }); send({ id, method, params }); });
  p.kill = () => { if (p.alive) child.kill('SIGTERM'); };
  p.close = () => {
    if (!p.alive) return ended;
    child.stdin.end();
    const t = setTimeout(p.kill, 3000), hard = setTimeout(() => child.kill('SIGKILL'), 6000);
    return ended.finally(() => { clearTimeout(t); clearTimeout(hard); });
  };
  return p;
}
