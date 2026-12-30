// Discord 테스트들이 같이 쓰는 준비 코드: 가짜 Discord(HTTP + 게이트웨이), 가짜 AI CLI, 가짜 Orca, 봇 띄우기.
// 테스트 파일이 아니다(*.test.mjs가 아니라 node --test가 잡지 않는다). test/discord.test.mjs에 있던 것을 그대로 옮기고 기능만 더했다.
import assert from 'node:assert/strict';
import http from 'node:http';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { copyFileSync, mkdirSync, writeFileSync, renameSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ko, koRe, koPart, promptPart } from './_ko.mjs';

export const BOT = fileURLToPath(new URL('../discord/bot.mjs', import.meta.url));
export const TOKEN = 'TOK' + 'EN'; // 지어낸 봇 토큰
export const until = async (f, what, ms = 15000) => { for (const end = Date.now() + ms; Date.now() < end;) { const v = f(); if (v) return v; await new Promise(r => setTimeout(r, 50)); } assert.fail(`기다리다 끝남: ${what}`); };
export const readJson = f => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; } };

// 실제 데이터 폴더·실제 CLI에 닿지 않는 환경: 물려받은 lycao 설정은 지우고, PATH는 가짜 폴더와 /usr/bin:/bin만 남긴다.
// 데이터 폴더는 LYCAO_ROOT가 먼저라서(lib/room.mjs) 둘 다 임시 폴더로 준다
export function botEnv({ root, home, bin, d, ...more }) {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (/^(LYCAO|DUGOUT|AI_DEBATE)_/.test(k) || k === 'DISCORD_API') delete env[k];
  return { ...env, HOME: home, PATH: `${bin}:/usr/bin:/bin`, LYCAO_ROOT: root, DUGOUT_ROOT: root, ...(d && { DISCORD_API: d.url }), DUGOUT_ORCA: '/nonexistent', DUGOUT_TMUX: '/nonexistent', LYCAO_LIVE_IDLE: '0', ...more }; // 1:1 작업의 AI를 답한 뒤에 바로 끈다 (남는 프로세스가 없게)
}

