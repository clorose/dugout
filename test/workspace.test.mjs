// 고른 파일만 복사해 놓고 토론하고, 의장이 고른 것만 원래 폴더로 가져온다 (가짜 CLI).   node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';

const tmp = mkdtempSync(join(tmpdir(), 'dugout-ws-')), bin = join(tmp, 'bin'), LOG = join(tmp, 'log');
process.env.DUGOUT_ROOT = join(tmp, 'rooms');
for (const d of [bin, process.env.DUGOUT_ROOT]) mkdirSync(d, { recursive: true });
const { makeDraft, reviseDraft, draftText, openRoom, roomCommand } = await import('../lib/engine.mjs');
const { checkFiles } = await import('../lib/workspace.mjs');
const { loadState, loadHistory } = await import('../lib/room.mjs');
const { roomInfo } = await import('../lib/dashboard.mjs');
test.after(() => rmSync(tmp, { recursive: true, force: true }));

// 토론자는 실행된 폴더에서 pay.js를 고치고 파일 둘을 새로 만든다. 의장은 pay.js와 새 파일 하나, 없는 파일 하나를 고른다
const FAKE = `#!/usr/bin/env node
const fs = require('fs'), p = fs.readFileSync(0, 'utf8'), name = process.argv[1].split('/').pop(), args = process.argv.slice(2).join(' ');
const chair = p.includes('[진행 요청]');
fs.appendFileSync(process.env.LOG, JSON.stringify({ name, chair, p, args, cwd: process.cwd() }) + '\\n');
if (!chair && !p.includes('[역할 정하기]') && name === 'claude') { fs.writeFileSync('pay.js', 'new\\n'); fs.mkdirSync('src', { recursive: true }); fs.writeFileSync('src/added.js', 'a\\n'); fs.writeFileSync('scratch.txt', 'x\\n'); }
const reply = p.includes('[역할 정하기]') ? JSON.stringify({ roles: [{ name: '방어', duty: '지킨다' }, { name: '공격', duty: '찾는다' }], files: ['pay.js', '.env'] }) : chair ? '\\u0060\\u0060\\u0060json\\n' + JSON.stringify({ end: true, conclusion: '결론', take: ['pay.js', './src/added.js', 'nope.js'] }) + '\\n\\u0060\\u0060\\u0060' : '발언';
if (name === 'claude') console.log(JSON.stringify({ result: reply, session_id: 's' + process.pid, usage: {} }));
else for (const o of [{ type: 'thread.started', thread_id: 't' }, { type: 'item.completed', item: { type: 'agent_message', text: reply } }, { type: 'turn.completed', usage: {} }]) console.log(JSON.stringify(o));
`;
for (const n of ['claude', 'codex']) writeFileSync(join(bin, n), FAKE, { mode: 0o755 });
const debate = (...args) => new Promise((res, rej) => spawn(process.execPath, [new URL('../debate.mjs', import.meta.url).pathname, ...args], { env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, LOG }, stdio: 'ignore' }).on('exit', c => c ? rej(new Error(`exit ${c}`)) : res()));
const calls = () => readFileSync(LOG, 'utf8').trim().split('\n').map(l => JSON.parse(l));
const seats = [{ cli: 'claude' }, { cli: 'codex' }];
let n = 0;
function project() {
  const cwd = join(tmp, `project${++n}`); mkdirSync(join(cwd, 'lib'), { recursive: true });
  for (const [f, t] of [['pay.js', 'old\n'], ['lib/a.js', 'a\n'], ['other.js', 'o\n'], ['.env', 'K=1\n']]) writeFileSync(join(cwd, f), t);
  return cwd;
}
const cli = (...args) => new Promise(res => { let out = ''; const c = spawn(process.execPath, [new URL('../debate.mjs', import.meta.url).pathname, ...args], { env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, LOG } }); c.stdout.on('data', d => out += d); c.stderr.on('data', d => out += d); c.on('close', code => res({ code, out })); });
const read = (cwd, f) => readFileSync(join(cwd, f), 'utf8');
async function run(cwd, opts = {}) { rmSync(LOG, { force: true }); const r = openRoom({ key: 'k', cwd, seats, title: '결제', files: ['pay.js', 'lib/a.js'], ...opts }); await debate('--room', r.dir, '고쳐 보자'); return r; }

