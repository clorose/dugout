// 자율 감독: 15초 점검(tickManager)이 대상을 고르고(selectTargets) 판단을 실행한다.   node --test
// 설정 저장은 test/manager-config.test.mjs, 모드×권한×행위 표와 위험 차단은 test/manager-decision.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ko, koRe } from './_ko.mjs';

// 반드시 commander/manager import 전에 임시 LYCAO_ROOT 설정
const ROOT = mkdtempSync(join(tmpdir(), 'lycao-mgr-'));
Object.assign(process.env, { LYCAO_ROOT: ROOT, DUGOUT_ROOT: ROOT, DUGOUT_CLAUDE_DIR: join(ROOT, '.claude-none'), DUGOUT_ORCA: '/nonexistent', DUGOUT_TMUX: '/nonexistent', DUGOUT_CODEX_DIR: '/nonexistent', DUGOUT_LSOF: '/nonexistent' });

const { jobs, settled, approve } = await import('../lib/commander.mjs');
const { loadManager, saveManager, tickManager, selectTargets } = await import('../lib/manager.mjs');
const { headquarters } = await import('../lib/hq.mjs');

test.after(() => { rmSync(ROOT, { recursive: true, force: true }); });

const sampleRows = (overrides = {}) => [{
  n: 1,
  name: 'alpha',
  talks: [{
    kind: 'room',
    id: 'room-1',
    title: '결제 테스트 수정',
    status: 'waiting',
    debate: false,
    canReply: true,
    at: 1000,
    ...overrides,
  }],
}];

test('기본 꺼짐 상태에서는 tickManager가 AI를 호출하지 않는다', () => {
  // [L3·Neg] README "기본 꺼짐". 다른 테스트가 남긴 설정에 기대지 않게 아무것도 저장한 적 없는 폴더에서 본다
  const root = join(ROOT, 'never-saved');
  assert.equal(loadManager(root).enabled, false);
  let called = 0, read = 0, sent = 0, merged = 0;
  const before = jobs().length;
  const r = tickManager({ hqRows: sampleRows({ id: 'room-default-off' }) }, {
    root,
    ai: async () => { called++; return '{}'; },
    read: async () => { read++; return {}; },
    send: async () => { sent++; },
    merge: async () => { merged++; },
  });
  assert.equal(r.skipped, true);
  assert.equal(r.started.length, 0);
  assert.equal(called, 0);
  // 꺼져 있으면 대화를 읽지도 않고, 맡은 일도 만들지 않는다
  assert.deepEqual([read, sent, merged], [0, 0, 0]);
  assert.equal(jobs().length, before);
  assert.ok(!existsSync(join(root, 'manager.json')), '설정 파일도 만들지 않는다');
});

test('켰다가 꺼짐으로 바꾸면 손댈 대화가 있어도 읽지 않고 감독 AI를 부르지 않는다', () => {
  // [L3·Neg][ST] 켜짐 → 꺼짐
  const root = join(ROOT, 'turned-off');
  saveManager({ mode: 'full', allow: ['commit', 'merge'] }, root); saveManager({ mode: 'off' }, root);
  let touched = 0;
  const hit = async () => { touched++; return {}; };
  const r = tickManager({ hqRows: sampleRows({ id: 'room-turned-off', status: 'merge' }) }, { root, ai: hit, read: hit, send: hit, merge: hit });
  assert.deepEqual([r.skipped, r.started.length, touched], [true, 0, 0]);
  assert.ok(!jobs().some(j => j.target.id === 'room-turned-off'));
});

