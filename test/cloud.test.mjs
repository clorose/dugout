// 클라우드에서 돌리기 (lib/cloud.mjs). 가짜 claude가 보낸 저장소를 다른 폴더에 복사해 두고 거기서 일한다
// 근거: 2027-01-01 사용자의 말 "전환도 되고 완전 클라우드에서도 되고 위임도 되야한다", 키·비밀 파일은 보내지 않는다
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'lycao-cloudt-'))), root = join(tmp, 'root'), bins = join(tmp, 'bin'), far = join(tmp, 'far'), cc = join(tmp, 'cc'); test.after(() => rmSync(tmp, { recursive: true, force: true }));
for (const d of [root, bins, far, cc]) mkdirSync(d);
Object.assign(process.env, { LYCAO_ROOT: root, DUGOUT_ROOT: root, DUGOUT_CLAUDE_DIR: cc, LYCAO_CLOUD_POLL: '30', LYCAO_LIVE_IDLE: '0', LYCAO_LANG: 'ko', PATH: `${bins}:${process.env.PATH}` });
// 클라우드는 리눅스다. 거기서만 되는 옵션을 이 기기에서도 되게
writeFileSync(join(bins, 'base64'), '#!/bin/sh\nexec node -e \'const c=[];process.stdin.on("data",d=>c.push(d)).on("end",()=>process.stdout.write(Buffer.concat(c).toString("base64")))\'\n', { mode: 0o755 });
writeFileSync(join(bins, 'sha256sum'), '#!/bin/sh\nexec node -e \'const h=require("crypto").createHash("sha256");process.stdin.on("data",d=>h.update(d)).on("end",()=>console.log(h.digest("hex")+"  -"))\'\n', { mode: 0o755 });
writeFileSync(join(bins, 'claude'), `#!/usr/bin/env node
const fs = require('fs'), { join } = require('path'), { execFileSync } = require('child_process'), crypto = require('crypto'), a = process.argv.slice(2), FAR = ${JSON.stringify(far)}, of = k => a[a.indexOf(k) + 1], ID = /^session_/;
const load = id => JSON.parse(fs.readFileSync(join(FAR, id + '.json'))), save = (id, s) => fs.writeFileSync(join(FAR, id + '.json'), JSON.stringify(s)), row = (type, content, more) => ({ type, uuid: crypto.randomUUID(), message: { role: type, content, ...more } });
function work(s, id, text) { const dir = join(FAR, id); s.rows.push(row('user', text)); s.said.push(text);
  const sh = text.includes('\`\`\`') && /LYCAO/.test(text) ? [...text.matchAll(/\`\`\`\\n([\\s\\S]*?)\\n\`\`\`/g)].map(m => m[1]) : [...text.matchAll(/실행:(.+)/g)].map(m => m[1]);
  for (const c of sh) { const t = crypto.randomUUID(); s.rows.push(row('assistant', [{ type: 'tool_use', id: t, name: 'Bash', input: { command: c } }], { model: 'claude-x', stop_reason: 'tool_use' })); let out = execFileSync('bash', ['-c', c], { cwd: dir, encoding: 'utf8' }); if (out.length > 30000) out = '<persisted-output>'; s.rows.push(row('user', [{ type: 'tool_result', tool_use_id: t, content: out }])); }
  s.rows.push(row('assistant', [{ type: 'text', text: '다 했습니다' }], { model: 'claude-x', stop_reason: 'end_turn', usage: { input_tokens: 5, output_tokens: 2 } })); }
if (a.includes('--teleport')) { const id = of('--teleport'), s = load(id), sid = crypto.randomUUID(), d = join(${JSON.stringify(cc)}, 'projects', process.cwd().replace(/[^A-Za-z0-9]/g, '-')); fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(join(d, sid + '.jsonl'), [...s.rows, { type: 'assistant', uuid: 'z', message: { model: '<synthetic>', content: [{ type: 'text', text: 'No response requested.' }], stop_reason: 'stop_sequence' } }, row('user', '<command-name>/context</command-name>')].map(x => JSON.stringify(x)).join('\\n')); console.log(JSON.stringify({ session_id: sid })); }
else if (ID.test(of('--cloud'))) { const id = of('--cloud'), s = load(id); work(s, id, of('-p')); save(id, s); console.log('Sent'); }
else { const text = of('--cloud'); let at = 0, step = 0; const ask = () => { at = 0; draw(); }, draw = () => process.stdout.write('\\x1b[2J' + (step ? 'Upload this repository to Anthropic?' : 'Trust this folder?') + '\\r\\n' + (at ? '  No\\r\\n ❯ Yes' : ' ❯ No\\r\\n   Yes') + '\\r\\n');
  process.stdin.setRawMode(true); ask(); process.stdin.on('data', d => { if (String(d) === '\\x1b[B') { at = 1; return draw(); } if (String(d) !== '\\r') return; if (!at) process.exit(1); if (!step++) return ask();
    const id = 'session_' + crypto.randomBytes(12).toString('hex'); execFileSync('git', ['clone', '-q', process.cwd(), join(FAR, id)]); const s = { rows: [], said: [], args: a }; work(s, id, text); save(id, s); console.log('Created cloud session: t\\r\\nView: https://x/' + id); process.exit(0); }); }
`, { mode: 0o755 });

