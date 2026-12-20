// 자율 감독 설정: 기본 꺼짐, 4단계 모드, 허용 권한(commit·merge), 연속 한도(1~20), manager.json(0600).   node --test
// 근거: README.md "자율 감독(Manager)", ARCHITECTURE.md `lib/manager.mjs`, CHANGELOG.md [Unreleased]
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, statSync, existsSync, readdirSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tmp = mkdtempSync(join(tmpdir(), 'duggle-mgrcfg-'));
Object.assign(process.env, { DUGGLE_ROOT: join(tmp, 'root'), DUGOUT_ROOT: join(tmp, 'root'), DUGOUT_CLAUDE_DIR: join(tmp, 'claude'), DUGOUT_ORCA: '/nonexistent', DUGOUT_TMUX: '/nonexistent' });
const { loadManager, saveManager, managerState, MANAGER_MODES, ALLOW_OPTIONS } = await import('../lib/manager.mjs');
test.after(() => rmSync(tmp, { recursive: true, force: true }));

// 테스트마다 따로 쓰는 데이터 폴더 (다른 테스트가 남긴 설정에 기대지 않는다)
let seq = 0;
const fresh = () => join(tmp, `r${++seq}`);
const withFile = raw => { const root = fresh(); mkdirSync(root, { recursive: true }); writeFileSync(join(root, 'manager.json'), typeof raw === 'string' ? raw : JSON.stringify(raw)); return root; };
const file = root => join(root, 'manager.json');

test('고를 수 있는 모드는 꺼짐·승인·반오토·풀오토 넷, 허용 권한은 커밋·머지 둘뿐이다', () => {
  // [L1·EP] README "꺼짐 · 승인 · 반오토 · 풀오토 4단계", ARCHITECTURE "허용 권한(commit, merge)"
  assert.deepEqual(Object.keys(MANAGER_MODES), ['off', 'approve', 'semi', 'full']);
  assert.deepEqual(Object.values(MANAGER_MODES), ['꺼짐', '승인', '반오토', '풀오토']);
  assert.deepEqual(Object.keys(ALLOW_OPTIONS).sort(), ['commit', 'merge']);
});

test('설정 파일이 없으면 꺼짐이다', () => {
  // [L1·EP] README "기본 꺼짐"
  const root = fresh(), c = loadManager(root);
  assert.deepEqual([c.mode, c.enabled], ['off', false]);
  assert.deepEqual([c.allow, c.projects, c.policy], [[], [], ''], '허용 권한·감시 프로젝트·지침은 비어 있다');
  assert.ok(!existsSync(file(root)), '읽기만 해서는 파일을 만들지 않는다');
  // [Assumption] 기본 감독 모델 sonnet, 기본 한도 3회 (문서에는 범위 1~20만 있다)
  assert.deepEqual([c.by, c.maxTurns], ['sonnet', 3]);
});

test('설정 파일이 깨졌으면 켜짐으로 읽지 않는다', () => {
  // [L3·Neg] 깨진 파일 때문에 감독이 저절로 켜지면 안 된다
  for (const raw of ['{"mode":"full"', '', 'null', '[]', '"full"']) {
    const c = loadManager(withFile(raw));
    assert.deepEqual([c.mode, c.enabled, c.allow], ['off', false, []], `내용: ${raw || '(빈 파일)'}`);
  }
});

test('파일에 적힌 모르는 모드는 꺼짐으로 읽는다', () => {
  // [L3·Neg] 4단계 밖의 값이 켜짐이 되면 안 된다
  for (const mode of ['turbo', 'FULL', '', 0, null]) {
    const c = loadManager(withFile({ mode }));
    assert.deepEqual([c.mode, c.enabled], ['off', false], `mode: ${JSON.stringify(mode)}`);
  }
});
test('글자가 아닌 모드 값(["approve"])은 읽을 때 꺼짐이고, 저장은 거절한다', { todo: '불일치 D3: 배열 ["approve"]가 모드로 통과해 켜짐이 되고 승인 모드로도 동작하지 않는다 (lib/manager.mjs:49,84)' }, () => {
  // [L3·Neg] 승인 모드인 줄 알았는데 승인 없이 보내는 상태가 되면 안 된다
  const c = loadManager(withFile({ mode: ['approve'] }));
  assert.deepEqual([c.mode, c.enabled], ['off', false]);
  assert.throws(() => saveManager({ mode: ['approve'] }, fresh()), /모르는 감독 모드/);
});