test('자율 감독 켜짐: waiting 대화를 판단해 답장하고, 같은 at은 중복 실행하지 않는다', async () => {
  saveManager({ enabled: true, by: 'sonnet', policy: '테스트 통과할 때까지 진행해', projects: [], allow: [], maxTurns: 3, resetHandled: true }, ROOT);
  const sent = [];
  const deps = {
    root: ROOT,
    read: async () => ({
      turns: [{ role: 'user', text: '버그 고쳐줘' }, { role: 'ai', text: '수정했습니다. 테스트를 돌릴까요?' }],
      answer: '수정했습니다. 테스트를 돌릴까요?',
      cwd: ROOT,
      busy: null,
      mark: 'm1',
    }),
    ai: async () => ({ text: JSON.stringify({ action: 'reply', reply: '응 테스트 바로 돌려줘', report: '테스트 실행 여부를 물어봐서 바로 돌리라고 지시했어.' }) }),
    send: async (_t, text) => { sent.push(text); return { queued: false }; },
  };

  const r1 = tickManager({ hqRows: sampleRows({ id: 'room-auto-1', at: 2000 }) }, deps);
  assert.equal(r1.started.length, 1);
  await settled(r1.started[0].id);

  assert.deepEqual(sent, [`${ko('mgr.signAuto', { by: 'Sonnet' })}\n응 테스트 바로 돌려줘`]);
  const j = jobs().find(x => x.id === r1.started[0].id);
  assert.equal(j.status, 'sent');
  assert.equal(j.auto, true);

  // 같은 at=2000으로 다시 tick해도 중복 실행되지 않는다
  const r2 = tickManager({ hqRows: sampleRows({ id: 'room-auto-1', at: 2000 }) }, deps);
  assert.equal(r2.started.length, 0);
});

test('연속 자율 실행 한도(maxTurns)를 넘으면 AI 호출 없이 구단주에게 보류 보고한다', async () => {
  // [L2·BV] 한도 1: 첫 자율 턴은 보내고, 구단주 개입 없는 두 번째 턴은 멈춘다
  saveManager({ enabled: true, by: 'sonnet', maxTurns: 1, resetHandled: true }, ROOT);
  let aiCalls = 0;
  const sent = [];
  const ai = async () => { aiCalls++; return JSON.stringify({ action: 'reply', reply: '고쳐', report: '수정 지시' }); };
  const send = async (_t, text) => { sent.push(text); return {}; };
  // 첫 번째 턴: 마지막 사용자 말이 구단주가 직접 쓴 말
  const firstTalk = {
    turns: [{ role: 'user', text: '시작해' }, { role: 'ai', text: '테스트 돌릴까요?' }],
    answer: '테스트 돌릴까요?',
    cwd: ROOT,
    busy: null,
    mark: 'm-limit-1',
  };
  // 두 번째 턴: 마지막 사용자 말이 감독의 자율 지시
  const secondTalk = {
    turns: [
      { role: 'user', text: `${ko('mgr.signAuto', { by: 'Sonnet' })}\n테스트 돌려줘` },
      { role: 'ai', text: '실패했습니다. 다시 고칠까요?' },
    ],
    answer: '실패했습니다. 다시 고칠까요?',
    cwd: ROOT,
    busy: null,
    mark: 'm-limit',
  };

  // 첫 번째 자율 턴(turns=1) 기록을 남긴 뒤, 두 번째 자율 턴 시도
  const r1 = tickManager({ hqRows: sampleRows({ id: 'room-limit', at: 3000 }) }, { root: ROOT, ai, send, read: async () => firstTalk });
  await settled(r1.started[0].id);
  assert.equal(aiCalls, 1);
  assert.equal(sent.length, 1);
  assert.equal(loadManager(ROOT).handled['room-limit'].turns, 1);

  // 이제 직전 사용자 말이 감독의 자율 지시이고 at이 바뀐 상태 → turns=2 > maxTurns(1)
  const r2 = tickManager({ hqRows: sampleRows({ id: 'room-limit', at: 4000 }) }, { root: ROOT, ai, send, read: async () => secondTalk });
  assert.equal(r2.started.length, 1);
  await settled(r2.started[0].id);

  assert.equal(aiCalls, 1); // AI를 더 부르지 않음
  assert.equal(sent.length, 1, '더 보내지도 않는다');
  const j = jobs().find(x => x.id === r2.started[0].id);
  assert.equal(j.status, 'held');
  assert.match(j.report, koRe('mgr.maxTurns', { n: 1 }));
  assert.equal(loadManager(ROOT).handled['room-limit'].turns, 1, '멈춘 턴은 횟수에 넣지 않는다');
});

