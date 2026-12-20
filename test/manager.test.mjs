import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// 반드시 commander/manager import 전에 임시 DUGGLE_ROOT 설정
const ROOT = mkdtempSync(join(tmpdir(), 'duggle-mgr-'));
process.env.DUGGLE_ROOT = ROOT;

const { jobs, settled, approve } = await import('../lib/commander.mjs');
const { loadManager, saveManager, tickManager, selectTargets } = await import('../lib/manager.mjs');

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
  assert.equal(loadManager(ROOT).enabled, false);
  let called = 0;
  const r = tickManager({ hqRows: sampleRows() }, {
    root: ROOT,
    ai: async () => { called++; return '{}'; },
  });
  assert.equal(r.skipped, true);
  assert.equal(r.started.length, 0);
  assert.equal(called, 0);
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

  assert.deepEqual(sent, ['[감독(Sonnet)의 자율 지시]\n응 테스트 바로 돌려줘']);
  const j = jobs().find(x => x.id === r1.started[0].id);
  assert.equal(j.status, 'sent');
  assert.equal(j.auto, true);

  // 같은 at=2000으로 다시 tick해도 중복 실행되지 않는다
  const r2 = tickManager({ hqRows: sampleRows({ id: 'room-auto-1', at: 2000 }) }, deps);
  assert.equal(r2.started.length, 0);
});

test('연속 자율 실행 한도(maxTurns)를 넘으면 AI 호출 없이 구단주에게 보류 보고한다', async () => {
  saveManager({ enabled: true, by: 'sonnet', maxTurns: 1, resetHandled: true }, ROOT);
  let aiCalls = 0;
  const deps = {
    root: ROOT,
    read: async () => ({
      turns: [
        { role: 'user', text: '[감독(Sonnet)의 자율 지시]\n테스트 돌려줘' },
        { role: 'ai', text: '실패했습니다. 다시 고칠까요?' },
      ],
      answer: '실패했습니다. 다시 고칠까요?',
      cwd: ROOT,
      busy: null,
      mark: 'm-limit',
    }),
    ai: async () => { aiCalls++; return JSON.stringify({ action: 'reply', reply: '고쳐', report: '수정 지시' }); },
    send: async () => ({}),
  };

  // 첫 번째 자율 턴(turns=1) 기록을 남긴 뒤, 두 번째 자율 턴 시도
  const r1 = tickManager({
    hqRows: sampleRows({ id: 'room-limit', at: 3000 }),
  }, {
    ...deps,
    read: async () => ({
      turns: [{ role: 'user', text: '시작해' }, { role: 'ai', text: '테스트 돌릴까요?' }],
      answer: '테스트 돌릴까요?',
      cwd: ROOT,
      busy: null,
      mark: 'm-limit-1',
    }),
  });
  await settled(r1.started[0].id);
  assert.equal(aiCalls, 1);

  // 이제 직전 사용자 말이 감독의 자율 지시이고 at이 바뀐 상태 → turns=2 > maxTurns(1)
  const r2 = tickManager({ hqRows: sampleRows({ id: 'room-limit', at: 4000 }) }, deps);
  assert.equal(r2.started.length, 1);
  await settled(r2.started[0].id);

  assert.equal(aiCalls, 1); // AI를 더 부르지 않음
  const j = jobs().find(x => x.id === r2.started[0].id);
  assert.equal(j.status, 'held');
  assert.match(j.report, /한도\(1회\)/);
});

test('허용되지 않은 위험 행위(푸시·삭제)는 risky 규칙으로 무조건 held 차단된다', async () => {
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

test('머지 권한: allow에 merge가 없으면 held 후 구단주 approve로 머지, 있으면 자동 머지', async () => {
  const merged = [];
  const makeDeps = () => ({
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
  });

  // 1) allow에 merge 없음 → held
  saveManager({ enabled: true, by: 'sonnet', allow: [], resetHandled: true }, ROOT);
  const r1 = tickManager({ hqRows: sampleRows({ id: 'room-m1', status: 'merge', at: 6000 }) }, makeDeps());
  await settled(r1.started[0].id);
  assert.equal(merged.length, 0);
  const j1 = jobs().find(x => x.id === r1.started[0].id);
  assert.equal(j1.status, 'held');
  assert.equal(j1.action, 'merge');

  // 구단주 승인(approve) 시 머지 실행
  await approve(j1.id, makeDeps());
  assert.equal(merged.length, 1);

  // 2) allow에 merge 있음 → 자동 머지
  saveManager({ enabled: true, by: 'sonnet', allow: ['merge'], resetHandled: true }, ROOT);
  const r2 = tickManager({ hqRows: sampleRows({ id: 'room-m2', status: 'merge', at: 7000 }) }, makeDeps());
  await settled(r2.started[0].id);
  assert.equal(merged.length, 2);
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

test('풀오토 모드(full)는 커밋·머지를 자율 진행하되 원격 푸시는 여전히 차단한다', async () => {
  saveManager({ mode: 'full', by: 'sonnet', allow: [], resetHandled: true }, ROOT);
  const merged = [], sent = [];
  // 1) 머지 자동 실행
  const r1 = tickManager({ hqRows: sampleRows({ id: 'room-full-m', status: 'merge', at: 9100 }) }, {
    root: ROOT,
    read: async () => ({ turns: [{ role: 'user', text: '해줘' }, { role: 'ai', text: '완료' }], answer: '완료', cwd: ROOT, busy: null, mark: 'm-fm' }),
    ai: async () => JSON.stringify({ action: 'merge', reply: '', report: '테스트 통과, 머지 진행.' }),
    merge: async dir => { merged.push(dir); return { done: true, text: '✅ 머지' }; },
  });
  await settled(r1.started[0].id);
  assert.equal(merged.length, 1);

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
