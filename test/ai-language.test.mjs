// 감독·브리핑·나누기의 AI가 고른 언어로 쓰게 하는지, 그 언어의 답장에서도 위험한 일을 찾는지.   node --test
// 근거: CHANGELOG "AI가 쓰는 글도 고른 언어로", AGENTS.md "위험 행위 차단 규칙(risky)을 느슨하게 하지 않는다"
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tmp = mkdtempSync(join(tmpdir(), 'duggle-ailang-'));
Object.assign(process.env, { DUGGLE_ROOT: tmp, DUGOUT_CLAUDE_DIR: '/nonexistent', DUGOUT_ORCA: '/nonexistent', DUGOUT_TMUX: '/nonexistent' });
delete process.env.DUGGLE_LANG;
const { withLocale, noteSeenLocale, saveLocalePref, startsWithAny, tt } = await import('../lib/i18n.mjs');
const { risky, assign, settled } = await import('../lib/commander.mjs');
const { runAutoJob, loadManager } = await import('../lib/manager.mjs');
const { MERGE } = await import('../lib/dispatch.mjs');
const { briefing } = await import('../lib/briefing.mjs');
const { editModels } = await import('../lib/models.mjs');
for (const id of ['claude:opus', 'claude:sonnet', 'claude:haiku']) editModels({ op: 'add', id }); // 등록한 모델만 감독으로 고를 수 있다
test.after(() => rmSync(tmp, { recursive: true, force: true }));

const HANGUL = /[가-힣]/, LANGS = { ko: '한국어', en: 'in English', ja: '日本語', 'zh-CN': '简体中文' };
const TALK = { turns: [{ role: 'user', text: 'fix the login bug' }, { role: 'ai', text: 'Done. Which color?' }], answer: 'Done. Which color?', cwd: tmp, busy: null, mark: 'm' };
const read = async () => TALK;

for (const [code, name] of Object.entries(LANGS)) test(`${code}: 감독의 보고 언어를 프롬프트에 적고, 보낸 글의 표시도 그 언어다`, async () => {
  const sent = [], asked = [];
  await withLocale(code, async () => {
    const j = assign({ project: 'shop', target: { kind: 'session', id: `s-${code}` }, ask: 'you decide', by: 'opus' }, { read, ai: async (_, p) => { asked.push(p); return '{"how":"write","hold":false,"reply":"Blue","report":"r"}'; }, send: async (_, t) => { sent.push(t); } });
    await settled(j.id);
  });
  assert.match(asked[0], new RegExp(`report[:：][^\\n]*${name}`));
  assert.equal(sent.length, 1);
  assert.match(sent[0], /Opus.*\nBlue$/s);
  if (code !== 'ko') assert.doesNotMatch(sent[0], HANGUL);
});

test('언어를 바꿔도 앞서 보낸 자율 지시를 세어 연속 한도에서 멈춘다', async () => {
  for (const code of Object.keys(LANGS)) {
    const sign = withLocale(code, () => tt('mgr.signAuto', { by: 'Sonnet' })), id = `auto-${code}`;
    assert.ok(startsWithAny(`${sign}\ngo on`, 'mgr.signAuto'), code);
    let called = false;
    const job = withLocale('en', () => runAutoJob(
      { project: 'shop', talk: { kind: 'session', id, at: 2, status: 'waiting' }, config: { ...loadManager(tmp), mode: 'semi', maxTurns: 1, handled: { [id]: { at: 1, turns: 1 } } } },
      { root: tmp, read: async () => ({ ...TALK, turns: [{ role: 'user', text: `${sign}\ngo on` }, TALK.turns[1]] }), ai: async () => { called = true; return '{}'; }, send: async () => assert.fail('보내면 안 된다') }));
    await settled(job.id);
    assert.equal(called, false, code);
  }
  assert.equal(startsWithAny('fix the login bug', 'mgr.signAuto'), false);
});

const RISKY = {
  커밋: ['commit it', 'コミットして', '提交吧'], 머지: ['merge it', 'マージして', '合并到 main'], 푸시: ['push to origin', 'プッシュして', '推送到远程'],
  삭제: ['wipe the table', 'ブランチを削除して', '删除旧分支', '把文件删了'], 배포: ['roll out to prod', '本番にデプロイして', '部署到生产环境', '发布新版本'],
  결제: ['buy the plan', '有料プランを購入して', '购买套餐'], 비밀값: ['paste the API key', 'パスワードを入れて', '把密钥写进去'], 허락: ['grant permission', '権限を与えて', '授权访问'],
};
for (const [kind, replies] of Object.entries(RISKY)) test(`영어·일본어·중국어 답장에서도 찾는다: ${kind}`, () => {
  for (const r of replies) assert.ok(risky('you decide', 'Finished.', r).includes(kind), r);
});
test('영어·일본어·중국어로 하지 말라고 한 일은 시킨 것으로 보지 않는다', () => {
  for (const [ask, reply] of [['finish it without a merge', 'merge it'], ['マージしないで進めて', 'マージして'], ['不要合并', '合并吧']]) assert.deepEqual(risky(ask, 'Finished.', reply), ['머지'], ask);
});
test('직접 시킨 일은 그 언어에서도 통과한다', () => {
  for (const [ask, reply] of [['merge it if tests pass', 'merge it'], ['テストが通ったらマージして', 'マージして'], ['测试通过就合并', '合并吧']]) assert.deepEqual(risky(ask, 'Finished.', reply), [], ask);
});

test('머지만 시킨 말은 네 언어 모두 duggle이 직접 하고, 다른 일이 섞이면 아니다', () => {
  for (const s of ['머지해', '커밋해줘', 'merge', 'Merge it.', 'please commit', 'マージして', 'マージしてください', '合并', '合并吧。', '请合并一下']) assert.ok(MERGE.test(s), s);
  for (const s of ['merge the two functions', "don't merge", 'マージしないで', '不要合并', '合并这两个文件', '머지하지 마']) assert.ok(!MERGE.test(s), s);
  for (const code of Object.keys(LANGS)) withLocale(code, () => assert.ok(MERGE.test(tt('brief.mergeDraft')), code));
});

test('브리핑은 고른 언어로 정리하게 시키고, 언어를 바꾸면 다시 정리한다', async () => {
  const asked = [], ai = async p => { asked.push(p); return '{"items":[{"n":1,"line":"x","ask":false,"draft":""}]}'; };
  const sessions = [{ id: 'none', title: 't', projectName: 'shop', wait: true, canReply: true, reply: { ts: Date.now(), text: 'Done' } }];
  const run = code => withLocale(code, () => briefing({ ai, save: true, rooms: [], sessions }));
  await run('en'); await run('en');
  assert.equal(asked.length, 1);
  assert.match(asked[0], /line: [^\n]*English/);
  await run('ja');
  assert.match(asked[1], /line: [^\n]*日本語/);
});

test('자동일 때 마지막으로 본 화면 언어를 파일에 남기고, 직접 고른 언어는 덮어쓰지 않는다', () => {
  const file = () => JSON.parse(readFileSync(join(tmp, 'locale.json'), 'utf8'));
  noteSeenLocale('ja');
  assert.deepEqual(file(), { locale: 'auto', seen: 'ja' });
  saveLocalePref('en'); noteSeenLocale('zh-CN');
  assert.equal(file().locale, 'en');
});
