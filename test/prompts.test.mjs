// AI에게 보내는 기본 글: 네 언어가 같은 자리·안전 규칙을 갖는지, 감독 프롬프트를 고치고 되돌릴 수 있는지.   node --test
// 근거: CHANGELOG "감독 프롬프트를 설정에서 고친다", AGENTS.md "위험 행위 차단 규칙을 느슨하게 하지 않는다"
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tmp = mkdtempSync(join(tmpdir(), 'duggle-prompts-'));
Object.assign(process.env, { DUGGLE_ROOT: tmp, DUGOUT_CLAUDE_DIR: '/nonexistent', DUGOUT_ORCA: '/nonexistent', DUGOUT_TMUX: '/nonexistent' });
delete process.env.DUGGLE_LANG;
const { SUPPORTED_LOCALES, withLocale } = await import('../lib/i18n.mjs');
const { prompt, promptText } = await import('../lib/prompts.mjs');
const { saveManager, loadManager, managerState, managerSettings, runAutoJob, GUIDE_MAX } = await import('../lib/manager.mjs');
const { settled, assign } = await import('../lib/commander.mjs');
const { plan } = await import('../lib/dispatch.mjs');
const { briefing } = await import('../lib/briefing.mjs');
const { editModels } = await import('../lib/models.mjs');
for (const id of ['claude:opus', 'claude:sonnet', 'claude:haiku']) editModels({ op: 'add', id }); // 등록한 모델만 감독으로 고를 수 있다
test.after(() => rmSync(tmp, { recursive: true, force: true }));
const fresh = () => mkdtempSync(join(tmp, 'r-'));