test('모드 이름이 생기기 전의 설정은 켜짐이면 반오토, 꺼짐이면 꺼짐으로 읽는다', () => {
  // [Assumption] 문서에 없는 옛 형식(enabled만 있는 파일) 호환
  assert.equal(loadManager(withFile({ enabled: true })).mode, 'semi');
  assert.equal(loadManager(withFile({ enabled: false })).mode, 'off');
  // [Prio] mode가 있으면 enabled보다 mode를 따른다
  assert.deepEqual((({ mode, enabled }) => [mode, enabled])(loadManager(withFile({ mode: 'off', enabled: true }))), ['off', false]);
});

test('파일을 손으로 고쳐도 허용 권한에는 커밋·머지만 남고, 감독 모델은 고를 수 있는 것만 남는다', () => {
  // [L3·Neg] 푸시·삭제·배포는 허용 권한으로 줄 수 없다
  const c = loadManager(withFile({ mode: 'full', allow: ['push', 'merge', 'delete', 'deploy', 'merge', 7, null], by: 'gpt', projects: ['app', '', 3, 'app', '  '] }));
  assert.deepEqual(c.allow, ['merge']);
  assert.equal(c.by, 'sonnet');
  assert.deepEqual(c.projects, ['app']);
  assert.deepEqual(loadManager(withFile({ mode: 'semi', allow: 'merge' })).allow, [], '배열이 아닌 allow는 권한 없음');
});

test('모드 넷은 저장한 그대로 다시 읽히고, 꺼짐만 enabled가 false다', async t => {
  // [L1·EP][Inv] enabled === (mode !== 'off')
  for (const [mode, enabled] of [['off', false], ['approve', true], ['semi', true], ['full', true]]) {
    await t.test(`${mode} → enabled ${enabled}`, () => {
      const root = fresh(), saved = saveManager({ mode }, root), read = loadManager(root);
      assert.deepEqual([saved.mode, saved.enabled], [mode, enabled]);
      assert.deepEqual([read.mode, read.enabled], [mode, enabled]);
      assert.deepEqual(JSON.parse(readFileSync(file(root), 'utf8')).mode, mode, 'manager.json에 적힌다');
    });
  }
});

test('모드를 바꿔도 허용 권한은 저절로 늘지 않는다', () => {
  // [L3·Neg] 풀오토로 바꾼다고 설정의 allow가 바뀌면, 반오토로 돌아왔을 때 권한이 남는다
  const root = fresh();
  saveManager({ mode: 'semi', allow: [] }, root);
  assert.deepEqual(saveManager({ mode: 'full' }, root).allow, []);
  assert.deepEqual(saveManager({ mode: 'semi' }, root).allow, []);
});

test('모르는 모드로 저장하면 거절하고 파일을 그대로 둔다', () => {
  // [L2·EP·invalid]
  const root = fresh(); saveManager({ mode: 'approve', policy: '테스트가 통과할 때까지 진행해' }, root);
  const before = readFileSync(file(root), 'utf8');
  for (const mode of ['turbo', 'FULL', '', null, 1]) assert.throws(() => saveManager({ mode }, root), /모르는 감독 모드/, `mode: ${JSON.stringify(mode)}`);
  assert.equal(readFileSync(file(root), 'utf8'), before);
});

test('모르는 감독 모델로 저장하면 거절하고 파일을 그대로 둔다', () => {
  // [L2·EP·invalid] 실패 원인이 모드와 달라 따로 본다
  const root = fresh(); saveManager({ mode: 'semi', by: 'opus' }, root);
  const before = readFileSync(file(root), 'utf8');
  for (const by of ['gpt', '--model', '', null]) assert.throws(() => saveManager({ by, mode: 'full' }, root), /모르는 감독입니다/, `by: ${JSON.stringify(by)}`);
  assert.equal(readFileSync(file(root), 'utf8'), before, '같이 보낸 모드도 저장되지 않는다');
});

test('감독 모델은 Sonnet·Opus·Fable·Haiku·Codex 다섯 가운데 고른다', () => {
  // [L1·EP] README "모델(Sonnet, Opus, Fable, Haiku, Codex)"
  const root = fresh();
  for (const by of ['sonnet', 'opus', 'fable', 'haiku', 'codex']) assert.equal(saveManager({ by }, root).by, by);
});