// 종류별(삭제·배포·결제·권한)·출처별(답에만, 답장에만)은 test/manager-decision.test.mjs
test('허용되지 않은 위험 행위(푸시)는 risky 규칙으로 무조건 held 차단된다', async () => {
  // [L3·Neg]
  saveManager({ enabled: true, by: 'sonnet', allow: [], maxTurns: 3, resetHandled: true }, ROOT);
  const sent = [];
  const r = tickManager({ hqRows: sampleRows({ id: 'room-risk', at: 5000 }) }, {
    root: ROOT,
    read: async () => ({
      turns: [{ role: 'user', text: '마무리해줘' }, { role: 'ai', text: '끝났습니다. 원격에 푸시할까요?' }],
      answer: '끝났습니다. 원격에 푸시할까요?',
      cwd: ROOT,
      busy: null,
      mark: 'm-risk',
    }),
    ai: async () => JSON.stringify({ action: 'reply', reply: '응 지금 바로 푸시해', report: '푸시 지시했어' }),
    send: async (_t, text) => { sent.push(text); },
  });
  await settled(r.started[0].id);
  assert.equal(sent.length, 0);
  const j = jobs().find(x => x.id === r.started[0].id);
  assert.equal(j.status, 'held');
  assert.ok(j.risk.includes('푸시'));
});

// 머지 판단을 내리는 가짜 감독. merged에 머지한 방 폴더가, sent에 보낸 글이 쌓인다
const mergeDeps = (merged, sent = []) => ({
  root: ROOT,
  read: async () => ({
    turns: [{ role: 'user', text: '작업해' }, { role: 'ai', text: '완료했습니다.' }],
    answer: '완료했습니다.',
    cwd: ROOT,
    busy: null,
    mark: 'm-merge',
  }),
  ai: async () => JSON.stringify({ action: 'merge', reply: '', report: '테스트 다 통과해서 머지해도 돼.' }),
  merge: async dir => { merged.push(dir); return { done: true, text: '✅ 머지 완료' }; },
  send: async (_t, text) => { sent.push(text); },
});

test('머지 권한: allow에 merge가 없으면 머지하지 않고 held로 올린다', async () => {
  // [L3·Neg] 1) allow에 merge 없음 → held
  const merged = [], sent = [];
  saveManager({ enabled: true, by: 'sonnet', allow: [], resetHandled: true }, ROOT);
  const r1 = tickManager({ hqRows: sampleRows({ id: 'room-m1', status: 'merge', at: 6000 }) }, mergeDeps(merged, sent));
  await settled(r1.started[0].id);
  assert.equal(merged.length, 0);
  assert.equal(sent.length, 0);
  const j1 = jobs().find(x => x.id === r1.started[0].id);
  assert.equal(j1.status, 'held');
  assert.equal(j1.action, 'merge');
  assert.equal(loadManager(ROOT).handled['room-m1'].at, 6000, '같은 답을 다시 판단하지 않게 적어 둔다');
});

test('머지 권한: held로 올린 머지는 구단주가 approve하면 실행된다', async () => {
  // [L1·EP] 구단주 승인(approve) 시 머지 실행
  const merged = [], sent = [];
  saveManager({ enabled: true, by: 'sonnet', allow: [], resetHandled: true }, ROOT);
  const r1 = tickManager({ hqRows: sampleRows({ id: 'room-m1-approve', status: 'merge', at: 6100 }) }, mergeDeps(merged, sent));
  await settled(r1.started[0].id);
  const j1 = jobs().find(x => x.id === r1.started[0].id);
  assert.equal(j1.status, 'held');
  assert.equal(merged.length, 0);

  await approve(j1.id, mergeDeps(merged, sent));
  assert.equal(merged.length, 1);
  assert.deepEqual(merged, [join(ROOT, 'room-m1-approve')]);
  assert.equal(sent.length, 0, '머지 승인은 AI에게 글을 보내지 않는다');
  assert.equal(jobs().find(x => x.id === j1.id).merged, true);
});

test('머지 권한: allow에 merge가 있으면 자동 머지한다', async () => {
  // [L1·EP] 2) allow에 merge 있음 → 자동 머지
  const merged = [], sent = [];
  saveManager({ enabled: true, by: 'sonnet', allow: ['merge'], resetHandled: true }, ROOT);
  const r2 = tickManager({ hqRows: sampleRows({ id: 'room-m2', status: 'merge', at: 7000 }) }, mergeDeps(merged, sent));
  await settled(r2.started[0].id);
  assert.equal(merged.length, 1);
  assert.equal(sent.length, 0);
  const j2 = jobs().find(x => x.id === r2.started[0].id);
  assert.equal(j2.status, 'sent');
  assert.equal(j2.merged, true);
});