const { openCloud, cloudFiles } = await import('../lib/cloud.mjs'), R = await import('../lib/room.mjs'), { giveCloud } = await import('../lib/cloud-give.mjs'), { runRelays } = await import('../lib/relay.mjs');
const sh = (cwd, ...a) => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { encoding: 'utf8' }).trim();
let n = 0; function repo() { const d = join(tmp, `repo${++n}`); mkdirSync(d); sh(d, 'init', '-q', '-b', 'main'); writeFileSync(join(d, 'a.txt'), 'a\n'); writeFileSync(join(d, '.env.local'), 'K=1\n'); sh(d, 'add', '-A'); sh(d, 'commit', '-qm', '비밀 기록'); return d; }
const farOf = id => join(far, id), sent = id => JSON.parse(readFileSync(`${farOf(id)}.json`, 'utf8'));
const room = (cwd, cloud = { skip: [] }) => { const dir = join(root, `방${++n}`), st = R.createRoom(dir, { title: `방${n}`, cwd, mode: 'solo', with: 'claude', timeout: 30 }); st.stay = true; if (cloud) st.members[0].cloud = cloud; R.saveState(dir, st); return dir; };
const run = (dir, text) => { if (text) R.postToInbox(dir, text); const r = spawnSync(process.execPath, [fileURLToPath(new URL('../debate.mjs', import.meta.url)), '--room', dir], { env: process.env, encoding: 'utf8', timeout: 40_000 }); assert.equal(r.status, 0, r.stderr); return R.loadHistory(dir); };

test('지금 파일만 커밋 하나로 보낸다. 키·비밀 파일, 뺀 파일, 이전 기록은 가지 않고 여기 index도 그대로다', async () => {
  const d = repo(); writeFileSync(join(d, 'a.txt'), '고침\n'); writeFileSync(join(d, 'new.txt'), 'n\n'); writeFileSync(join(d, 'no.txt'), 'x\n'); writeFileSync(join(d, '.env'), 'S=1\n'); sh(d, 'add', '-N', 'no.txt'); const before = sh(d, 'status', '--porcelain');
  assert.deepEqual(cloudFiles(d), { top: d, changed: ['a.txt'], fresh: ['new.txt', 'no.txt'], secret: ['.env.local', '.env'] });
  const s = openCloud({ bin: 'claude', cwd: d, model: 'haiku@low', cloud: { skip: ['no.txt'] } }), r = await s.turn('안녕');
  assert.deepEqual(readdirSync(farOf(r.sessionId)).sort(), ['.git', 'a.txt', 'new.txt']); assert.equal(readFileSync(join(farOf(r.sessionId), 'a.txt'), 'utf8'), '고침\n'); assert.equal(sh(farOf(r.sessionId), 'rev-list', '--count', 'HEAD'), '1');
  assert.equal(sh(d, 'status', '--porcelain'), before); assert.equal(r.text, '다 했습니다'); assert.deepEqual(r.got, []); assert.deepEqual(sent(r.sessionId).args.slice(0, 4), ['--model', 'haiku', '--effort', 'low']);
  const left = join(cc, 'projects'); for (const x of readdirSync(left)) assert.deepEqual(readdirSync(join(left, x)), [], '읽은 대화 파일은 지운다');
});