// 불일치 D3: `MANAGER_MODES[x]`·`COMMANDERS[x]`·`ALLOW_OPTIONS[x]`로 검사해서 객체에 원래 있는 이름(constructor 등)이 통과한다
for (const mode of ['constructor', '__proto__', 'toString']) {
  test(`모드 "${mode}"는 4단계에 없으니 거절한다`, { todo: '불일치 D3: 4단계 밖의 값(constructor 등)이 켜짐으로 저장된다 (lib/manager.mjs:84)' }, () => {
    // [L3·Neg] README "꺼짐 · 승인 · 반오토 · 풀오토 4단계"
    const root = fresh();
    assert.throws(() => saveManager({ mode }, root), /모르는 감독 모드/);
    assert.equal(loadManager(root).enabled, false, '감독이 켜지지 않는다');
  });
}
test('감독 모델 "constructor"는 고를 수 없으니 거절한다', { todo: '불일치 D3: 고를 수 없는 감독 이름(constructor 등)이 저장된다 (lib/manager.mjs:93)' }, () => {
  // [L3·Neg]
  assert.throws(() => saveManager({ by: 'constructor' }, fresh()), /모르는 감독입니다/);
});
test('허용 권한에 "constructor"·"toString"은 남지 않는다', { todo: '불일치 D3: commit·merge가 아닌 이름(constructor 등)이 허용 권한에 남는다 (lib/manager.mjs:96)' }, () => {
  // [L3·Neg] ARCHITECTURE "허용 권한(commit, merge)"
  assert.deepEqual(saveManager({ allow: ['constructor', 'toString', 'merge'] }, fresh()).allow, ['merge']);
});

test('허용 권한으로 저장되는 것은 커밋·머지뿐이다', () => {
  // [L3·Neg] 푸시·삭제·배포·결제를 허용 권한으로 넣을 수 없다
  const root = fresh();
  assert.deepEqual(saveManager({ allow: ['push', 'merge', 'delete', 'deploy', 'payment', 'commit', 'merge'] }, root).allow, ['merge', 'commit']);
  assert.deepEqual(loadManager(root).allow, ['merge', 'commit']);
  assert.deepEqual(saveManager({ allow: 'merge' }, root).allow, [], '배열이 아니면 권한 없음');
  assert.deepEqual(saveManager({ allow: [] }, root).allow, []);
});

test('연속 자율 한도는 1~20 안에서만 저장된다', async t => {
  // [L2·BV] ARCHITECTURE "연속 자율 한도(maxTurns, 1~20)"
  for (const [input, want] of [[1, 1], [2, 2], [19, 19], [20, 20], [21, 20], [999, 20], [-5, 1]]) {
    await t.test(`${input} → ${want}`, () => { const root = fresh(); assert.equal(saveManager({ maxTurns: input }, root).maxTurns, want); assert.equal(loadManager(root).maxTurns, want); });
  }
  await t.test('어떤 값을 넣어도 1~20의 정수다', () => {
    // [Inv]
    for (const input of [0, -1, 0.4, 1.5, 20.4, 20.6, 1e9, -1e9, '7', 'abc', null, NaN, Infinity, [], {}]) {
      const n = saveManager({ maxTurns: input }, fresh()).maxTurns;
      assert.ok(Number.isInteger(n) && n >= 1 && n <= 20, `${String(input)} → ${n}`);
    }
  });
  await t.test('손으로 고친 파일의 값도 1~20 안으로 읽는다', () => {
    for (const [input, want] of [[1, 1], [20, 20], [21, 20], [-3, 1]]) assert.equal(loadManager(withFile({ mode: 'semi', maxTurns: input })).maxTurns, want, `${input}`);
  });
  await t.test('소수는 반올림하고, 숫자가 아니면 기본 3회다', () => {
    // [Assumption]
    assert.deepEqual([2.4, 2.6, 'abc', null].map(n => saveManager({ maxTurns: n }, fresh()).maxTurns), [2, 3, 3, 3]);
  });
});

test('운영 지침은 앞뒤 공백을 떼고 2000자까지만 저장한다', () => {
  // [L2·BV][Assumption] 길이 상한은 문서에 없다
  assert.equal(saveManager({ policy: '  테스트가 통과할 때까지 진행해\n' }, fresh()).policy, '테스트가 통과할 때까지 진행해');
  assert.equal(saveManager({ policy: '가'.repeat(2000) }, fresh()).policy.length, 2000);
  assert.equal(saveManager({ policy: '가'.repeat(2001) }, fresh()).policy.length, 2000);
  assert.equal(saveManager({ policy: null }, fresh()).policy, '');
});

test('감시 프로젝트는 이름만, 겹치지 않게 저장한다', () => {
  // [L2·EP·invalid]
  assert.deepEqual(saveManager({ projects: ['app', 'api', 'app', '', '  ', 3, null] }, fresh()).projects, ['app', 'api']);
  assert.deepEqual(saveManager({ projects: 'app' }, fresh()).projects, [], '배열이 아니면 전체(빈 목록)');
});