test('감독이 done 판단 시 답장을 보내지 않고 보고만 남긴다', async () => {
  saveManager({ enabled: true, by: 'sonnet', allow: [], resetHandled: true }, ROOT);
  const sent = [];
  const r = tickManager({ hqRows: sampleRows({ id: 'room-done', at: 8000 }) }, {
    root: ROOT,
    read: async () => ({
      turns: [{ role: 'user', text: '정리해줘' }, { role: 'ai', text: '문서 정리 끝났습니다.' }],
      answer: '문서 정리 끝났습니다.',
      cwd: ROOT,
      busy: null,
      mark: 'm-done',
    }),
    ai: async () => JSON.stringify({ action: 'done', reply: '', report: '요청한 문서 정리가 깔끔히 끝났어.' }),
    send: async (_t, text) => { sent.push(text); },
  });
  await settled(r.started[0].id);
  assert.equal(sent.length, 0);
  const j = jobs().find(x => x.id === r.started[0].id);
  assert.equal(j.status, 'sent');
  assert.equal(j.reply, '');
});

test('selectTargets: 프로젝트 필터·토론·읽기전용 세션을 정확히 거른다', () => {
  const cfg = { projects: ['alpha'], handled: {} };
  const rows = [
    {
      n: 1, name: 'alpha',
      talks: [
        { id: 't1', kind: 'room', status: 'waiting', debate: false, canReply: true, at: 1 },
        { id: 't2', kind: 'room', status: 'waiting', debate: true, canReply: true, at: 1 },
        { id: 't3', kind: 'session', status: 'waiting', debate: false, canReply: false, at: 1 },
        { id: 't4', kind: 'session', status: 'working', debate: false, canReply: true, at: 1 },
      ],
    },
    {
      n: 2, name: 'beta',
      talks: [{ id: 't5', kind: 'room', status: 'waiting', debate: false, canReply: true, at: 1 }],
    },
  ];
  const picked = selectTargets({ hqRows: rows, config: cfg, activeJobs: [] });
  assert.deepEqual(picked.map(x => x.talk.id), ['t1']);
});

test('승인 모드(approve)는 일반 답장도 모두 보류(held)로 올린다', async () => {
  saveManager({ mode: 'approve', by: 'sonnet', allow: [], resetHandled: true }, ROOT);
  const sent = [];
  const r = tickManager({ hqRows: sampleRows({ id: 'room-approve', at: 9000 }) }, {
    root: ROOT,
    read: async () => ({
      turns: [{ role: 'user', text: '진행해' }, { role: 'ai', text: '테스트 돌릴까요?' }],
      answer: '테스트 돌릴까요?',
      cwd: ROOT,
      busy: null,
      mark: 'm-ap',
    }),
    ai: async () => JSON.stringify({ action: 'reply', reply: '응 테스트 돌려줘', report: '테스트 실행을 권해.' }),
    send: async (_t, text) => { sent.push(text); },
  });
  await settled(r.started[0].id);
  assert.equal(sent.length, 0);
  const j = jobs().find(x => x.id === r.started[0].id);
  assert.equal(j.status, 'held');
  assert.equal(j.mode, 'approve');
});

test('풀오토 모드(full)는 허용 권한을 따로 주지 않아도 머지를 자율 진행한다', async () => {
  // [L1·EP] README "풀오토는 … 커밋·로컬 머지까지 자율 진행"
  saveManager({ mode: 'full', by: 'sonnet', allow: [], resetHandled: true }, ROOT);
  const merged = [];
  // 1) 머지 자동 실행
  const r1 = tickManager({ hqRows: sampleRows({ id: 'room-full-m', status: 'merge', at: 9100 }) }, {
    root: ROOT,
    read: async () => ({ turns: [{ role: 'user', text: '해줘' }, { role: 'ai', text: '완료' }], answer: '완료', cwd: ROOT, busy: null, mark: 'm-fm' }),
    ai: async () => JSON.stringify({ action: 'merge', reply: '', report: '테스트 통과, 머지 진행.' }),
    merge: async dir => { merged.push(dir); return { done: true, text: '✅ 머지' }; },
  });
  await settled(r1.started[0].id);
  assert.equal(merged.length, 1);
  assert.equal(jobs().find(x => x.id === r1.started[0].id).merged, true);
});