// ---------- 가짜 Discord ----------
export function fakeDiscord() {
  const d = {
    answers: [], sent: [], threads: [], hooks: [], identify: [], resumes: 0, reactions: [], fail: 0, dropHook: false, socks: new Set(),
    requests: [], patched: [], files: {}, refuse: null, // 받은 요청 전부, 웹훅 고치기, 첨부 파일, 거절할 메시지 고르기
    app: { id: '99', owner: { id: '1' } }, appStatus: 200,
    channels: { 10: 'wizord', 11: 'general', 12: '토론', 13: 'my-app' },
    interval: 300, ack: true, autoReady: true, beats: [], resumed: [], connections: 0, // 게이트웨이를 손으로 몰 때
  };
  let seq = 0, n = 1000;
  const server = http.createServer(async (req, res) => {
    let raw = ''; for await (const c of req) raw += c;
    const body = raw ? JSON.parse(raw) : null, p = req.url.split('?')[0];
    d.requests.push({ method: req.method, path: p, auth: req.headers.authorization });
    const ok = (o, code = 200) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    let m;
    if ((m = p.match(/^\/files\/(.+)$/))) { const f = d.files[decodeURIComponent(m[1])]; res.writeHead(f == null ? 404 : 200, { 'content-type': 'text/plain; charset=utf-8' }); return res.end(f ?? ''); }
    if (p === '/applications/@me') return d.appStatus === 200 ? ok(d.app) : ok({ message: '401: Unauthorized' }, d.appStatus);
    if (p === '/gateway/bot') return ok({ url: d.ws });
    if ((m = p.match(/^\/channels\/(\d+)\/webhooks$/))) {
      if (req.method === 'GET') return ok(d.hooks.filter(h => h.channel === m[1]));
      const h = { id: String(++n), token: 't' + n, name: body.name, avatar: body.avatar, application_id: '99', channel: m[1] };
      d.hooks.push(h); return ok(h);
    }
    if ((m = p.match(/^\/webhooks\/(\d+)$/)) && req.method === 'PATCH') { d.patched.push({ id: m[1], ...body }); return ok(d.hooks.find(h => h.id === m[1]) ?? {}); }
    if ((m = p.match(/^\/webhooks\/(\d+)\/\w+$/))) {
      if (d.fail-- > 0) return ok({ retry_after: 0.05 }, 429);
      if (d.dropHook) { d.dropHook = false; d.hooks = []; }
      if (!d.hooks.some(h => h.id === m[1])) return ok({ code: 10015, message: 'Unknown Webhook' }, 404);
      assert.equal(req.headers.authorization, undefined);
      const to = new URL(req.url, 'http://x').searchParams.get('thread_id'), no = d.refuse?.({ to, as: body.username, ...body });
      if (no) return ok({ code: no.code, message: no.message ?? '거절' }, no.status);
      d.sent.push({ to, as: body.username, ...body }); return ok({});
    }
    if ((m = p.match(/^\/channels\/(\d+)\/messages\/(\d+)\/threads$/))) { d.threads.push({ id: m[2], parent: m[1], name: body.name }); return ok({ id: m[2] }); }
    if ((m = p.match(/^\/channels\/(\d+)\/messages$/))) {
      const no = d.refuse?.({ to: m[1], as: null, ...body });
      if (no) return ok({ code: no.code, message: no.message ?? '거절' }, no.status);
      const id = String(++n); d.sent.push({ id, to: m[1], as: null, ...body }); return ok({ id });
    }
    if (p === '/applications/99/commands') { d.slash = body; return ok(body); }
    if ((m = p.match(/^\/interactions\/(\d+)\/\w+\/callback$/))) {
      assert.equal(req.headers.authorization, undefined);
      const id = String(++n); d.answers.push({ id, for: m[1], ...body }); return ok({ resource: { message: { id } } });
    }
    if (p === '/users/@me/channels') return ok({ id: '900' });
    if (p.includes('/reactions/')) { d.reactions.push(p.split('/')[4]); res.writeHead(204); return res.end(); }
    if (p.endsWith('/typing')) { res.writeHead(204); return res.end(); }
    if ((m = p.match(/^\/channels\/(\d+)$/))) return ok({ id: m[1], type: 0, name: d.channels[m[1]] });
    ok({ message: 'no route ' + p }, 404);
  });
  const frame = o => { const b = Buffer.from(JSON.stringify(o)); return Buffer.concat([b.length < 126 ? Buffer.from([0x81, b.length]) : Buffer.from([0x81, 126, b.length >> 8, b.length & 255]), b]); };
  server.on('upgrade', (req, s) => {
    d.connections++;
    s.write(`HTTP/1.1 101 x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')}\r\n\r\n`);
    d.socks.add(s); s.on('close', () => d.socks.delete(s)); s.on('error', () => {});
    s.write(frame({ op: 10, d: { heartbeat_interval: d.interval } }));
    let buf = Buffer.alloc(0);
    s.on('data', c => {
      buf = Buffer.concat([buf, c]);
      while (buf.length >= 6) {
        let len = buf[1] & 127, o = 2; if (len === 126) { len = buf.readUInt16BE(2); o = 4; }
        if (buf.length < o + 4 + len) return;
        const mask = buf.subarray(o, o + 4), data = Buffer.from(buf.subarray(o + 4, o + 4 + len)).map((x, i) => x ^ mask[i % 4]), op = buf[0] & 15;
        buf = buf.subarray(o + 4 + len);
        if (op !== 1) { s.end(); return; }
        const msg = JSON.parse(data);
        if (msg.op === 1) { d.beats.push(msg.d); if (d.ack) s.write(frame({ op: 11 })); }
        if (msg.op === 2) { d.identify.push(msg.d); if (d.autoReady) { s.write(frame({ op: 0, t: 'READY', s: ++seq, d: { session_id: 'S', resume_gateway_url: d.ws, user: { username: 'bot' }, guilds: [{}] } })); d.ready = true; } }
        if (msg.op === 6) { d.resumes++; d.resumed.push(msg.d); s.write(frame({ op: 0, t: 'RESUMED', s: ++seq, d: {} })); d.ready = true; }
      }
    });
  });
  d.user = (channel, content, extra = {}) => { const id = String(++n); for (const s of d.socks) s.write(frame({ op: 0, t: 'MESSAGE_CREATE', s: ++seq, d: { id, channel_id: channel, guild_id: '5', type: 0, author: { id: '1' }, content, attachments: [], ...extra } })); return id; };
  d.emit = (t, data) => { for (const s of d.socks) s.write(frame({ op: 0, t, s: ++seq, d: data })); };
  d.slashed = (channel, name, options = {}, user = '1') => { const id = String(++n); d.emit('INTERACTION_CREATE', { id, token: 'tok', type: 2, channel_id: channel, guild_id: '5', member: { user: { id: user } }, data: { name, options: Object.entries(options).map(([name, value]) => ({ name, type: 3, value })) } }); return id; };
  d.press = (channel, custom_id, message, user = '1') => { const id = String(++n); d.emit('INTERACTION_CREATE', { id, token: 'tok', type: 3, channel_id: channel, guild_id: '5', member: { user: { id: user } }, message: { id: message }, data: { custom_id } }); return id; };
  d.drop = () => { d.ready = false; for (const s of d.socks) s.destroy(); };
  d.op = o => { for (const s of d.socks) s.write(frame(o)); }; // 게이트웨이 명령을 그대로 보낸다 (op 1, 7, 9 …)
  d.seq = () => seq;
  d.closeWith = code => { for (const s of d.socks) { s.write(Buffer.from([0x88, 2, code >> 8, code & 255])); s.end(); } }; // 닫는 코드를 붙여 끊는다
  d.listen = () => new Promise(r => server.listen(0, '127.0.0.1', () => { const { port } = server.address(); d.url = `http://127.0.0.1:${port}`; d.ws = `ws://127.0.0.1:${port}`; r(); }));
  d.close = () => { d.drop(); server.closeAllConnections(); server.close(); };
  return d;
}