test('고른 파일 확인: 폴더는 풀고, 밖·없는 것·비밀값·밖을 가리키는 링크는 뺀다', () => {
  const cwd = project(); symlinkSync('/etc/hosts', join(cwd, 'link'));
  const r = checkFiles(cwd, ['lib', './pay.js', 'pay.js', join(cwd, 'other.js'), '../x', '/etc/hosts', 'none.js', '.env', 'link']);
  assert.deepEqual(r.files, ['lib/a.js', 'pay.js', 'other.js']);
  assert.deepEqual(r.skipped.map(x => x.file), ['../x', '/etc/hosts', 'none.js', '.env', 'link']);
  assert.throws(() => openRoom({ key: 'k', cwd, seats, title: 't', files: ['none.js'] }), /없는 파일/);
});

test('역할을 정하는 AI가 쓸 파일도 고르고, 말로 고칠 수 있다', async () => {
  const cwd = project(), roles = [{ name: '가', duty: 'a' }, { name: '나', duty: 'b' }];
  const d = await makeDraft({ key: 'k', cwd, text: '주제', title: '주제', seats, style: '토론' }, { ai: async () => JSON.stringify({ roles, files: ['pay.js', '.env'] }) });
  assert.deepEqual(d.files, ['pay.js']);
  assert.match(draftText(d), /쓸 파일 1개.*`pay\.js`/); assert.match(draftText(d), /뺀 파일: \.env/);
  let asked;
  const d2 = await reviseDraft(d, 'a도 넣어', { ai: async p => { asked = p; return JSON.stringify({ roles, files: ['pay.js', 'lib/a.js'] }); } });
  assert.match(asked, /쓸 파일: pay\.js/); assert.deepEqual(d2.files, ['pay.js', 'lib/a.js']);
  assert.deepEqual((await reviseDraft(d2, 'x', { ai: async () => '' })).files, d2.files, '실패하면 앞의 안을 둔다');
});

test('복사한 폴더에서 고치며 토론하고, 의장이 고른 것만 가져온다', { timeout: 30000 }, async () => {
  const cwd = project(), { dir, header } = await run(cwd);
  assert.match(header, /파일 2개를 복사한 새 폴더/);
  const talk = calls().filter(c => !c.chair), chair = calls().filter(c => c.chair), ws = loadState(dir).workspace;
  assert.ok(calls().every(c => c.cwd.endsWith('/files')));
  assert.ok(talk[0].args.includes('acceptEdits') && talk[1].args.includes('workspace-write') && !chair[0].args.includes('acceptEdits'), '토론자만 고칠 수 있다');
  assert.ok(talk[0].p.includes('이 폴더 안의 파일만') && !talk[0].p.includes('파일을 수정하지 마세요') && chair[0].p.includes('~ pay.js'));
  assert.ok(!existsSync(join(ws.path, 'other.js')));
  assert.equal(read(cwd, 'pay.js'), 'old\n', '가져오기 전에는 그대로');
  const pick = loadHistory(dir).at(-1);
  assert.equal(pick.event, 'pick'); assert.deepEqual(pick.files.map(f => f.file), ['pay.js', 'src/added.js']);
  assert.match(pick.text, /두고 가는 파일: scratch\.txt/); assert.match(pick.patch, /-old\n\+new/);
  const info = roomInfo(dir.split('/').pop());
  assert.ok(info.status === 'merge' && info.copy && info.files === 2 && info.projectName === `project${n}`);
  assert.match((await roomCommand(dir, { name: '작업', args: '' })).text, /먼저/);

  const r = await roomCommand(dir, { name: '가져오기', args: '' });
  assert.ok(r.done, r.text);
  assert.equal(read(cwd, 'pay.js'), 'new\n'); assert.equal(read(cwd, 'src/added.js'), 'a\n');
  assert.ok(!existsSync(join(cwd, 'scratch.txt')) && !existsSync(ws.path) && !existsSync(ws.base));
  const st = loadState(dir);
  assert.equal(st.cwd, ws.src); assert.ok(st.members.every(m => !m.sessionId));
  assert.notEqual(roomInfo(dir.split('/').pop()).status, 'merge');
  // 이어서 토론하면 예전처럼 읽기만 한다
  rmSync(LOG); await debate('--room', dir, '더 얘기하자');
  assert.ok(calls().every(c => !c.args.includes('acceptEdits') && !c.args.includes('workspace-write')));
});

test('그사이 원래 파일이 바뀌었으면 하나도 안 옮기고, 버리면 원래 폴더는 그대로', { timeout: 30000 }, async () => {
  const cwd = project(), { dir } = await run(cwd);
  writeFileSync(join(cwd, 'pay.js'), 'mine\n');
  const r = await roomCommand(dir, { name: '머지', args: '' });
  assert.ok(!r.done && /pay\.js/.test(r.text)); assert.ok(read(cwd, 'pay.js') === 'mine\n' && !existsSync(join(cwd, 'src/added.js')));
  assert.ok((await roomCommand(dir, { name: '버리기', args: '' })).done);
  assert.ok(read(cwd, 'pay.js') === 'mine\n' && !existsSync(join(dir, 'files')));
});