test('고친 코드가 돌아온다. 두 번째는 그 뒤에 바뀐 것만, 큰 것은 나눠 받는다', async () => {
  const d = repo(), steps = [], cloud = { skip: [] }, s = openCloud({ bin: 'claude', cwd: d, cloud, onStep: x => steps.push(x) });
  const a = await s.turn('실행:echo b > b.txt; rm a.txt'); assert.deepEqual(a.got.sort(), ['a.txt', 'b.txt']); assert.equal(readFileSync(join(d, 'b.txt'), 'utf8'), 'b\n'); assert.equal(existsSync(join(d, 'a.txt')), false); assert.ok(steps.some(x => x.tool === 'Bash') && !steps.some(x => /LYCAO/.test(x.input?.command ?? '')), '받는 명령은 보이지 않는다');
  writeFileSync(join(d, 'mine.txt'), '여기서 만듦\n'); const b = await s.turn('실행:head -c 40000 /dev/urandom > big.bin'); assert.deepEqual(b.got, ['big.bin']); assert.deepEqual(readFileSync(join(d, 'big.bin')), readFileSync(join(farOf(b.sessionId), 'big.bin'))); assert.ok(existsSync(join(d, 'mine.txt')));
  const big = await s.turn('실행:head -c 200000 /dev/urandom > huge.bin'); assert.ok(big.note); assert.equal(existsSync(join(d, 'huge.bin')), false);
});

test('여기서 고친 것과 겹치면 하나도 적용하지 않고, 받은 차이를 남긴다', async () => {
  const d = repo(), s = openCloud({ bin: 'claude', cwd: d, cloud: { skip: [] }, keep: tmp }); await s.turn('안녕'); writeFileSync(join(d, 'a.txt'), '여기\n');
  const r = await s.turn('실행:echo 저기 > a.txt; echo c > c.txt'); assert.ok(r.note); assert.deepEqual(r.got, []); assert.equal(readFileSync(join(d, 'a.txt'), 'utf8'), '여기\n'); assert.equal(existsSync(join(d, 'c.txt')), false); assert.ok(readdirSync(tmp).some(f => /^cloud-.*\.patch$/.test(f)));
});

test('채팅: 전환하면 새 클라우드 대화로 이어지고, 로컬로 돌아오면 클라우드로 보내지 않는다', () => {
  const d = repo(), dir = room(d, null); R.postControl(dir, 'cloud', null, null, { on: true, skip: [] }); R.applyControlIfIdle(dir); assert.ok(R.loadState(dir).members[0].cloud);
  let h = run(dir, '실행:echo 1 > one.txt'); const m = R.loadState(dir).members[0]; assert.match(m.sessionId, /^session_/); assert.match(m.cloud.at, /^[0-9a-f]{40}$/); assert.equal(h.at(-1).text, '다 했습니다', JSON.stringify(h)); assert.ok(existsSync(join(d, 'one.txt')));
  run(dir, '실행:echo 2 > two.txt'); assert.equal(R.loadState(dir).members[0].sessionId, m.sessionId); assert.ok(existsSync(join(d, 'two.txt')));
  R.postControl(dir, 'model', m.id, 'opus'); R.applyControlIfIdle(dir); assert.equal(R.loadState(dir).members[0].sessionId, null, '모델을 바꾸면 새로 만든다');
  R.postControl(dir, 'cloud', null, null, { on: false }); R.applyControlIfIdle(dir); const back = R.loadState(dir).members[0]; assert.equal(back.cloud, undefined); assert.equal(back.sessionId, null);
});

test('맡기기: 맡긴 채팅의 폴더로 돌아오고, 끝나면 맡긴 채팅에 한 번 알린다', async () => {
  const d = repo(), from = room(d, null), id = from.split('/').pop(); assert.throws(() => giveCloud(from, id, { text: ' ' }, () => {}));
  const to = giveCloud(from, id, { text: '파일 만들어 줘\n실행:echo g > given.txt' }, () => {}); assert.equal(R.loadHistory(from).at(-1).talk, to); const h = run(join(root, to)); assert.ok(existsSync(join(d, 'given.txt')), JSON.stringify(h)); assert.equal(R.loadState(from).members[0].cloud, undefined);
  const back = [], go = () => runRelays({ talks: async () => [], back: async (...a) => back.push(a), say: async () => {} }); await go(); await go(); assert.equal(back.length, 1); assert.equal(back[0][0], id); for (const x of [to, 'given.txt', '다 했습니다']) assert.ok(back[0][1].includes(x), x);
});