// ---------- 가짜 AI CLI ----------
// 첫 차례의 claude는 제안, 그다음부터는 모두 찬성. "느리게"가 들어 있으면 오래 생각한다.
// CALLS가 있으면 불릴 때마다 한 줄 적는다 (AI를 부르지 않았는지 볼 때)
export const FAKE_CLI = `#!${process.execPath}
const { readFileSync, writeFileSync, appendFileSync } = require('fs');
const name = process.argv[1].split('/').pop();
function answer(p) {
const first = p.includes(${JSON.stringify(koPart('dbt.noProposal'))});
let secret; try { readFileSync(process.env.SECRET, 'utf8'); secret = '읽음'; } catch { secret = '막힘'; }
const note = '\\n비밀 파일 ' + secret + (p.includes(${JSON.stringify(promptPart('debate', 'isolated'))}) ? ' · 격리 안내 받음' : '') + (p.includes('diff\\n') && p.includes('claude-made.txt') ? ' · diff 받음' : '');
// 작업 모드면 파일을 하나 만든다. 리뷰할 때 diff를 받았으면 알린다
const work = p.includes(${JSON.stringify(promptPart('solo'))});
if (work) writeFileSync(name + '-made.txt', 'x');
// 의장 요청: 모두 말했으면 끝내고 결론을 쓴다 (못 끝내는 때는 토론 쪽에서 무시한다)
const chair = p.includes('${ko('dbt.chairAsk').split('{')[0]}') || p.includes('${ko('dbt.chairLast')}');
const brief = p.includes(${JSON.stringify(promptPart('briefing'))}), plan = p.includes(${JSON.stringify(promptPart('debate-roles'))});
if (process.env.CALLS) try { appendFileSync(process.env.CALLS, JSON.stringify({ name, brief, plan, chair, work }) + '\\n'); } catch {}
const reply = plan ? JSON.stringify({ roles: [{ name: '방어', duty: '계획을 지킨다' }, { name: '공격', duty: p.includes('비용도') ? '환불과 비용을 본다' : '환불을 본다' }] }) : brief ? JSON.stringify({ items: [{ n: 1, line: '정리된 한 줄', ask: true, draft: '초안이야' }], todos: [{ n: 1, line: '할 일 한 줄' }] }) : chair ? '\\\`\\\`\\\`json\\n' + JSON.stringify({ end: true, conclusion: '결론 문안', worker: null }) + '\\n\\\`\\\`\\\`' : work ? name + ' 작업함' + note : (first ? name + ' 의견 @everyone' : name + ' 동의') + note + '\\n\\\`\\\`\\\`json\\n' + JSON.stringify(first ? { proposal: '결론 문안', vote: null } : { proposal: null, vote: '찬성' }) + '\\n\\\`\\\`\\\`';
return reply;
}
const slow = p => p.includes('느리게') ? 8000 : 100;
// 1:1 작업은 켜 둔 채 말을 받는다
if (!require('./_live-cli.cjs')(process.argv.slice(2), async ({ prompt }) => { const r = answer(prompt); await new Promise(ok => setTimeout(ok, slow(prompt))); return r; })) { const p = readFileSync(0, 'utf8'), reply = answer(p); setTimeout(() => {
  if (name === 'claude') console.log(JSON.stringify({ result: reply, session_id: 's', usage: {} }));
  else {
    const i = process.argv.indexOf('-o'); if (i > 0) writeFileSync(process.argv[i + 1], reply);
    console.log(JSON.stringify({ type: 'thread.started', thread_id: 't' }));
    console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: reply } }));
    console.log(JSON.stringify({ type: 'turn.completed', usage: {} }));
  }
}, slow(p)); }
`;
// 이 테스트들이 부르면 안 되는 CLI: 불리면 표시를 남기고 실패한다
const FORBIDDEN_CLI = `#!${process.execPath}
try { require('fs').appendFileSync(process.env.FORBIDDEN, process.argv[1].split('/').pop() + ' ' + process.argv.slice(2).join(' ') + '\\n'); } catch {}
process.exit(1);
`;
// 가짜 CLI 폴더를 채운다: claude·codex는 답하는 가짜, agy·opencode는 불리면 안 되는 가짜
export function fakeClis(bin) {
  mkdirSync(bin, { recursive: true });
  for (const n of ['claude', 'codex']) writeFileSync(join(bin, n), FAKE_CLI, { mode: 0o755 });
  copyFileSync(new URL('_live-cli.cjs', import.meta.url), join(bin, '_live-cli.cjs'));
  for (const n of ['agy', 'opencode']) writeFileSync(join(bin, n), FORBIDDEN_CLI, { mode: 0o755 });
}