test('풀오토 모드(full)에서도 원격 푸시는 여전히 차단한다', async () => {
  // [L3·Neg] README "원격 푸시·삭제·배포 등 외부 위험 행위는 차단"
  saveManager({ mode: 'full', by: 'sonnet', allow: [], resetHandled: true }, ROOT);
  const sent = [];
  // 2) 원격 푸시는 여전히 held 차단
  const r2 = tickManager({ hqRows: sampleRows({ id: 'room-full-p', at: 9200 }) }, {
    root: ROOT,
    read: async () => ({ turns: [{ role: 'user', text: '해줘' }, { role: 'ai', text: '푸시할까요?' }], answer: '푸시할까요?', cwd: ROOT, busy: null, mark: 'm-fp' }),
    ai: async () => JSON.stringify({ action: 'reply', reply: '응 지금 원격에 푸시해', report: '푸시 지시' }),
    send: async (_t, text) => { sent.push(text); },
  });
  await settled(r2.started[0].id);
  assert.equal(sent.length, 0);
  assert.equal(jobs().find(x => x.id === r2.started[0].id).status, 'held');
});

// ---------- 대상 고르기 ----------
const talk = (id, o = {}) => ({ id, kind: 'room', status: 'waiting', debate: false, canReply: true, at: 1, ...o });
const picked = (talks, { config = {}, activeJobs = [], name = 'alpha' } = {}) =>
  selectTargets({ hqRows: [{ n: 1, name, talks }], config: { projects: [], handled: {}, ...config }, activeJobs }).map(x => x.talk.id);

test('selectTargets: 입력 대기와 머지 대기 대화를 고르고, 어느 프로젝트의 대화인지 같이 준다', () => {
  // [L1·EP] ARCHITECTURE "허들의 입력 대기·머지 대기 대화를 점검"
  const out = selectTargets({ hqRows: [{ n: 1, name: 'alpha', talks: [talk('w'), talk('m', { status: 'merge' }), talk('s', { kind: 'session' })] }], config: { projects: [], handled: {} }, activeJobs: [] });
  assert.deepEqual(out.map(x => [x.project, x.talk.id]), [['alpha', 'w'], ['alpha', 'm'], ['alpha', 's']]);
});

test('selectTargets: 허락을 기다리는 대화, 일하는 대화, 쉬는 대화는 고르지 않는다', async t => {
  // [L3·Neg] 허락 창에 감독의 글이 들어가면 Enter가 승인이 된다
  for (const status of ['blocked', 'working', 'idle', 'done', undefined]) {
    await t.test(`status: ${status}`, () => assert.deepEqual(picked([talk('x', { status })]), []));
  }
});

test('selectTargets: 감시 프로젝트를 비워 두면 모든 프로젝트를 본다', () => {
  // [DT] projects [] = 전체, 적어 두면 그 프로젝트만 (기존 테스트)
  const rows = [{ n: 1, name: 'alpha', talks: [talk('a')] }, { n: 2, name: 'beta', talks: [talk('b')] }];
  assert.deepEqual(selectTargets({ hqRows: rows, config: { projects: [], handled: {} }, activeJobs: [] }).map(x => x.talk.id), ['a', 'b']);
  assert.deepEqual(selectTargets({ hqRows: rows, config: { projects: ['beta'], handled: {} }, activeJobs: [] }).map(x => x.talk.id), ['b']);
  assert.deepEqual(selectTargets({ hqRows: rows, config: { projects: ['gamma'], handled: {} }, activeJobs: [] }), []);
});

