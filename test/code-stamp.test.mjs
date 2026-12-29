// 업데이트하면 쉬는 채팅만 새 코드로 다시 켠다 (lib/code-stamp.mjs). 진짜 CLI 대신 작은 가짜 claude를 쓴다.   node --test
// 근거: 사용자가 정한 것: 업데이트했다고 채팅을 새로 만들지 않아도 된다. 하던 일과 대화는 끊기지 않는다
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'lycao-stamp-'))), bin = join(tmp, 'bin'), root = join(tmp, 'rooms'), HERE = fileURLToPath(new URL('..', import.meta.url));
for (const d of [bin, root, join(tmp, 'home'), join(tmp, 'app')]) mkdirSync(d, { recursive: true });
Object.assign(process.env, { HOME: join(tmp, 'home'), LYCAO_ROOT: root, DUGOUT_ROOT: root, LYCAO_LANG: 'ko', LOG: join(tmp, 'calls.jsonl'), DUGOUT_CLAUDE_DIR: join(tmp, 'claude'), DUGOUT_CODEX_DIR: join(tmp, 'codex'), DUGOUT_ORCA: '/nonexistent', DUGOUT_TMUX: '/nonexistent' });
delete process.env.AI_DEBATE_ROOT;
// 받은 말과 이어서 켰는지(--resume)를 적고 답한다. #서버 = 뒤에서 도는 명령이 생긴다, #오래 = 답하지 않고 계속 일한다
writeFileSync(join(bin, 'claude'), `#!/usr/bin/env node
const fs = require('fs'), args = process.argv.slice(2), out = o => console.log(JSON.stringify(o));
if (args[args.indexOf('--output-format') + 1] === 'json') { fs.readFileSync(0); console.log(JSON.stringify({ result: '', session_id: 'SUM', usage: {} })); process.exit(0); }
require('readline').createInterface({ input: process.stdin }).on('line', l => {
  const e = JSON.parse(l); if (e.type === 'control_request') return out({ type: 'control_response', response: { subtype: 'success', request_id: e.request_id } });
  if (e.type !== 'user') return; const p = e.message.content[0].text;
  fs.appendFileSync(process.env.LOG, JSON.stringify({ say: p, resume: args.includes('--resume') }) + '\\n'); out({ type: 'system', subtype: 'init', session_id: 'S1' }); out({ ...e, isReplay: true });
  if (p.includes('#서버')) out({ type: 'system', subtype: 'background_tasks_changed', tasks: [{ task_id: 'b1', task_type: 'local_bash', description: '개발 서버', start_time: 5 }] });
  if (p.includes('#오래')) return;
  out({ type: 'assistant', message: { model: 'claude-fake-1', content: [{ type: 'text', text: '답' }] } }); out({ type: 'result', subtype: 'success', result: '답', session_id: 'S1', usage: { input_tokens: 10, output_tokens: 3 } });
}).on('close', () => process.exit(0));
`, { mode: 0o755 });
const { createRoom, loadHistory, loadState, postToInbox, isBusy, lockHolder } = await import('../lib/room.mjs'), { codeSince, releaseOld, stampOf } = await import('../lib/code-stamp.mjs');
const calls = () => existsSync(process.env.LOG) ? readFileSync(process.env.LOG, 'utf8').trim().split('\n').map(l => JSON.parse(l)) : [], runners = [];
test.after(() => { for (const p of runners) p.kill('SIGKILL'); rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
const until = async (ok, what) => { for (const end = Date.now() + 10_000; Date.now() < end;) { if (ok()) return; await new Promise(r => setTimeout(r, 25)); } throw new Error(`기다리다 지침: ${what}`); };
const answers = dir => loadHistory(dir).filter(e => e.kind === 'ai').length, start = dir => { const p = spawn(process.execPath, [join(HERE, 'debate.mjs'), '--room', dir], { env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, LYCAO_LIVE_IDLE: '60000' }, stdio: 'ignore' }); runners.push(p); return p; };
const chat = async (id, text, done) => { const dir = join(root, id); mkdirSync(join(tmp, id)); createRoom(dir, { title: id, cwd: join(tmp, id), with: 'claude', mode: 'solo', timeout: 60 }); postToInbox(dir, text); start(dir); await until(() => done(dir), id); return dir; };

test('쉬는 채팅만 끝내고, 다음 메시지는 앞 대화를 이어서 새로 켠다. 작업 중이거나 뒤에서 명령이 도는 채팅은 그대로 둔다', async () => {
  const idle = d => answers(d) === 1 && lockHolder(d) && !isBusy(d), rest = await chat('rest', '하나', idle), task = await chat('task', '#서버', d => idle(d) && loadState(d).tasks?.length), work = await chat('work', '#오래', d => loadState(d)?.status === 'running' && calls().some(c => c.say.includes('#오래')));
  assert.equal(await releaseOld(Date.now() - 600_000), 0); // 새 코드로 켜진 것은 건드리지 않는다
  assert.equal(await releaseOld(Date.now() + 1000), 1); assert.equal(lockHolder(rest), null); assert.ok(lockHolder(task)); assert.ok(lockHolder(work));
  assert.equal(loadHistory(rest).filter(e => e.kind === 'system' && e.event !== 'open').length, 0, '중단했다는 기록이 남지 않는다');
  postToInbox(rest, '둘'); start(rest); await until(() => answers(rest) === 2, '이어서'); assert.equal(calls().find(c => c.say.includes('둘')).resume, true);
});

test('코드가 바뀐 때만 시각을 새로 적고, 서버를 다시 켜기만 하면 그대로다. 화면만 바뀐 것은 세지 않는다', () => {
  assert.equal(codeSince('a', 1000), 1000); assert.equal(codeSince('a', 2000), 1000); assert.equal(codeSince('b', 3000), 3000); assert.equal(codeSince('b', 4000), 3000);
  const app = join(tmp, 'app'); for (const f of ['debate.mjs', 'lib', 'adapters', 'locales']) cpSync(join(HERE, f), join(app, f), { recursive: true });
  const was = stampOf(app); assert.equal(was, stampOf(HERE)); mkdirSync(join(app, 'ui')); writeFileSync(join(app, 'ui', 'x.js'), '1'); assert.equal(stampOf(app), was);
  writeFileSync(join(app, 'lib', 'visuals.mjs'), '// 새 코드\n'); assert.notEqual(stampOf(app), was);
});
