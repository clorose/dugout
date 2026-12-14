// Discord 연동 테스트: 가짜 Discord 서버와 가짜 claude·codex로 봇을 실제로 띄운다.   node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readdirSync, readFileSync, rmSync, existsSync, cpSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { split, render } from '../discord/format.mjs';

const BOT = fileURLToPath(new URL('../discord/bot.mjs', import.meta.url));
const until = async (f, what, ms = 15000) => { for (const end = Date.now() + ms; Date.now() < end;) { const v = f(); if (v) return v; await new Promise(r => setTimeout(r, 50)); } assert.fail(`기다리다 끝남: ${what}`); };

test('긴 글 나누기', () => {
  const code = '앞\n```js\n' + 'const a = 1;\n'.repeat(500) + '```\n뒤';
  for (const src of [code, '가'.repeat(5000), '😀'.repeat(3000), '```\n' + 'x'.repeat(5000) + '\n```', '짧다']) {
    const parts = split(src);
    for (const p of parts) {
      assert.ok(p.length <= 2000 && p.trim(), `길이 ${p.length}`);
      assert.equal((p.match(/^```/gm) ?? []).length % 2, 0, '코드 블록이 닫혀 있다');
      assert.ok(p.isWellFormed());
      assert.ok(!/^```\w*\n```$/.test(p), '빈 코드 블록');
    }
    const bare = s => s.replace(/```\w*/g, '').replace(/\n/g, '');
    assert.equal(bare(parts.join('')), bare(src));
  }
  for (let n = 1980; n < 2005; n++) for (const p of split('```\n' + 'x'.repeat(n) + '\n```')) assert.ok(p.length <= 2000 && !/^```\n```$/.test(p));
  assert.ok(render({ kind: 'end', status: 'consensus', text: '합의', proposal: { text: '가\n'.repeat(3000) } }, '1').every(p => p.content.length <= 2000));
});

test('의장 메시지: 경고는 눈에 띄게, 지목은 작게, 그냥 계속이면 안 올린다', () => {
  const as = { cli: 'chair', label: '의장' };
  assert.deepEqual(render({ kind: 'chair', warn: '주제로 돌아가세요.', next: 'codex', text: '⚠️ 주제로 돌아가세요. 다음은 Codex 님.' }), [{ content: '⚠️ **논점 경고** 주제로 돌아가세요.\n-# 다음은 Codex 님', as }]);
  assert.deepEqual(render({ kind: 'chair', warn: null, next: 'codex', text: '다음은 Codex 님.' }), [{ content: '-# 다음은 Codex 님.', as }]);
  assert.deepEqual(render({ kind: 'chair', warn: null, next: null, text: '계속합니다.' }), []);
});

// ---------- 가짜 Discord ----------
function fakeDiscord() {
  const d = { answers: [], sent: [], threads: [], hooks: [], identify: [], resumes: 0, reactions: [], fail: 0, dropHook: false, socks: new Set() };
  let seq = 0, n = 1000;
  const channels = { 10: 'wizord', 11: 'general', 12: '토론', 13: 'my-app' };
  const server = http.createServer(async (req, res) => {
    let raw = ''; for await (const c of req) raw += c;
    const body = raw ? JSON.parse(raw) : null, p = req.url.split('?')[0];
    const ok = (o, code = 200) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    let m;
    if (p === '/applications/@me') return ok({ id: '99', owner: { id: '1' } });
    if (p === '/gateway/bot') return ok({ url: d.ws });
    if ((m = p.match(/^\/channels\/(\d+)\/webhooks$/))) {
      if (req.method === 'GET') return ok(d.hooks.filter(h => h.channel === m[1]));
      const h = { id: String(++n), token: 't' + n, name: body.name, avatar: body.avatar, application_id: '99', channel: m[1] };
      d.hooks.push(h); return ok(h);
    }
    if ((m = p.match(/^\/webhooks\/(\d+)\/\w+$/))) {
      if (d.fail-- > 0) return ok({ retry_after: 0.05 }, 429);
      if (d.dropHook) { d.dropHook = false; d.hooks = []; }
      if (!d.hooks.some(h => h.id === m[1])) return ok({ code: 10015, message: 'Unknown Webhook' }, 404);
      assert.equal(req.headers.authorization, undefined);
      d.sent.push({ to: new URL(req.url, 'http://x').searchParams.get('thread_id'), as: body.username, ...body }); return ok({});
    }
    if ((m = p.match(/^\/channels\/(\d+)\/messages\/(\d+)\/threads$/))) { d.threads.push({ id: m[2], parent: m[1], name: body.name }); return ok({ id: m[2] }); }
    if ((m = p.match(/^\/channels\/(\d+)\/messages$/))) { const id = String(++n); d.sent.push({ id, to: m[1], as: null, ...body }); return ok({ id }); }
    if (p === '/applications/99/commands') { d.slash = body; return ok(body); }
    if ((m = p.match(/^\/interactions\/(\d+)\/\w+\/callback$/))) {
      assert.equal(req.headers.authorization, undefined);
      const id = String(++n); d.answers.push({ id, for: m[1], ...body }); return ok({ resource: { message: { id } } });
    }
    if (p === '/users/@me/channels') return ok({ id: '900' });
    if (p.includes('/reactions/')) { d.reactions.push(p.split('/')[4]); res.writeHead(204); return res.end(); }
    if (p.endsWith('/typing')) { res.writeHead(204); return res.end(); }
    if ((m = p.match(/^\/channels\/(\d+)$/))) return ok({ id: m[1], type: 0, name: channels[m[1]] });
    ok({ message: 'no route ' + p }, 404);
  });
  const frame = o => { const b = Buffer.from(JSON.stringify(o)); return Buffer.concat([b.length < 126 ? Buffer.from([0x81, b.length]) : Buffer.from([0x81, 126, b.length >> 8, b.length & 255]), b]); };
  server.on('upgrade', (req, s) => {
    s.write(`HTTP/1.1 101 x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')}\r\n\r\n`);
    d.socks.add(s); s.on('close', () => d.socks.delete(s)); s.on('error', () => {});
    s.write(frame({ op: 10, d: { heartbeat_interval: 300 } }));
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
        if (msg.op === 1) s.write(frame({ op: 11 }));
        if (msg.op === 2) { d.identify.push(msg.d); s.write(frame({ op: 0, t: 'READY', s: ++seq, d: { session_id: 'S', resume_gateway_url: d.ws, user: { username: 'bot' }, guilds: [{}] } })); d.ready = true; }
        if (msg.op === 6) { d.resumes++; s.write(frame({ op: 0, t: 'RESUMED', s: ++seq, d: {} })); d.ready = true; }
      }
    });
  });
  d.user = (channel, content, extra = {}) => { const id = String(++n); for (const s of d.socks) s.write(frame({ op: 0, t: 'MESSAGE_CREATE', s: ++seq, d: { id, channel_id: channel, guild_id: '5', type: 0, author: { id: '1' }, content, attachments: [], ...extra } })); return id; };
  d.emit = (t, data) => { for (const s of d.socks) s.write(frame({ op: 0, t, s: ++seq, d: data })); };
  d.slashed = (channel, name, options = {}, user = '1') => { const id = String(++n); d.emit('INTERACTION_CREATE', { id, token: 'tok', type: 2, channel_id: channel, guild_id: '5', member: { user: { id: user } }, data: { name, options: Object.entries(options).map(([name, value]) => ({ name, type: 3, value })) } }); return id; };
  d.press = (channel, custom_id, message) => d.emit('INTERACTION_CREATE', { id: String(++n), token: 'tok', type: 3, channel_id: channel, guild_id: '5', member: { user: { id: '1' } }, message: { id: message }, data: { custom_id } });
  d.drop = () => { d.ready = false; for (const s of d.socks) s.destroy(); };
  d.listen = () => new Promise(r => server.listen(0, '127.0.0.1', () => { const { port } = server.address(); d.url = `http://127.0.0.1:${port}`; d.ws = `ws://127.0.0.1:${port}`; r(); }));
  d.close = () => { d.drop(); server.closeAllConnections(); server.close(); };
  return d;
}