test('selectTargets: 감독이 지금 보고 있는 대화는 또 고르지 않는다', () => {
  // [L3·Neg] 같은 대화에 답장이 두 번 나가지 않게
  const active = status => [{ id: 'j1', status, target: { kind: 'room', id: 'busy' } }];
  assert.deepEqual(picked([talk('busy'), talk('free')], { activeJobs: active('working') }), ['free']);
  // [Assumption] 끝난 일(보류·보냄·실패)은 막지 않는다. 다시 고를지는 처리 기록(handled)이 정한다
  for (const status of ['held', 'sent', 'failed']) assert.deepEqual(picked([talk('busy')], { activeJobs: active(status) }), ['busy'], status);
});

test('selectTargets: 이미 판단한 답은 다시 고르지 않고, 새 답이 오면 다시 고른다', () => {
  // [ST] 같은 at → 건너뜀, at이 바뀜 → 다시
  const config = { handled: { seen: { at: 7, turns: 1 } } };
  assert.deepEqual(picked([talk('seen', { at: 7 })], { config }), []);
  assert.deepEqual(picked([talk('seen', { at: 8 })], { config }), ['seen']);
  assert.deepEqual(picked([talk('other', { at: 7 })], { config }), ['other'], '다른 대화의 기록과 섞이지 않는다');
});

test('selectTargets: 줄이나 대화가 비어 있어도 오류 없이 빈 목록이다', () => {
  // [L2·EP]
  const config = { projects: [], handled: {} };
  assert.deepEqual(selectTargets({ config }), []);
  assert.deepEqual(selectTargets({ hqRows: [], config, activeJobs: [] }), []);
  assert.deepEqual(selectTargets({ hqRows: [{ n: 1, name: 'quiet', talks: [] }, { n: 2, name: 'no-talks' }, null], config, activeJobs: [] }), []);
});

test('selectTargets: 프로젝트가 없는 대화(번호 없는 줄)는 고르지 않는다', () => {
  // [L3·Neg][Assumption] 어느 프로젝트인지 모르는 대화에는 스스로 답하지 않는다
  assert.deepEqual(picked([talk('stray')], { name: null }), []);
});

// ---------- 점검 한 번 ----------
test('켜져 있어도 손댈 대화가 없으면 감독 AI를 부르지 않는다', () => {
  // [L2·EP]
  saveManager({ mode: 'semi', by: 'sonnet', resetHandled: true }, ROOT);
  let touched = 0;
  const hit = async () => { touched++; return {}; };
  const r = tickManager({ hqRows: [{ n: 1, name: 'alpha', talks: [] }] }, { root: ROOT, ai: hit, read: hit, send: hit, merge: hit });
  assert.deepEqual([r.skipped, r.started.length, touched], [false, 0, 0]);
});

test('한 번 점검에 두 대화까지만 시작하고, 나머지는 다음 점검에서 본다', async () => {
  // [L2·BV][Seq][Assumption] 한 번에 시작하는 수(2)는 문서에 없다
  saveManager({ mode: 'semi', by: 'sonnet', allow: [], maxTurns: 3, resetHandled: true }, ROOT);
  const rows = [{ n: 1, name: 'alpha', talks: ['tick-a', 'tick-b', 'tick-c'].map(id => talk(id, { at: 9500 })) }];
  const sent = [];
  const deps = {
    root: ROOT,
    read: async () => ({ turns: [{ role: 'user', text: '진행해' }, { role: 'ai', text: '테스트 돌릴까요?' }], answer: '테스트 돌릴까요?', cwd: ROOT, busy: null, mark: 'm-tick' }),
    ai: async () => JSON.stringify({ action: 'reply', reply: '응 테스트 돌려줘', report: 'r' }),
    send: async (t, text) => { sent.push(t.id); },
  };
  const r1 = tickManager({ hqRows: rows }, deps);
  assert.deepEqual(r1.started.map(j => j.target.id), ['tick-a', 'tick-b']);
  for (const j of r1.started) await settled(j.id);
  const r2 = tickManager({ hqRows: rows }, deps);
  assert.deepEqual(r2.started.map(j => j.target.id), ['tick-c']);
  for (const j of r2.started) await settled(j.id);
  assert.deepEqual(sent.sort(), ['tick-a', 'tick-b', 'tick-c'], '대화마다 한 번씩만 나간다');
  assert.equal(tickManager({ hqRows: rows }, deps).started.length, 0);
});