test('켜고 끄기만 보내면 꺼짐에서는 반오토로 켜지고, 이미 고른 모드는 그대로다', () => {
  // [Assumption] 모드가 생기기 전 화면이 쓰던 enabled 저장
  const root = fresh();
  assert.equal(saveManager({ enabled: true }, root).mode, 'semi');
  saveManager({ mode: 'full' }, root);
  assert.equal(saveManager({ enabled: true }, root).mode, 'full');
  assert.deepEqual((({ mode, enabled }) => [mode, enabled])(saveManager({ enabled: false }, root)), ['off', false]);
  // [Prio] mode와 enabled를 같이 보내면 mode를 따른다
  assert.deepEqual((({ mode, enabled }) => [mode, enabled])(saveManager({ mode: 'approve', enabled: false }, root)), ['approve', true]);
});

test('manager.json은 나만 읽고 쓰게(0600) 저장된다', () => {
  // [L1·EP] README "설정은 ~/.duggle/manager.json(0600)에 저장된다"
  const root = fresh();
  saveManager({ mode: 'semi' }, root);
  assert.equal(statSync(file(root)).mode & 0o777, 0o600);
  // [Inv] 느슨한 권한으로 있던 파일도 다시 저장하면 0600이다
  chmodSync(file(root), 0o644);
  saveManager({ policy: '바꿈' }, root);
  assert.equal(statSync(file(root)).mode & 0o777, 0o600);
  assert.deepEqual(readdirSync(root), ['manager.json'], '임시 파일이 남지 않는다');
});

test('데이터 폴더가 아직 없어도 저장된다', () => {
  // [L2·EP]
  const root = join(fresh(), 'deep', 'root');
  assert.equal(saveManager({ mode: 'approve' }, root).mode, 'approve');
  assert.equal(loadManager(root).mode, 'approve');
});

test('한 가지만 바꿔 저장해도 나머지 설정과 처리 기록은 그대로다', () => {
  // [Inv]
  const root = withFile({ mode: 'semi', by: 'opus', policy: '지침', projects: ['app'], allow: ['commit'], maxTurns: 5, lastTick: 1234, handled: { 'room-1': { at: 10, mark: 'm', turns: 2, ts: 99 } } });
  const next = saveManager({ policy: '새 지침' }, root);
  assert.deepEqual([next.mode, next.by, next.policy, next.projects, next.allow, next.maxTurns, next.lastTick], ['semi', 'opus', '새 지침', ['app'], ['commit'], 5, 1234]);
  assert.deepEqual(loadManager(root).handled, { 'room-1': { at: 10, mark: 'm', turns: 2, ts: 99 } });
  // 모드를 바꿔도 연속 횟수 기록은 남는다
  assert.equal(saveManager({ mode: 'full' }, root).handled['room-1'].turns, 2);
});

test('resetHandled를 보내면 처리 기록만 비운다', () => {
  // [L1·EP]
  const root = withFile({ mode: 'full', allow: ['merge'], handled: { a: { at: 1, ts: 1 }, b: { at: 2, ts: 2 } } });
  const next = saveManager({ resetHandled: true }, root);
  assert.deepEqual(next.handled, {});
  assert.deepEqual([next.mode, next.allow], ['full', ['merge']]);
});

test('처리 기록은 최근 200개 대화만 남긴다', () => {
  // [L2·BV][Assumption] 상한은 문서에 없다
  const handled = Object.fromEntries(Array.from({ length: 203 }, (_, i) => [`talk-${i}`, { at: i, ts: 1000 + i }]));
  const kept = saveManager({}, withFile({ mode: 'semi', handled })).handled;
  assert.equal(Object.keys(kept).length, 200);
  assert.deepEqual(['talk-0', 'talk-1', 'talk-2', 'talk-3', 'talk-202'].map(k => k in kept), [false, false, false, true, true], '오래된 것부터 버린다');
  const exact = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`t-${i}`, { at: i, ts: i }]));
  assert.equal(Object.keys(saveManager({}, withFile({ handled: exact })).handled).length, 200, '200개까지는 그대로');
});

test('화면에 주는 상태에는 처리 기록의 내용이 없고 개수만 있다', () => {
  // [L3·Neg] handled에는 대화 id와 지문이 들어 있다
  const root = withFile({ mode: 'approve', by: 'haiku', policy: 'p', projects: ['app'], allow: ['merge'], maxTurns: 7, handled: { 'room-secret': { at: 1, mark: 'abc', ts: 1 }, 'cc:xyz': { at: 2, ts: 2 } } });
  const s = managerState(root);
  assert.ok(!('handled' in s));
  assert.equal(s.handledCount, 2);
  assert.doesNotMatch(JSON.stringify(s), /room-secret|cc:xyz|abc/);
  assert.deepEqual([s.mode, s.enabled, s.by, s.policy, s.projects, s.allow, s.maxTurns], ['approve', true, 'haiku', 'p', ['app'], ['merge'], 7]);
  assert.equal(managerState(fresh()).handledCount, 0);
});