// 첫 차례의 claude는 제안, 그다음부터는 모두 찬성. "느리게"가 들어 있으면 오래 생각한다
const FAKE_CLI = `#!/usr/bin/env node
const { readFileSync, writeFileSync } = require('fs');
const p = readFileSync(0, 'utf8'), name = process.argv[1].split('/').pop(), first = p.includes('아직 제안이 없습니다');
let secret; try { readFileSync(process.env.SECRET, 'utf8'); secret = '읽음'; } catch { secret = '막힘'; }
const note = '\\n비밀 파일 ' + secret + (p.includes('격리돼 있어') ? ' · 격리 안내 받음' : '') + (p.includes('diff\\n') && p.includes('claude-made.txt') ? ' · diff 받음' : '');
// 작업 모드면 파일을 하나 만든다. 리뷰할 때 diff를 받았으면 알린다
const work = p.includes('1:1로 대화하며');
if (work) writeFileSync(name + '-made.txt', 'x');
// 의장 요청: 모두 말했으면 끝내고 결론을 쓴다 (못 끝내는 때는 토론 쪽에서 무시한다)
const chair = p.includes('[진행 요청] 다음 진행') || p.includes('반드시 end를');
const brief = p.includes('돌아온 사용자가 빨리'), plan = p.includes('[역할 정하기]');
const reply = plan ? JSON.stringify({ roles: [{ name: '방어', duty: '계획을 지킨다' }, { name: '공격', duty: p.includes('비용도') ? '환불과 비용을 본다' : '환불을 본다' }] }) : brief ? JSON.stringify({ items: [{ n: 1, line: '정리된 한 줄', ask: true, draft: '초안이야' }], todos: [{ n: 1, line: '할 일 한 줄' }] }) : chair ? '\\\`\\\`\\\`json\\n' + JSON.stringify({ end: true, conclusion: '결론 문안', worker: null }) + '\\n\\\`\\\`\\\`' : work ? name + ' 작업함' + note : (first ? name + ' 의견 @everyone' : name + ' 동의') + note + '\\n\\\`\\\`\\\`json\\n' + JSON.stringify(first ? { proposal: '결론 문안', vote: null } : { proposal: null, vote: '찬성' }) + '\\n\\\`\\\`\\\`';
setTimeout(() => {
  if (name === 'claude') console.log(JSON.stringify({ result: reply, session_id: 's', usage: {} }));
  else {
    const i = process.argv.indexOf('-o'); if (i > 0) writeFileSync(process.argv[i + 1], reply);
    console.log(JSON.stringify({ type: 'thread.started', thread_id: 't' }));
    console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: reply } }));
    console.log(JSON.stringify({ type: 'turn.completed', usage: {} }));
  }
}, p.includes('느리게') ? 8000 : 100);
`;