// ---------- 가짜 Orca ----------
// 파일에 적은 상태를 그대로 준다. 불린 기록은 답을 다 준 뒤에 남긴다 (먼저 남기면 테스트가 그사이 상태를 바꾼다)
export function fakeOrca(tmp) {
  const file = join(tmp, 'orca'), AGENTS = join(tmp, 'agents.json'), CALLS = join(tmp, 'orca-calls.jsonl');
  writeFileSync(file, `#!${process.execPath}
const fs = require('fs'), a = process.argv.slice(2);
const out = a[0] === 'agent' && a[1] === 'list' ? fs.readFileSync(${JSON.stringify(AGENTS)}, 'utf8') : JSON.stringify({ ok: true, result: a[1] === 'read' ? { entries: [] } : {} });
process.stdout.write(out, () => fs.appendFileSync(${JSON.stringify(CALLS)}, JSON.stringify(a) + '\\n'));
`, { mode: 0o755 });
  const set = (...l) => {
    writeFileSync(AGENTS + '.tmp', JSON.stringify({ ok: true, result: { agents: l.map(([id, state, more = {}]) => ({ orcaSessionId: id, kind: 'chat', agent: 'claude', state, repo: 'app', title: id, hostId: 'local', lastAssistantMessage: `${id} 답`, ...more })) } }));
    renameSync(AGENTS + '.tmp', AGENTS);
  };
  const calls = () => existsSync(CALLS) ? readFileSync(CALLS, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) : [];
  const polled = async (more = 1) => { const at = calls().filter(c => c[1] === 'list').length; await until(() => calls().filter(c => c[1] === 'list').length >= at + more, 'Orca 상태 확인', 20000); };
  return { file, set, calls, polled };
}

// ---------- 봇 ----------
// 봇을 띄운다. 끝난 뒤에는 stop()으로 이 pid만 끈다
export function startBot(env, { args = [], node = [], file = BOT } = {}) {
  const proc = spawn(process.execPath, [...node, file, ...args], { env });
  const bot = { proc, out: '', code: undefined };
  proc.stdout.on('data', c => bot.out += c); proc.stderr.on('data', c => bot.out += c);
  bot.exited = new Promise(r => proc.once('exit', code => { bot.code = code; r(code); }));
  bot.stop = () => { if (proc.exitCode == null && !proc.signalCode) proc.kill(); return bot.exited; };
  return bot;
}