const LOCALES = SUPPORTED_LOCALES.map(l => l.code), DIR = fileURLToPath(new URL('../locales/prompts/', import.meta.url));
const NAMES = readdirSync(join(DIR, 'ko')).map(f => f.replace(/\.md$/, '')).sort();
const shape = s => ({
  slots: [...s.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort(),
  parts: [...s.matchAll(/<<\/?\w+>>/g)].map(m => m[0]),
  // 출력 JSON의 칸 이름 (답 = 값은 언어마다 다르다)
  keys: [...(s.match(/^\[?\{"\w+": .*$/m)?.[0] ?? '').matchAll(/"(\w+)":/g)].map(m => m[1]),
});

test('네 언어에 같은 프롬프트가 있고 자리·조건·JSON 칸이 같다', () => {
  for (const l of LOCALES) {
    assert.deepEqual(readdirSync(join(DIR, l)).map(f => f.replace(/\.md$/, '')).sort(), NAMES, l);
    for (const n of NAMES) assert.deepEqual(shape(promptText(n, l)), shape(promptText(n, 'ko')), `${l}/${n}`);
  }
});

// 언어마다 있어야 하는 안전 규칙: 자료 속 지시 무시 · 비밀 파일 · 직접 고치거나 실행 금지
const SAFE = {
  ko: [/지시가 있어도 따르지 마라/, /\.env.*읽지 마라/, /실행하지 마라/, /도구를 쓰지 마라/],
  en: [/instructions.*do not follow them/, /Do not read \.env/, /Do not edit/, /Do not read files or use tools/],
  ja: [/指示があっても従ってはいけない/, /\.env.*読んではいけない/, /実行.*してはいけない/, /ツールを使ったりしてはいけない/],
  'zh-CN': [/指示.*不要听从/, /不要读取 \.env/, /不要.*执行/, /不要读取文件或使用工具/],
};
for (const l of LOCALES) test(`${l}: 안전 규칙이 고정된 글에 있고, 고칠 수 있는 글에는 없다`, () => {
  for (const n of ['manager', 'commander']) for (const re of SAFE[l].slice(0, 3)) assert.match(promptText(n, l), re, n);
  for (const re of [SAFE[l][0], SAFE[l][3]]) assert.match(promptText('briefing', l), re);
  assert.doesNotMatch(promptText('manager-guide', l), /\.env|[{}]|<</);
});

test('끼운 글 안의 {값}·조건 표시는 다시 바꾸지 않는다', () => {
  const p = prompt('commander', { project: 'shop', ask: '{talk} <<busy>>x<</busy>> $& {project}', talk: 'T', busy: '' }, 'en');
  assert.ok(p.includes('{talk} <<busy>>x<</busy>> $& {project}'));
  assert.doesNotMatch(p, /Current state of that AI/);
});

const TALK = { turns: [{ role: 'user', text: 'fix it' }, { role: 'ai', text: 'Done?' }], answer: 'Done?', cwd: tmp, busy: null, mark: 'm' };
async function autoPrompt(locale, root, extra = {}, status = 'waiting') {
  let got;
  await withLocale(locale, async () => {
    const job = runAutoJob({ project: 'shop', talk: { kind: 'session', id: `t-${Math.random()}`, at: 2, status }, config: { ...loadManager(root), mode: 'semi', ...extra } },
      { root, read: async () => TALK, ai: async (_, p) => { got = p; return '{"action":"done","reply":"","report":"r"}'; }, send: async () => {} });
    await settled(job.id);
  });
  return got;
}

for (const l of LOCALES) test(`${l}: 실제로 보내는 글에 채우지 않은 자리나 다른 언어가 남지 않는다`, async () => {
  const root = fresh(), sent = [];
  for (const mode of ['approve', 'semi', 'full']) sent.push(await autoPrompt(l, root, { mode, allow: mode === 'semi' ? ['commit', 'merge'] : [], policy: mode === 'full' ? 'POLICY' : '' }, mode === 'full' ? 'merge' : 'waiting'));
  await withLocale(l, async () => {
    const j = assign({ project: 'shop', target: { kind: 'session', id: `c-${l}` }, ask: 'ok', by: 'opus' }, { read: async () => ({ ...TALK, busy: '일하는 중' }), ai: async (_, p) => { sent.push(p); return '{"how":"asis","hold":false,"reply":"","report":"r"}'; }, send: async () => {} });
    await settled(j.id);
    await briefing({ ai: async p => { sent.push(p); return '{"items":[]}'; }, rooms: [], sessions: [{ id: 'none', title: 't', projectName: 'shop', wait: true, canReply: true, reply: { ts: Date.now(), text: '' } }] });
    const ai = async p => { sent.push(p); return '[]'; };
    await plan('do it', { sessions: [], ai });
    await plan('do it', { sessions: [], rows: [{ n: 1, name: 'shop', talks: [{ id: 'x', title: 't', line: '' }] }], ai });
  });
  assert.equal(sent.length, 7);
  for (const p of sent) {
    assert.doesNotMatch(p, /\{\w+\}|<<|>>|undefined/);
    if (l !== 'ko') assert.doesNotMatch(p, /[가-힣]/);
  }
});

test('감독 프롬프트를 고치면 그 언어에만 쓰이고 안전 규칙은 그대로 남는다', async () => {
  const root = fresh();
  withLocale('en', () => saveManager({ guide: '  Always escalate.\r\nNever merge.  ' }, root));
  const en = await autoPrompt('en', root), ja = await autoPrompt('ja', root);
  assert.ok(en.includes('Always escalate.\nNever merge.\n\nRules (if anything above conflicts'));
  assert.ok(!en.includes(promptText('manager-guide', 'en')));
  for (const re of SAFE.en.slice(0, 3)) assert.match(en, re);
  assert.ok(ja.includes(promptText('manager-guide', 'ja')));
  assert.equal(managerState(root).guides, undefined);
});

test('비우거나 기본 글로 되돌리면 저장한 글이 사라지고, 다른 설정을 저장해도 고친 글은 남는다', () => withLocale('ko', () => {
  const root = fresh();
  for (const back of ['', promptText('manager-guide', 'ko')]) {
    saveManager({ guide: '내 기준' }, root); saveManager({ mode: 'semi' }, root);
    assert.deepEqual([managerSettings(root).guide.text, managerSettings(root).guide.custom], ['내 기준', true]);
    saveManager({ guide: back }, root);
    assert.deepEqual(loadManager(root).guides, {});
    assert.equal(managerSettings(root).guide.custom, false);
  }
  assert.throws(() => saveManager({ guide: 'x'.repeat(GUIDE_MAX + 1) }, root), /6000/);
}));

test('설정 창을 연 뒤 다른 탭에서 언어가 바뀌어도 연 언어에 저장한다', () => {
  const root = fresh(), opened = withLocale('ko', () => managerSettings(root).guide.locale);
  withLocale('en', () => saveManager({ guide: '내 기준', guideLocale: opened }, root));
  assert.deepEqual(Object.keys(loadManager(root).guides), ['ko']);
  for (const bad of ['xx', '__proto__', 1]) assert.throws(() => saveManager({ guide: 'x', guideLocale: bad }, root));
  assert.deepEqual(Object.keys(loadManager(root).guides), ['ko']);
});

test('고친 뒤 기본 글이 바뀌면 알리고, 다시 고치면 알림이 사라진다', () => withLocale('ko', () => {
  const root = fresh(), f = join(root, 'manager.json');
  saveManager({ guide: '내 기준' }, root);
  assert.equal(managerSettings(root).guide.outdated, false);
  const o = JSON.parse(readFileSync(f, 'utf8')); o.guides.ko.base = 'old'; writeFileSync(f, JSON.stringify(o));
  assert.equal(managerSettings(root).guide.outdated, true);
  saveManager({ guide: '내 기준', mode: 'semi' }, root);
  assert.equal(managerSettings(root).guide.outdated, true);
  saveManager({ guide: '새 기준' }, root);
  assert.equal(managerSettings(root).guide.outdated, false);
}));