test('채널에서 시작해 결론까지, 이어 말하기, 재접속, 재시작', { timeout: 90000 }, async t => {
  // home = 테스트용 홈. 가짜 CLI(bin)는 홈 밖에 둔다 (Linux 격리는 홈을 통째로 가린다)
  const tmp = mkdtempSync(join(tmpdir(), 'debate-')), home = join(tmp, 'home'), root = join(tmp, 'rooms'), bin = join(tmp, 'bin');
  for (const p of [join(root, '.discord'), bin, join(home, '20_Dev', 'Wizord')]) mkdirSync(p, { recursive: true });
  const SECRET = join(home, '20_Dev', 'Wizord', 'secret.txt'); writeFileSync(SECRET, 'x');
  mkdirSync(join(home, 'code', 'work', 'My_App', '.git'), { recursive: true }); // 번호 폴더 밖의 git 저장소
  writeFileSync(join(root, '.discord', 'config.json'), JSON.stringify({ token: 'TOKEN' }));
  for (const n of ['claude', 'codex']) writeFileSync(join(bin, n), FAKE_CLI, { mode: 0o755 });
  // Wizord는 git 저장소 (작업 모드가 워크트리를 만든다)
  const WIZORD = join(home, '20_Dev', 'Wizord');
  const GIT = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' };
  const git = (...a) => execFileSync('git', ['-C', WIZORD, ...a], { env: { ...process.env, ...GIT }, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main'); git('add', '-A'); git('commit', '-q', '-m', 'init');
  const d = fakeDiscord(); await d.listen();
  let bot, out = '';
  const start = async () => {
    d.ready = false;
    bot = spawn(process.execPath, [BOT], { env: { ...process.env, ...GIT, HOME: home, PATH: `${bin}:${process.env.PATH}`, DUGOUT_ROOT: root, DUGOUT_PROJECTS: join(home, '20_Dev'), DISCORD_API: d.url, SECRET, DUGOUT_ORCA: '/nonexistent', DUGOUT_TMUX: '/nonexistent' } });
    bot.stdout.on('data', c => out += c); bot.stderr.on('data', c => out += c);
    await until(() => d.ready, '봇 접속');
  };
  const stop = () => new Promise(r => { bot.once('exit', r); bot.kill(); });
  t.after(async () => { if (bot.exitCode == null && !bot.signalCode) await stop(); d.close(); rmSync(tmp, { recursive: true, force: true }); if (process.env.VERBOSE) console.log(out); });
  const rooms = () => readdirSync(root).filter(n => existsSync(join(root, n, 'history.jsonl'))); // 방 = 기록 파일이 있는 폴더
  const inThread = id => d.sent.filter(m => m.to === id);
  const ends = id => inThread(id).filter(m => m.content.startsWith('<@1>') && !m.content.includes('📝')); // 📝 = 작업 차례 끝
  await start();

  // 남의 메시지, 봇, 프로젝트가 아닌 채널은 무시
  d.user('10', '남', { author: { id: '2' } }); d.user('10', '웹훅', { webhook_id: '7' }); d.user('11', '잡담');
  // 첫 토론은 의장 없이 찬반으로 (의장 흐름은 아래에서 따로 본다)
  const reply = text => until(() => d.sent.find(m => m.to === '10' && m.content.includes(text)), text);
  d.user('10', '!의장'); await reply('의장: **Claude**');
  d.user('10', '!의장 없음'); await reply('의장: 없음');
  d.fail = 1; // 첫 발언은 429를 한 번 받는다
  const th = d.user('10', '랭킹 기준은?');
  await until(() => ends(th).length === 1, '결론');
  await until(() => inThread(th).at(-1).content.startsWith('>>> '), '결론 문안');
  assert.equal(d.threads.length, 1); assert.equal(rooms().length, 1);
  assert.equal(d.threads[0].name, '랭킹 기준은?');
  assert.match(JSON.parse(readFileSync(join(root, rooms()[0], 'state.json'))).cwd, /20_Dev\/Wizord$/);
  assert.deepEqual(inThread(th).map(m => [m.as, m.content.split('\n')[0]]), [
    [null, '-# Claude, Codex · 작업 폴더 ~/20_Dev/Wizord · 멈추려면 !중단'],
    ['Claude', 'claude 의견 @everyone'], ['Claude', '**📌 제안**'], ['Claude', '>>> 결론 문안'],
    ['Codex', 'codex 동의'], ['Codex', '👍 **찬성**'], ['Claude', 'claude 동의'], ['Claude', '👍 **찬성**'],
    [null, '<@1> ✅ **합의 도달 (제안)**'], [null, '>>> 결론 문안'],
  ]);
  assert.ok(d.sent.filter(m => m.as).every(m => m.allowed_mentions.parse.length === 0 && !m.allowed_mentions.users));
  assert.deepEqual(ends(th)[0].allowed_mentions.users, ['1']);
  assert.deepEqual(d.hooks.map(h => h.name), ['Claude', 'Codex']);
  assert.ok(d.hooks.every(h => h.avatar.startsWith('data:image/png')));

  // 연결이 끊겼다 이어지고, 웹훅이 지워져도 같은 스레드에서 계속된다
  d.drop(); await until(() => d.ready, '재접속'); assert.equal(d.resumes, 1);
  d.dropHook = true;
  const follow = d.user(th, '그럼 동점은?');
  await until(() => ends(th).length === 2, '두 번째 결론');
  await until(() => inThread(th).at(-1).content.startsWith('>>> '), '두 번째 결론 문안');
  assert.ok(d.reactions.includes(follow)); assert.equal(rooms().length, 1);
  assert.ok(!d.sent.some(m => m.content.includes('다른 곳에서')));

  // 봇이 꺼진 동안 나온 발언은 다시 켜면 올라오고, 올린 것은 다시 올리지 않는다
  await stop();
  const before = inThread(th).length;
  await new Promise(r => spawn(process.execPath, [join(BOT, '../../debate.mjs'), '--room', join(root, rooms()[0]), '터미널에서 보냄'], { env: { ...process.env, HOME: home, PATH: `${bin}:${process.env.PATH}`, DUGOUT_ROOT: root, DUGOUT_PROJECTS: join(home, '20_Dev'), SECRET }, stdio: 'ignore' }).on('exit', r));
  await start();
  await until(() => ends(th).length === 3, '밀린 결론');
  assert.equal(inThread(th)[before].content, '**다른 곳에서 보낸 내 메시지**\n터미널에서 보냄');

  // 폴더 없는 채널에서 시작하고 중단
  const th2 = d.user('12', '느리게 생각해 줘');
  await until(() => rooms().length === 2, '두 번째 방');
  const dir2 = join(root, rooms().find(n => n.includes('느리게')));
  await until(() => { try { return JSON.parse(readFileSync(join(dir2, 'state.json'))).speaking; } catch {} }, '생각 중');
  await new Promise(r => setTimeout(r, 500));
  d.user(th2, '!중단');
  const last = await until(() => inThread(th2).find(m => m.content.includes('중단됨')), '중단');
  assert.deepEqual(last.allowed_mentions.users, []);

  // 참가자 정하기: 채널 기본값, 스레드 초대·내보내기
  const said = (to, text) => until(() => d.sent.find(m => m.to === to && m.content.includes(text)), text);
  d.user('12', '!초대 모르는애'); await said('12', '모르는 참가자입니다: 모르는애');
  d.user('12', '!초대 클로드:없는거'); await said('12', '모델이 없습니다');
  d.user('12', '!참가 코덱스'); await said('12', '채널에서 쓸 수 있는 명령');
  d.user('12', '!초대'); await said('12', '채널에 쓰면 다음 토론부터');
  d.user('12', '!내보내기 클로드'); await said('12', '둘 이상');
  d.user('12', '!초대 클쨩:opus, Claude:haiku'); await said('12', '**Claude 1 ⭐, Codex, Claude 2 (opus), Claude 3 (haiku)**');
  d.user('12', '!내보내기 클로드1'); await said('12', '**Codex ⭐, Claude 1 (opus), Claude 2 (haiku)**');
  assert.equal(rooms().length, 2);
  const th3 = d.user('12', '셋이서');
  await until(() => ends(th3).length === 1, '셋 결론');
  // 이 채널은 의장이 기본값(Claude)이다: 의장 이름으로 마무리를 알리고 결론을 낸다
  assert.deepEqual([...new Set(inThread(th3).filter(m => m.as).map(m => m.as))].sort(), ['Claude 1', 'Claude 2', 'Codex', '의장']);
  assert.match(inThread(th3)[0].content, /· 의장 Claude ·/);
  assert.ok(inThread(th3).some(m => m.as === '의장' && m.content === '🔨 쟁점이 정리돼 토론을 마칩니다.'));
  assert.ok(ends(th3)[0].content.includes('의장이 토론을 마치고 결론을 냈습니다'));
  d.user(th3, '!내보내기 클로드'); await said(th3, '번호를 붙여');
  d.user(th3, '!내보내기 클로드2'); await said(th3, 'Claude 2 님이 나갔습니다');
  d.user(th3, '!내보내기 코덱스'); await said(th3, '먼저 다른 참가자를');
  d.user(th3, '!초대 z.ai AGY'); await said(th3, 'GLM 님이 들어왔습니다'); await said(th3, 'Antigravity 님이 들어왔습니다');
  d.user(th3, '!참가자'); await said(th3, '**Codex ⭐, Claude (opus), GLM, Antigravity**');

  // 격리: 격리된 참가자는 파일을 못 읽고, 격리 안내를 받는다. 나머지는 그대로 읽는다
  const spoke = (to, who) => inThread(to).filter(m => m.as === who).map(m => m.content).join('\n');
  assert.match(spoke(th, 'Codex'), /비밀 파일 읽음/);
  d.user(th, '!격리 짚쨩'); await said(th, 'Codex 님을 격리했습니다');
  d.user(th, '!참가자'); await said(th, '**Claude ⭐, Codex 🔒**');
  d.user('12', '!참가자'); await said('12', '다음 토론부터 이 참가자들이 말합니다');
  d.user(th, '격리 뒤에'); await until(() => ends(th).length === 4, '격리 뒤 결론');
  const after = inThread(th).slice(inThread(th).findIndex(m => m.content.includes('격리했습니다')));
  assert.match(after.filter(m => m.as === 'Codex').map(m => m.content).join(), /비밀 파일 막힘 · 격리 안내 받음/);
  assert.match(after.filter(m => m.as === 'Claude').map(m => m.content).join(), /비밀 파일 읽음/);
  assert.doesNotMatch(after.filter(m => m.as === 'Claude').map(m => m.content).join(), /격리 안내/);
  d.user(th, '!격리해제 코덱스'); await said(th, 'Codex 님의 격리를 풀었습니다');

  // 채널 기본값: 다음 토론부터 격리된 채로 시작한다
  d.user('12', '!격리 GLM'); await said('12', '이 채널에 없는 참가자입니다: GLM');
  d.user('12', '!격리 GPT'); await said('12', '**Codex 🔒 ⭐, Claude 1 (opus), Claude 2 (haiku)**');
  const th4 = d.user('12', '격리된 채로');
  await until(() => ends(th4).length === 1, '격리 채널 결론');
  assert.match(inThread(th4)[0].content, /^-# Codex 🔒, Claude 1, Claude 2/);
  assert.match(spoke(th4, 'Codex'), /비밀 파일 막힘 · 격리 안내 받음/);
  assert.match(spoke(th4, 'Claude 1'), /비밀 파일 읽음/);

  // 작업 폴더: 못 찾으면 안내하고, !폴더로 정한다. 영어 명령도 받는다
  await said('11', '맞는 작업 폴더를 못 찾아서 토론을 시작하지 않았습니다');
  d.user('11', '!folder'); await said('11', '맞는 작업 폴더를 못 찾았습니다');
  d.user('11', '!폴더 없는폴더'); await said('11', '"없는폴더" 폴더를 찾지 못했습니다');
  d.user('11', '!폴더 /etc'); await said('11', '홈 폴더 안의 폴더만');
  d.user('11', '!폴더 wizord'); await said('11', '이 채널의 작업 폴더: **~/20_Dev/Wizord**');
  d.user('11', '!folder none'); await said('11', '없음 (폴더 없이 토론)');
  d.user('13', '!폴더'); await said('13', '이 채널의 작업 폴더: **~/code/work/My_App**'); // 번호 폴더로 정리하지 않은 사람도 채널 이름으로 찾는다
  d.user(th, '!폴더'); await said(th, '이 토론의 작업 폴더: **~/20_Dev/Wizord**');
  d.user(th, '!participants'); await said(th, '지금 참가자: **Claude ⭐, Codex**');
  d.user(th, '!help'); await said(th, '영어로도 됩니다');
  assert.equal(d.threads.length, 4); // 폴더를 못 찾은 채널에서는 스레드가 생기지 않는다

  // 먼저 말할 참가자: 채널은 줄을 다시 세우고, 토론 스레드는 다음 토론부터
  d.user('10', '!순서 짚쨩'); await said('10', '**Codex ⭐, Claude**');
  d.user('10', '!order 클로드'); await said('10', '**Claude ⭐, Codex**');
  d.user(th, '!순서 코덱스'); await said(th, '다음 토론부터 Codex 님이 먼저 말합니다');
  d.user(th, '!참가자'); await said(th, '**Claude, Codex ⭐**');

  // 작업 모드: 이름을 쓰면 그 AI가, 빼면 맨 앞 AI가 워크트리에서 일한다. 원래 폴더는 !머지 전까지 그대로
  d.user('10', '!작업'); await said('10', '할 일을 적어 주세요');
  d.user('12', '!작업 고쳐 줘'); await said('12', '작업 폴더가 있어야 합니다');
  const changed = id => until(() => inThread(id).find(m => m.content.startsWith('<@1> 📝')), '작업 차례 끝', 20000);
  const tk = d.user('10', '!작업 짚쨩 파일 만들어');
  const done = await changed(tk);
  assert.equal(d.threads.at(-1).name, '🛠️ 파일 만들어');
  assert.match(inThread(tk)[0].content, /^-# \*\*Codex\*\*가 맡았습니다 · 작업 폴더 ~\/20_Dev\/Wizord의 새 브랜치 `task\//);
  assert.match(spoke(tk, 'Codex'), /codex 작업함/);
  assert.match(done.content, /바뀐 파일 1개[\s\S]*\+ codex-made\.txt/);
  assert.deepEqual(done.allowed_mentions.users, ['1']);
  assert.ok(!existsSync(join(WIZORD, 'codex-made.txt')));
  d.user(tk, '!참가자'); await said(tk, '이 작업은 **Codex**가 맡고 있습니다');
  d.user(tk, '!merge'); await said(tk, '`main` 브랜치에 합쳤습니다 (커밋 1개)');
  assert.ok(existsSync(join(WIZORD, 'codex-made.txt')));
  assert.equal(git('log', '-1', '--format=%s'), 'chore: 파일 만들어');
  assert.equal(git('branch', '--list', 'task/*'), '');
  assert.deepEqual(readdirSync(join(root, '.worktrees')), []);

  // 격리된 AI는 워크트리만 고칠 수 있고 원래 폴더의 파일은 못 읽는다. !버리기면 원래 폴더에 아무것도 안 남는다
  d.user('10', '!격리 클쨩'); await said('10', '**Claude 🔒 ⭐, Codex**');
  const tk2 = d.user('10', '!작업 비밀 읽어 봐');
  await changed(tk2);
  assert.match(inThread(tk2)[0].content, /^-# \*\*Claude\*\* 🔒가 맡았습니다/);
  assert.match(spoke(tk2, 'Claude'), /claude 작업함\n비밀 파일 막힘/);
  d.user(tk2, '!버리기'); await said(tk2, '작업을 버렸습니다');
  assert.ok(!existsSync(join(WIZORD, 'claude-made.txt')));
  assert.equal(git('branch', '--list', 'task/*'), '');

  // 같은 스레드에서 토론 → 작업 → 토론(리뷰) → 머지. 원래 폴더의 커밋 안 된 변경도 가져가서 토론이 본 코드에서 작업한다
  writeFileSync(join(WIZORD, 'dirty.txt'), '커밋 안 함');
  const th5 = d.user('10', '구조 정하자');
  await until(() => ends(th5).length === 1, '구조 결론');
  d.user(th5, '!작업'); await said(th5, '🔀 **작업 모드로 바꿨습니다. Claude 🔒가 맡습니다');
  await said(th5, '커밋 안 된 변경 1개도 가져감');
  const r5 = await changed(th5);
  assert.match(r5.content, /바뀐 파일 1개[\s\S]*\+ claude-made\.txt/);
  d.user(th5, '!참가자'); await said(th5, '이 작업은 **Claude 🔒**가 맡고 있습니다');
  d.user(th5, '!토론'); await said(th5, '🔀 **토론 모드로 바꿨습니다. Claude, Codex가 Claude의 작업을 리뷰합니다 · 바뀐 파일 1개');
  await until(() => ends(th5).length === 2, '리뷰 결론');
  const review = inThread(th5).slice(inThread(th5).findIndex(m => m.content.includes('토론 모드로 바꿨습니다')));
  assert.match(review.filter(m => m.as === 'Codex').map(m => m.content).join(), /diff 받음/);
  assert.match(review.filter(m => m.as === 'Claude').map(m => m.content).join(), /비밀 파일 막힘 · 격리 안내 받음 · diff 받음/);
  assert.ok(!review.some(m => m.content.includes('+x'))); // diff는 스레드에 올리지 않는다
  d.user(th5, '!폴더'); await said(th5, '(브랜치 `task/');
  d.user(th5, '!머지'); await said(th5, '`main` 브랜치에 합쳤습니다');
  assert.ok(existsSync(join(WIZORD, 'claude-made.txt')));
  assert.equal(git('status', '--porcelain'), '');
  assert.equal(git('stash', 'list'), '');
  assert.equal(d.threads.length, 7);

  // 브리핑: 안 본 답과 TODO.md의 남은 일을 DM으로, 그 DM에 번호로 답장하면 그 방으로
  writeFileSync(join(WIZORD, 'TODO.md'), '- 랭킹 화면');
  const dm = text => until(() => d.sent.find(m => m.to === '900' && m.content.includes(text)), text);
  d.user('10', '!브리핑');
  const b = await dm('📋 **브리핑**');
  assert.match(b.content, /\*\*1\. .*\*\* ❓ 정리된 한 줄[\s\S]*> 초안이야[\s\S]*\*\*남은 일\*\*\n- \*\*Wizord\*\* 할 일 한 줄/);
  await said('10', '브리핑을 DM으로 보냈습니다');
  const direct = (text, ref) => d.user('900', text, { guild_id: undefined, ...(ref && { message_reference: { message_id: ref } }) });
  direct('그래', b.id); await dm('몇 번에 보낼지 모르겠습니다');
  const briefed = JSON.parse(readFileSync(join(root, '.discord', 'orca.json')))[b.id].brief[0];
  direct('1/ 브리핑에서 답장', b.id); await dm('✅ 1. ');
  await until(() => readFileSync(join(root, briefed.id, 'history.jsonl'), 'utf8').includes('브리핑에서 답장'), '방에 들어감');
  direct('!브리핑 저녁'); await dm('24시간제로');
  direct('!브리핑 9시'); await dm('매일 09:00에');
  direct('!알림 끄기'); await dm('알림이 꺼져 있습니다');
  direct('!notify on'); await dm('10분 동안 이어서');
  direct('!브리핑 끄기'); await dm('껐습니다');
  assert.deepEqual(JSON.parse(readFileSync(join(root, '.discord', 'briefing.json'))), {});
  assert.equal(d.identify.length, 2);
  assert.ok(!out.includes('TOKEN'));
});

test('Orca 채팅 알림: 이어서 시키거나 열어 본 채팅은 빼고, 기다린 뒤에만 DM', { timeout: 60000 }, async t => {
  const tmp = mkdtempSync(join(tmpdir(), 'debate-notify-')), root = join(tmp, 'rooms'), AGENTS = join(tmp, 'agents.json'), ORCA = join(tmp, 'orca');
  mkdirSync(join(root, '.discord'), { recursive: true });
  writeFileSync(join(root, '.discord', 'config.json'), JSON.stringify({ token: 'TOKEN' }));
  // 가짜 Orca: 파일에 적은 상태를 그대로 준다. 읽었다는 표시는 다 읽은 뒤에 남긴다 (먼저 남기면 테스트가 그사이 상태를 바꾼다)
  const set = (...l) => writeFileSync(AGENTS, JSON.stringify({ ok: true, result: { agents: l.map(([id, state]) => ({ orcaSessionId: id, kind: 'terminal', agent: 'claude', state, repo: 'app', title: id, hostId: 'local', lastAssistantMessage: `${id} 답` })) } }));
  writeFileSync(ORCA, `#!/bin/sh\ncat ${AGENTS}\necho x >> ${join(tmp, 'calls')}\n`, { mode: 0o755 });
  const polled = async () => { const n = () => existsSync(join(tmp, 'calls')) ? readFileSync(join(tmp, 'calls'), 'utf8').length : 0, at = n(); await until(() => n() >= at + 4, '상태 확인', 20000); };
  set(['이어서', 'working'], ['열어봄', 'working'], ['놔둠', 'working'], ['원래끝', 'done']);
  const d = fakeDiscord(); await d.listen();
  // 기본은 꺼짐: 켜기 전에는 Orca를 읽지도 않는다
  const bot = spawn(process.execPath, [BOT], { env: { ...process.env, HOME: join(tmp, 'home'), DUGOUT_ROOT: root, DISCORD_API: d.url, DUGOUT_ORCA: ORCA, DUGOUT_TMUX: '/nonexistent', DUGOUT_NOTIFY_WAIT: '7000' } });
  t.after(() => { bot.kill(); d.close(); rmSync(tmp, { recursive: true, force: true }); });
  await until(() => d.ready, '봇 접속');
  await new Promise(r => setTimeout(r, 6000)); assert.ok(!existsSync(join(tmp, 'calls')));
  d.user('900', '!알림 켜기', { guild_id: undefined }); await until(() => d.sent.length, '켜짐'); d.sent.length = 0; await polled();
  set(['이어서', 'done'], ['열어봄', 'done'], ['놔둠', 'done'], ['원래끝', 'done']); await polled();
  set(['이어서', 'working'], ['열어봄', 'done'], ['놔둠', 'done'], ['원래끝', 'done']);
  writeFileSync(join(root, 'sessions-seen.json'), JSON.stringify({ '열어봄': Date.now() }));
  const sent = () => d.sent.filter(m => m.to === '900').map(m => m.content);
  await until(() => sent().length, '알림', 20000); await polled();
  assert.equal(sent().length, 1); assert.match(sent()[0], /놔둠 답/);
});

test('코드가 바뀌면 봇이 알아서 다시 켜진다 (--watch)', { timeout: 30000 }, async t => {
  const tmp = mkdtempSync(join(tmpdir(), 'debate-watch-')), root = join(tmp, 'rooms');
  mkdirSync(join(root, '.discord'), { recursive: true });
  writeFileSync(join(root, '.discord', 'config.json'), JSON.stringify({ token: 'TOKEN' }));
  // 봇이 불러오는 파일을 임시 폴더에 복사해서 그 파일을 고친다 (저장소 파일은 건드리지 않는다)
  const app = join(tmp, 'app');
  for (const d of ['discord', 'lib', 'adapters']) cpSync(fileURLToPath(new URL(`../${d}`, import.meta.url)), join(app, d), { recursive: true });
  const d = fakeDiscord(); await d.listen();
  let out = '';
  const bot = spawn(process.execPath, ['--watch', join(app, 'discord', 'bot.mjs')], { env: { ...process.env, HOME: join(tmp, 'home'), DUGOUT_ROOT: root, DISCORD_API: d.url } });
  bot.stdout.on('data', c => out += c); bot.stderr.on('data', c => out += c);
  t.after(() => { bot.kill(); d.close(); rmSync(tmp, { recursive: true, force: true }); });
  await until(() => d.identify.length === 1, '처음 접속');
  const f = join(app, 'discord', 'format.mjs');
  writeFileSync(f, readFileSync(f, 'utf8') + '\n// 바뀜\n');
  await until(() => d.identify.length === 2, `다시 접속\n${out}`);
  await new Promise(r => setTimeout(r, 1500));
  assert.doesNotMatch(out, /이미 켜져 있습니다/);
  assert.equal(bot.exitCode, null);
});

test('"!"와 "/"로 토론 종류 보기, 역할 미리 보고 고치기, 버튼으로 시작', { timeout: 90000 }, async t => {
  const tmp = mkdtempSync(join(tmpdir(), 'debate-slash-')), root = join(tmp, 'rooms'), bin = join(tmp, 'bin');
  for (const p of [join(root, '.discord'), bin]) mkdirSync(p, { recursive: true });
  writeFileSync(join(root, '.discord', 'config.json'), JSON.stringify({ token: 'TOKEN' }));
  for (const n of ['claude', 'codex']) writeFileSync(join(bin, n), FAKE_CLI, { mode: 0o755 });
  const d = fakeDiscord(); await d.listen();
  let bot, out = '';
  const start = async () => {
    d.ready = false;
    bot = spawn(process.execPath, [BOT], { env: { ...process.env, HOME: join(tmp, 'home'), PATH: `${bin}:${process.env.PATH}`, DUGOUT_ROOT: root, DISCORD_API: d.url, DUGOUT_ORCA: '/nonexistent', DUGOUT_TMUX: '/nonexistent' } });
    bot.stdout.on('data', c => out += c); bot.stderr.on('data', c => out += c);
    await until(() => d.ready, '봇 접속');
  };
  const stop = () => new Promise(r => { bot.once('exit', r); bot.kill(); });
  t.after(async () => { if (bot.exitCode == null && !bot.signalCode) await stop(); d.close(); rmSync(tmp, { recursive: true, force: true }); if (process.env.VERBOSE) console.log(out); });
  const said = (to, text, from = 0) => until(() => d.sent.slice(from).find(m => m.to === to && m.content.includes(text)), `${text}\n${out}`);
  const rooms = () => readdirSync(root).filter(n => existsSync(join(root, n, 'history.jsonl')));
  await start();

  // 처음 들어간 서버에 한 번만 안내한다. 메뉴에는 "!" 명령이 모두 있다
  for (let i = 0; i < 2; i++) d.emit('GUILD_CREATE', { id: '5', system_channel_id: '12', channels: [] });
  await said('12', '어떤 토론이 있는지 보려면');
  await until(() => d.slash, '메뉴 등록');
  for (const n of ['토론', '레드팀', '코드리뷰', '아이디어', '역할', '시작', '취소', '작업', '중단', '머지', '버리기', '참가자', '초대', '내보내기', '순서', '의장', '격리', '격리해제', '폴더', '브리핑', '알림', '명령어']) assert.ok(d.slash.some(c => c.name === n), n);

  // 종류 보기: 두 방법이 같은 답을 준다
  d.user('12', '!토론'); const a = await said('12', '어떤 토론을 할까요?');
  const at = d.sent.length; d.slashed('12', '토론'); const b = await said('12', '어떤 토론을 할까요?', at);
  assert.equal(a.content, b.content); assert.match(a.content, /`!레드팀 주제`: "이 계획 괜찮아\?"/);
  d.slashed('12', '레드팀'); await said('12', '주제를 같이 적어 주세요');
  // 남은 못 쓴다 (그 사람에게만 보이는 답)
  const other = d.slashed('12', '토론', { 주제: '남' }, '2'); assert.equal((await until(() => d.answers.find(x => x.for === other), '거절')).data.flags, 64);
  assert.equal(d.threads.length, 0);

  // "/"로 열기 → 역할 보기 → 말로 고치기 → "!역할"로 직접 고치기 → 봇이 다시 켜져도 남음 → 버튼으로 시작
  const i = d.slashed('12', '레드팀', { 주제: '결제를 새로 짜자' });
  const th = (await until(() => d.threads[0], '스레드')).id;
  const echo = d.answers.find(x => x.for === i); assert.deepEqual([echo.id, echo.data.content], [th, '/레드팀 결제를 새로 짜자']);
  const first = await said(th, '공격: 환불을 본다'); assert.match(first.content, /^\*\*레드팀\*\* · 결제를 새로 짜자\n[\s\S]*의장 Claude/);
  assert.deepEqual(first.components[0].components.map(c => c.label), ['시작', '취소']);
  assert.equal(rooms().length, 0, '확인 전에는 시작하지 않는다');
  d.user(th, '2번은 비용도 보게 해'); await said(th, '공격: 환불과 비용을 본다');
  d.slashed(th, '역할', { 이름: '코덱스', 할일: '방어' }); await said(th, '**Codex** · 방어: 계획을 지킨다');
  await stop(); await start();
  d.press(th, 'draft:start', first.id);
  await said(th, '<@1>');
  assert.equal(rooms().length, 1);
  const st = JSON.parse(readFileSync(join(root, rooms()[0], 'state.json')));
  assert.deepEqual(st.members.map(m => m.role.duty), ['환불과 비용을 본다', '계획을 지킨다']);
  assert.match((await said(th, '· 의장 Claude ·')).content, /Claude\(공격\), Codex\(방어\)/);
  assert.ok(!d.sent.some(m => m.content.includes('다른 곳에서')));
  assert.ok(d.sent.some(m => m.as === 'Claude · 공격'));
  d.user(th, '!클로드 역할 비용'); await said(th, 'Claude 님이 맡은 일: 비용');
  assert.equal(d.sent.filter(m => m.content.includes('AI들에게 토론시키기')).length, 1);

  // "!"로 열고 취소
  const th2 = d.user('12', '!레드팀 다른 계획'); await said(th2, '공격: 환불을 본다');
  d.user(th2, '!취소'); await said(th2, '시작하지 않고 닫았습니다');
  assert.equal(rooms().length, 1);
  assert.deepEqual(JSON.parse(readFileSync(join(root, '.discord', 'drafts.json'))), {});
});