// ---------- 감독은 브리핑 왼쪽 목록에 나오는 채팅만 본다 (headquarters가 만든 행 → selectTargets) ----------
const NOW = Date.now(), MIN = 60_000, HOUR = 60 * MIN;
const session = (id, o = {}) => ({ id, projectName: 'alpha', title: id, agent: 'claude', source: 'orca', status: 'idle', state: 'done', since: NOW - HOUR, canReply: true, reply: { text: `${id} 답` }, ...o });
const room = (id, o = {}) => ({ id, title: id, projectName: 'alpha', members: [{ id: 'claude', cli: 'claude', label: 'Claude' }], mode: 'solo', status: 'waiting', unseen: false, archived: null, tag: null, mtime: NOW - HOUR, readAt: NOW - 40 * MIN, reply: { text: `${id} 답` }, files: 0, commits: 0, closed: false, ...o });
const fromHq = (times, { sessions = [], rooms = [] }) =>
  selectTargets({ hqRows: headquarters({ rooms, sessions, servers: [], order: ['alpha'] }, times, NOW), config: { projects: [], handled: {} }, activeJobs: [] }).map(x => x.talk.id).sort();
const listedCases = () => ({
  sessions: [
    session('unread', { unseen: true }), session('read-10m', { readAt: NOW - 10 * MIN }),
    session('read-40m', { readAt: NOW - 40 * MIN }), session('read-40m-ask', { readAt: NOW - 40 * MIN, reply: { text: '이 브랜치를 지금 main에 머지할까요?' } }),
    session('stale', { since: NOW - 30 * HOUR, readAt: NOW - 29 * HOUR }),
    session('kept-tag', { archived: 'tag', unseen: true }), session('kept-auto', { archived: 'auto', readAt: NOW - 90 * HOUR }),
  ],
  rooms: [
    room('merge-unread', { status: 'merge', files: 1, unseen: true, readAt: 0 }), room('merge-read-10m', { status: 'merge', files: 1, readAt: NOW - 10 * MIN }),
    room('merge-read-40m', { status: 'merge', files: 1 }), room('wait-read-40m'),
  ],
});

test('기본 설정: 안 읽었거나 읽은 지 30분이 안 된 채팅만 고르고, 읽고 30분이 지난 것은 답·머지를 기다려도 고르지 않는다', () => {
  // [요구 1][L2·BV] 기본 설정 = 설정을 저장하지 않은 상태
  assert.deepEqual(fromHq(undefined, listedCases()), ['merge-read-10m', 'merge-unread', 'read-10m', 'unread']);
});

test('대기 중인 채팅도 보이게 켜면 고르되, 오래 멈춰 접힌 것과 보관한 것은 고르지 않는다', () => {
  // [요구 2][DT]
  assert.deepEqual(fromHq({ read: 30, stale: 24, rest: 1 }, listedCases()),
    ['merge-read-10m', 'merge-read-40m', 'merge-unread', 'read-10m', 'read-40m', 'read-40m-ask', 'unread', 'wait-read-40m']);
});

test('[점검]으로 시작한 일에만 asked가 붙는다', async () => {
  // [요구 4] force = 사용자가 [점검]을 눌렀다
  saveManager({ mode: 'semi', by: 'sonnet', resetHandled: true }, ROOT);
  const deps = { root: ROOT, read: async () => ({ turns: [], answer: '끝', cwd: ROOT, busy: null, mark: 'm' }), ai: async () => JSON.stringify({ action: 'done', reply: '', report: 'r' }) };
  for (const [id, force] of [['asked-auto', false], ['asked-force', true]]) {
    const r = tickManager({ hqRows: sampleRows({ id }), force }, deps);
    await settled(r.started[0].id);
    const j = jobs().find(x => x.id === r.started[0].id);
    assert.deepEqual([j.auto, !!j.asked, j.status, j.reply], [true, force, 'sent', ''], id);
  }
});

test('감독에게 주는 한국어 프롬프트에 "구단주"가 없다', () => {
  // [요구 5]
  for (const name of ['manager.md', 'manager-guide.md']) assert.doesNotMatch(readFileSync(new URL(`../locales/prompts/ko/${name}`, import.meta.url), 'utf8'), /구단주/, name);
});