test('원래 폴더의 링크를 따라 밖에 쓰지 않는다', { timeout: 30000 }, async () => {
  const cwd = project(), out = join(tmp, 'outside'); mkdirSync(out);
  const { dir } = await run(cwd);
  symlinkSync(out, join(cwd, 'src'));
  assert.match((await roomCommand(dir, { name: '가져오기', args: '' })).text, /밖을 가리키는/);
  assert.ok(!existsSync(join(out, 'added.js')) && read(cwd, 'pay.js') === 'old\n');
});

test('파일을 고르지 않으면 예전처럼 작업 폴더를 읽기만 한다', { timeout: 30000 }, async () => {
  const cwd = project(), { dir } = await run(cwd, { files: [] });
  assert.ok(!loadState(dir).workspace && calls().every(c => !c.args.includes('acceptEdits')));
});

test('Discord에는 고른 파일과 바뀐 내용을 나눠 보여 주고, 코드 블록이 깨지지 않는다', async () => {
  const { render } = await import('../discord/format.mjs');
  const out = render({ kind: 'system', event: 'pick', files: [{ file: 'a.md', status: 'M' }], text: '의장이 가져갈 파일 1개를 골랐습니다\n~ a.md', patch: '*** a.md\n' + '+```js\n+줄\n'.repeat(900) }, '1').map(p => p.content);
  assert.ok(out.every(c => c.length <= 2000 && (c.match(/^```/gm) ?? []).length % 2 === 0));
  assert.match(out.at(-1), /!가져오기/);
});

test('터미널: 종류만 적으면 역할과 파일을 정해 바로 시작하고, --take로 가져온다', { timeout: 30000 }, async () => {
  const cwd = project(); rmSync(LOG, { force: true });
  const r = await cli('고쳐 보자', '--style', 'redteam', '--cwd', cwd);
  assert.equal(r.code, 0, r.out);
  const id = r.out.match(/방: (.+)/)[1].split('/').pop(), st = loadState(join(process.env.DUGOUT_ROOT, id));
  assert.deepEqual(st.members.map(m => m.role.name), ['방어', '공격']); assert.deepEqual(st.workspace.files, ['pay.js']); assert.equal(st.chair.cli, 'claude');
  assert.match(r.out, /뺀 파일: \.env/); assert.match(r.out, /가져갈 파일: ~ pay\.js, \+ src\/added\.js/); assert.match(r.out, new RegExp(`--room ${id} --take`));
  assert.ok(calls().filter(c => c.p.includes('[역할 정하기]')).every(c => !c.args.includes('acceptEdits')), '역할을 정하는 AI는 읽기만 한다');
  assert.equal(read(cwd, 'pay.js'), 'old\n');
  const t = await cli('--room', id, '--take');
  assert.equal(t.code, 0, t.out); assert.equal(read(cwd, 'pay.js'), 'new\n');
  assert.equal(loadHistory(join(process.env.DUGOUT_ROOT, id)).at(-1).event, 'merge');
  assert.equal((await cli('--room', id, '--take')).code, 1);
});

test('터미널: 역할과 파일을 다 적으면 역할 정하는 AI를 부르지 않고, 틀린 값은 시작 전에 알린다', { timeout: 30000 }, async () => {
  const cwd = project(); rmSync(LOG, { force: true });
  const r = await cli('고쳐 보자', '--style', '레드팀', '--files', 'pay.js,lib', '--role', 'claude=방어', '--role', 'codex=공격', '--cwd', cwd);
  assert.equal(r.code, 0, r.out); assert.ok(calls().every(c => !c.p.includes('[역할 정하기]'))); assert.match(r.out, /쓸 파일: pay\.js, lib\/a\.js/);
  const id = r.out.match(/방: (.+)/)[1].split('/').pop();
  assert.equal((await cli('--room', id, '--discard')).code, 0); assert.equal(read(cwd, 'pay.js'), 'old\n');
  for (const [args, why] of [[['x', '--files', 'none.js', '--cwd', cwd], /없는 파일/], [['x', '--style', '아무거나'], /모르는 토론 종류/], [['--take'], /--room/], [['x', '--style', '레드팀', '--role', 'glm=공격', '--cwd', cwd], /참가자가 없습니다/]]) {
    const e = await cli(...args); assert.equal(e.code, 2, e.out); assert.match(e.out, why);
  }
});
