// 방의 요청 파일(control/): 참여·퇴장, 모델, 격리, 맡은 일, 먼저 말할 참가자를 반영한다 (AI를 부르지 않는다)   node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { ko, koRe } from './_ko.mjs';

const tmp = mkdtempSync(join(tmpdir(), 'lycao-control-')), root = join(tmp, 'root'), work = join(tmp, 'work');
for (const d of [root, work]) mkdirSync(d, { recursive: true });
Object.assign(process.env, { LYCAO_ROOT: root, DUGOUT_ROOT: root });
const R = await import('../lib/room.mjs');
test.after(() => rmSync(tmp, { recursive: true, force: true }));

let seq = 0;
const room = (opts = {}) => { const dir = join(root, `room-${++seq}`); R.createRoom(dir, { cwd: work, ...opts }); return dir; };
// README처럼 방 폴더의 control/에 요청 파일을 직접 넣는다
const put = (dir, file, body) => writeFileSync(join(dir, 'control', file), typeof body === 'string' ? body : JSON.stringify(body));
const pending = dir => readdirSync(join(dir, 'control'));
// 토론 프로세스가 하듯이 상태와 기록을 읽어 요청을 반영한다 → 바뀐 상태, 새로 남은 기록, 일어난 일
function apply(dir, change) {
  const st = R.loadState(dir), history = R.loadHistory(dir), before = history.length;
  change?.(st);
  const events = R.applyControl(dir, st, history);
  return { st, added: history.slice(before), events, saved: R.loadHistory(dir).slice(before) };
}
const notes = added => added.map(({ ts, ...e }) => e);
const ids = st => st.members.map(m => m.id);

// ---------- 참여 ----------
test('참여: 새 참가자가 맨 뒤에 들어오고 알림이 기록에 남는다', () => {
  // [L1·EP] README `echo '{"op":"join","who":"glm"}' > control/join-glm.json`, "기존 참가자에게는 참여/퇴장이 [알림]으로 전달된다"
  const dir = room();
  put(dir, 'join-glm.json', { op: 'join', who: 'glm' });
  const { st, added, events, saved } = apply(dir);
  assert.deepEqual(st.members.map(m => [m.id, m.cli, m.label, m.model, m.base, m.sessionId]), [['claude', 'claude', 'Claude', null, true, null], ['codex', 'codex', 'Codex', null, true, null], ['glm', 'glm', 'GLM', null, false, null]]);
  assert.deepEqual(notes(added), [{ kind: 'system', event: 'join', who: 'glm', text: ko('sys.joined', { name: 'GLM' }) }]);
  assert.deepEqual(saved, added, '알림은 파일에도 남는다');
  assert.deepEqual(events.map(e => [e.op, e.member.id, e.index]), [['join', 'glm', 2]]);
  assert.deepEqual(pending(dir), [], '반영한 요청은 지운다');
});

test('참여: 같은 CLI가 또 들어오면 -2가 붙고, 둘 다 번호로 부른다', () => {
  // [L1·EP] README "who = CLI 이름 (같은 CLI면 glm-2로 들어온다)", "이름은 Claude 1, Claude 2…"
  const dir = room();
  put(dir, 'join-claude.json', { op: 'join', who: 'claude', model: 'opus' });
  const { st, added } = apply(dir);
  assert.deepEqual(st.members.map(m => [m.id, m.label, m.model]), [['claude', 'Claude 1', null], ['codex', 'Codex', null], ['claude-2', 'Claude 2', 'opus']]);
  assert.equal(added[0].text, ko('sys.joined', { name: 'Claude 2' }));
  assert.equal(added[0].who, 'claude-2');
});

test('참여: 말한 뒤 나간 참가자의 ID는 다시 쓰지 않는다', () => {
  // [Inv] [Assumption] 문서에는 없고 lib/room.mjs 주석("나간 참가자 포함. 기록의 ID가 겹치지 않게")이 근거다. 기록의 glm과 새 glm이 섞이면 누가 한 말인지 알 수 없다
  const dir = room(); // 지금 참가자는 claude, codex. 기록에는 예전에 있던 glm의 발언이 남아 있다
  R.appendHistory(dir, R.loadHistory(dir), { kind: 'ai', id: 'glm', label: 'GLM', turn: 1, text: '캐시는 30분이 적당합니다.', took: 2 });
  R.appendHistory(dir, R.loadHistory(dir), { kind: 'system', event: 'leave', who: 'glm', text: 'GLM이(가) 나갔습니다.' });
  put(dir, 'join-glm.json', { op: 'join', who: 'glm' });
  const { st, added } = apply(dir);
  assert.deepEqual(ids(st), ['claude', 'codex', 'glm-2']);
  assert.equal(added[0].who, 'glm-2');
});

test('참여: 등록되지 않은 CLI는 들이지 않고 실패했다고 기록에 남긴다', () => {
  // [L2·EP·invalid] [Assumption] 실패 문구는 문서에 없다. 참가자가 늘지 않는 것이 핵심이다
  const dir = room();
  put(dir, 'join-bard.json', { op: 'join', who: 'bard' });
  const { st, added, events } = apply(dir);
  assert.deepEqual(ids(st), ['claude', 'codex']);
  assert.equal(added.length, 1);
  assert.match(added[0].text, koRe('sys.joinFailed'));
  assert.deepEqual(events, []);
  assert.deepEqual(pending(dir), []);
});

test('참여: 1:1 작업 방에는 들어올 수 없다', () => {
  // [L3·Neg] README "1:1 작업 방에는 초대할 수 없다"
  const dir = room({ mode: 'solo', with: 'claude' });
  put(dir, 'join-codex.json', { op: 'join', who: 'codex' });
  const { st, added, events } = apply(dir);
  assert.deepEqual(ids(st), ['claude']);
  assert.deepEqual([added, events], [[], []]);
});

// ---------- 퇴장 ----------
test('퇴장: 셋 중 하나가 나가면 둘이 남고 알림이 기록에 남는다', () => {
  // [L1·EP] README `echo '{"op":"leave","who":"glm-2"}'`, "who = 참가자 ID"
  const dir = room({ with: 'claude,codex,glm' });
  put(dir, 'leave-codex.json', { op: 'leave', who: 'codex' });
  const { st, added, events } = apply(dir);
  assert.deepEqual(ids(st), ['claude', 'glm']);
  assert.deepEqual(notes(added), [{ kind: 'system', event: 'leave', who: 'codex', text: ko('sys.left', { name: 'Codex' }) }]);
  assert.deepEqual(events.map(e => [e.op, e.member.id, e.index]), [['leave', 'codex', 1]]);
});

test('퇴장: 같은 CLI 둘 중 하나가 나가면 남은 쪽은 번호를 뗀다', () => {
  // [DT] README "이름은 Claude 1, Claude 2…". 나간다는 알림에는 나가기 전 이름을 쓴다
  const dir = room({ with: 'claude,claude,codex' });
  put(dir, 'leave.json', { op: 'leave', who: 'claude' });
  const { st, added } = apply(dir);
  assert.deepEqual(st.members.map(m => [m.id, m.label]), [['claude-2', 'Claude'], ['codex', 'Codex']]);
  assert.equal(added[0].text, ko('sys.left', { name: 'Claude 1' }));
});

test('퇴장: 둘만 남았으면 나갈 수 없고 그 이유를 기록에 남긴다', () => {
  // [L2·BV] 3명(나감) / 2명(못 나감). README "토론은 둘 이상이 남아 있어야 해서 둘일 때는 내보낼 수 없다"
  const dir = room();
  put(dir, 'leave-codex.json', { op: 'leave', who: 'codex' });
  const { st, added, events } = apply(dir);
  assert.deepEqual(ids(st), ['claude', 'codex']);
  assert.deepEqual(notes(added), [{ kind: 'system', text: ko('sys.cannotLeave', { name: 'Codex' }) }]);
  assert.deepEqual(events, []);
});

test('퇴장: 방에 없는 ID는 아무 일도 일으키지 않는다', () => {
  // [L3·Neg] who는 참가자 ID다. CLI 이름(glm)만 같고 ID(glm-2)가 다른 요청으로 엉뚱한 참가자가 나가면 안 된다
  const dir = room({ with: 'claude,codex,glm' });
  put(dir, 'leave.json', { op: 'leave', who: 'glm-2' });
  const { st, added, events } = apply(dir);
  assert.deepEqual(ids(st), ['claude', 'codex', 'glm']);
  assert.deepEqual([added, events], [[], []]);
  assert.deepEqual(pending(dir), []);
});

test('참여와 퇴장이 같이 오면 파일 이름 순서대로 반영한다', async t => {
  // [Seq] 둘뿐인 방에서 "들어오고 나가기"는 되고 "나가고 들어오기"는 나가기가 거절된다
  await t.test('참여 → 퇴장', () => {
    const dir = room();
    put(dir, '1-join.json', { op: 'join', who: 'glm' }); put(dir, '2-leave.json', { op: 'leave', who: 'codex' });
    const { st, added } = apply(dir);
    assert.deepEqual(ids(st), ['claude', 'glm']);
    assert.deepEqual(added.map(e => e.text), [ko('sys.joined', { name: 'GLM' }), ko('sys.left', { name: 'Codex' })]);
  });
  await t.test('퇴장 → 참여', () => {
    const dir = room();
    put(dir, '1-leave.json', { op: 'leave', who: 'codex' }); put(dir, '2-join.json', { op: 'join', who: 'glm' });
    const { st, added } = apply(dir);
    assert.deepEqual(ids(st), ['claude', 'codex', 'glm']);
    assert.deepEqual(added.map(e => e.text), [ko('sys.cannotLeave', { name: 'Codex' }), ko('sys.joined', { name: 'GLM' })]);
  });
});

// ---------- 모델 ----------
test('모델 바꾸기: 다음 차례부터 새 모델이고, 세션은 그대로 이어 간다', () => {
  // [L1·EP] README "토론 중이어도 다음 차례부터 적용되고 앞 대화는 그대로 이어진다" · [Assumption] 알림 문구
  const dir = room();
  put(dir, 'model.json', { op: 'model', who: 'claude', model: 'opus' });
  const { st, added, events } = apply(dir, s => { s.members[0].sessionId = 's-claude-1'; });
  assert.deepEqual([st.members[0].model, st.members[0].sessionId], ['opus', 's-claude-1']);
  assert.deepEqual(notes(added), [{ kind: 'system', event: 'model', who: 'claude', text: ko('sys.modelChanged', { name: 'Claude', from: ko('common.defaultModel'), to: 'opus' }) }]);
  assert.deepEqual(events, [], '참가자 구성이 바뀐 일이 아니다');
});

test('모델 바꾸기: 모델을 비워 보내면 기본 모델로 돌아간다', () => {
  // [L2·EP] 빈 값
  const dir = room({ with: 'claude:opus,codex' });
  put(dir, 'model.json', { op: 'model', who: 'claude' });
  const { st, added } = apply(dir);
  assert.equal(st.members[0].model, null);
  assert.equal(added[0].text, ko('sys.modelChanged', { name: 'Claude', from: 'opus', to: ko('common.defaultModel') }));
});

test('모델 바꾸기: 이미 그 모델이거나 없는 참가자면 기록을 남기지 않는다', async t => {
  // [L3·Neg] 바뀐 것이 없는데 알림이 남으면 참가자 모두가 헛알림을 읽는다
  await t.test('같은 모델', () => {
    const dir = room({ with: 'claude:opus,codex' });
    put(dir, 'model.json', { op: 'model', who: 'claude', model: 'opus' });
    const { st, added } = apply(dir);
    assert.deepEqual([st.members[0].model, added], ['opus', []]);
  });
  await t.test('없는 참가자', () => {
    const dir = room();
    put(dir, 'model.json', { op: 'model', who: 'glm', model: 'glm-5' });
    const { st, added } = apply(dir);
    assert.deepEqual([st.members.map(m => m.model), added], [[null, null], []]);
  });
});

test('노력 수준은 모델 뒤에 붙어 다니고, 알림에는 사람이 읽을 말로 나온다', () => {
  const dir = room({ with: 'claude:opus@high,codex:@low' });
  put(dir, 'model.json', { op: 'model', who: 'claude', model: 'opus@max' });
  const { st, added } = apply(dir);
  assert.deepEqual(st.members.map(m => m.model), ['opus@max', '@low']);
  assert.equal(added[0].text, ko('sys.modelChanged', { name: 'Claude', from: `opus · ${ko('effort.high')}`, to: `opus · ${ko('effort.max')}` }));
});

test('답하는 중에 모델을 바꾸면, 그 답에 안 먹는 AI는 다음 답부터라고 알린다', () => {
  // Claude만 답하는 중에 바뀐다. Antigravity는 바꾼 뒤에도 하던 답을 앞 모델로 끝낸다 (2026-12-27 실제 기록)
  const said = (cli, speaking) => {
    const dir = room({ mode: 'solo', with: `${cli}:a` });
    put(dir, 'model.json', { op: 'model', who: cli, model: 'b' });
    return apply(dir, s => { s.speaking = speaking; }).added[0].text;
  };
  assert.equal(said('agy', 'agy'), ko('sys.modelChangedNext', { name: 'Antigravity', from: 'a', to: 'b' }));
  assert.equal(said('codex', 'codex'), ko('sys.modelChangedNext', { name: 'Codex', from: 'a', to: 'b' }));
  assert.equal(said('claude', 'claude'), ko('sys.modelChanged', { name: 'Claude', from: 'a', to: 'b' }));
  assert.equal(said('agy', null), ko('sys.modelChanged', { name: 'Antigravity', from: 'a', to: 'b' }), '쉬는 중이면 바로 다음 말부터라 덧붙이지 않는다');
});

// ---------- 1:1 작업을 다른 AI로 ----------
test('1:1 작업을 다른 AI가 이어받으면 새 세션으로 시작해 앞 대화를 다시 받고, 전에 쓴 ID와 겹치지 않는다', () => {
  const dir = room({ mode: 'solo', with: 'claude:opus' });
  put(dir, 'a.json', { op: 'swap', who: 'claude', cli: 'codex', model: 'gpt-6-sol@high' });
  const { st, added, events } = apply(dir, s => { Object.assign(s.members[0], { sessionId: 's1', isolated: true }); });
  assert.deepEqual(st.members.map(m => [m.id, m.cli, m.label, m.model, m.sessionId, m.isolated]), [['codex', 'codex', 'Codex', 'gpt-6-sol@high', null, true]]);
  assert.deepEqual(notes(added), [{ kind: 'system', event: 'swap', who: 'codex', text: ko('sys.swapped', { from: 'Claude', to: `Codex (gpt-6-sol · ${ko('effort.high')})` }) }]);
  assert.deepEqual(events.map(e => [e.op, e.member.id]), [['swap', 'codex']]);
});

test('AI 바꾸기는 토론 방, 없는 참가자, 모르는 AI에는 듣지 않는다', () => {
  for (const [opt, c] of [[{}, { who: 'claude', cli: 'glm' }], [{ mode: 'solo', with: 'claude' }, { who: 'codex', cli: 'glm' }], [{ mode: 'solo', with: 'claude' }, { who: 'claude', cli: 'nope' }]]) {
    const dir = room(opt); put(dir, 'a.json', { op: 'swap', ...c });
    const { st, events } = apply(dir);
    assert.deepEqual([st.members[0].id, events], ['claude', []]);
  }
});

// ---------- 격리 ----------
test('격리: 격리하거나 풀면 그 참가자만 새 세션으로 시작한다', () => {
  // [ST] 안 격리 → 격리 → 안 격리. README "격리하거나 풀면 그 참가자는 새 세션으로 대화 기록을 다시 받는다"
  const dir = room();
  put(dir, 'isolate.json', { op: 'isolate', who: 'codex', on: true });
  const on = apply(dir, s => { s.members[0].sessionId = 's-claude'; s.members[1].sessionId = 's-codex'; });
  assert.deepEqual(on.st.members.map(m => [m.id, !!m.isolated, m.sessionId]), [['claude', false, 's-claude'], ['codex', true, null]]);
  assert.deepEqual(on.added.map(e => [e.event, e.who]), [['isolate', 'codex']]);
  assert.match(on.added[0].text, koRe('sys.isolated', { name: 'Codex' }));
  R.saveState(dir, on.st);

  put(dir, 'isolate.json', { op: 'isolate', who: 'codex', on: false });
  const off = apply(dir, s => { s.members[1].sessionId = 's-codex-2'; });
  assert.deepEqual([!!off.st.members[1].isolated, off.st.members[1].sessionId], [false, null]);
  assert.match(off.added[0].text, koRe('sys.unisolated', { name: 'Codex' }));
});

test('격리: 이미 그 상태면 세션을 버리지 않고 기록도 남기지 않는다', async t => {
  // [L3·Neg] 같은 요청이 두 번 와도 대화 맥락(세션)을 잃으면 안 된다
  await t.test('격리 안 된 참가자를 풀기', () => {
    const dir = room();
    put(dir, 'isolate.json', { op: 'isolate', who: 'codex', on: false });
    const { st, added } = apply(dir, s => { s.members[1].sessionId = 's-codex'; });
    assert.deepEqual([st.members[1].sessionId, added], ['s-codex', []]);
  });
  await t.test('격리된 참가자를 또 격리', () => {
    const dir = room();
    put(dir, 'isolate.json', { op: 'isolate', who: 'codex', on: true });
    const { st, added } = apply(dir, s => { s.members[1].isolated = true; s.members[1].sessionId = 's-codex'; });
    assert.deepEqual([st.members[1].sessionId, added], ['s-codex', []]);
  });
});

// ---------- 맡은 일 ----------
test('맡은 일: 방어를 다른 참가자에게 주면 둘의 역할이 바뀌고 알림이 한 줄씩 남는다', () => {
  // [L1·EP] README "방어와 변호는 … 다른 참가자에게 주면 하던 참가자는 반대편이 된다", ARCHITECTURE "다른 참가자와 의장도 바뀐 것을 기록으로 안다"
  const dir = room({ with: 'claude,codex,glm', roles: [{ name: '방어', duty: '계획을 지킨다' }, { name: '공격', duty: '환불을 본다', blind: true }, { name: '공격', duty: '장애를 본다', blind: true }] });
  put(dir, 'role.json', { op: 'role', who: 'codex', role: { name: '방어', duty: '이제 내가 지킨다' } });
  const { st, added } = apply(dir);
  assert.deepEqual(st.members.map(m => [m.id, m.role.name, m.role.duty]), [['claude', '공격', '환불을 본다'], ['codex', '방어', '이제 내가 지킨다'], ['glm', '공격', '장애를 본다']]);
  assert.deepEqual(added.map(e => [e.event, e.who, e.text]), [['role', 'codex', ko('sys.roleSet', { name: 'Codex', role: '방어: 이제 내가 지킨다' })], ['role', 'claude', ko('sys.roleSet', { name: 'Claude', role: '공격: 환불을 본다' })]]);
});

test('맡은 일: 빼면 역할이 없어지고 뺐다는 알림이 남는다', () => {
  // [L1·EP] README "`!역할 클로드2 없음`"
  const dir = room({ roles: [null, { name: '', duty: '비용을 따진다' }] });
  put(dir, 'role.json', { op: 'role', who: 'codex', role: null });
  const { st, added } = apply(dir);
  assert.equal('role' in st.members[1], false);
  assert.deepEqual(notes(added), [{ kind: 'system', event: 'role', who: 'codex', text: ko('sys.roleCleared', { name: 'Codex' }) }]);
});

test('맡은 일: 지금과 같은 역할이거나 1:1 작업 방이면 아무것도 바꾸지 않는다', async t => {
  // [L3·Neg] 같은 요청에 알림이 또 남거나, 토론이 아닌 방에 역할이 생기면 안 된다 (README "역할은 토론에서 정합니다")
  await t.test('같은 역할', () => {
    const dir = room({ roles: [null, { name: '', duty: '비용을 따진다' }] });
    put(dir, 'role.json', { op: 'role', who: 'codex', role: { name: '', duty: '  비용을 따진다 ' } });
    assert.deepEqual(apply(dir).added, []);
  });
  await t.test('역할 없는 참가자에게서 빼기', () => {
    const dir = room();
    put(dir, 'role.json', { op: 'role', who: 'codex', role: null });
    assert.deepEqual(apply(dir).added, []);
  });
  await t.test('1:1 작업 방', () => {
    const dir = room({ mode: 'solo', with: 'claude' });
    put(dir, 'role.json', { op: 'role', who: 'claude', role: { name: '', duty: '비용' } });
    const { st, added } = apply(dir);
    assert.deepEqual(['role' in st.members[0], added], [false, []]);
  });
});

// ---------- 먼저 말할 참가자 ----------
test('먼저 말할 참가자: 바꾸면 다음 토론부터라고 알리고, 같은 참가자면 조용하다', () => {
  // [L1·EP] README "토론 스레드에서 `!순서`를 쓰면 다음 토론부터 그 참가자가 먼저 말한다" · [L3·Neg] 같은 값
  const dir = room();
  put(dir, 'first.json', { op: 'first', who: 'codex' });
  const changed = apply(dir);
  assert.equal(changed.st.first, 'codex');
  assert.deepEqual(notes(changed.added), [{ kind: 'system', event: 'first', who: 'codex', text: ko('sys.firstSet', { name: 'Codex' }) }]);
  R.saveState(dir, changed.st);
  put(dir, 'first.json', { op: 'first', who: 'codex' });
  assert.deepEqual(apply(dir).added, []);
  put(dir, 'first.json', { op: 'first', who: 'glm' });
  const stranger = apply(dir);
  assert.deepEqual([stranger.st.first, stranger.added], ['codex', []], '방에 없는 참가자를 앞에 세울 수 없다');
});

test('같은 순간에 남긴 요청도 남긴 순서대로 반영한다', t => {
  // [Seq] ARCHITECTURE "같은 밀리초에 쓴 기록이 있으므로 순서는 시각이 아니라 기록 순번으로 비교한다"
  // 순서가 섞이면(이름순이면 claude가 먼저) 마지막에 서는 참가자와 알림 수가 달라진다
  t.mock.timers.enable({ apis: ['Date'], now: 1_765_000_600_000 });
  const dir = room({ with: 'claude,codex,glm' });
  for (const who of ['glm', 'codex', 'claude', 'glm']) R.postControl(dir, 'first', who);
  const { st, added } = apply(dir);
  assert.deepEqual(added.map(e => e.who), ['glm', 'codex', 'claude', 'glm']);
  assert.equal(st.first, 'glm');
});

// ---------- 못 읽는 요청 ----------
test('읽을 수 없는 요청은 버리고 방은 그대로 둔다', async t => {
  // [L3·Neg] [Assumption] 문서에는 없다. 손으로 넣는 파일이라 깨질 수 있고, 남겨 두면 차례마다 다시 읽는다
  const rows = [['깨진 JSON', '{"op":"join",'], ['who 없음', { op: 'join' }], ['모르는 op', { op: 'promote', who: 'claude' }], ['op 없음', { who: 'claude' }]];
  for (const [name, body] of rows) await t.test(name, () => {
    const dir = room(), before = readFileSync(join(dir, 'state.json'), 'utf8');
    put(dir, 'bad.json', body);
    const { st, added, events } = apply(dir);
    assert.deepEqual([added, events, pending(dir)], [[], [], []]);
    assert.deepEqual(st, JSON.parse(before));
  });
});

test('control 폴더의 .json이 아닌 파일은 요청으로 읽지 않는다', () => {
  // [L3·Neg] 쓰는 중인 임시 파일을 요청으로 읽어 지우면 안 된다
  const dir = room();
  put(dir, 'join-glm.json.tmp', { op: 'join', who: 'glm' });
  const { st, added } = apply(dir);
  assert.deepEqual([ids(st), added, pending(dir)], [['claude', 'codex'], [], ['join-glm.json.tmp']]);
});

// ---------- 쉬는 방에 바로 반영 ----------
test('쉬는 방: 요청을 바로 반영해 저장하고 잠금을 남기지 않는다', () => {
  // [L1·EP] README "토론 중에도 참여하고 나갈 수 있다" + 쉬는 방은 토론 프로세스가 없으니 부른 쪽이 반영한다
  const dir = room();
  R.postControl(dir, 'join', 'glm');
  R.applyControlIfIdle(dir);
  assert.deepEqual(ids(R.loadState(dir)), ['claude', 'codex', 'glm']);
  assert.deepEqual(R.loadHistory(dir).map(e => e.text), [ko('sys.joined', { name: 'GLM' })]);
  assert.deepEqual(pending(dir), []);
  assert.ok(!existsSync(join(dir, 'room.lock')));
});

test('쉬는 방: 나간 참가자가 냈던 표는 지우고 남은 참가자의 표는 둔다', () => {
  // [Inv] README "현재 참가자 전원이 현재 제안에 찬성하면 합의" → 표는 현재 참가자의 것만 남아야 한다
  const dir = room({ with: 'claude,codex,glm' });
  const st = R.loadState(dir); st.votes = { claude: 'agree', glm: 'agree' }; R.saveState(dir, st);
  R.postControl(dir, 'leave', 'glm');
  R.applyControlIfIdle(dir);
  assert.deepEqual(R.loadState(dir).votes, { claude: 'agree' });
  assert.deepEqual(ids(R.loadState(dir)), ['claude', 'codex']);
});

test('토론 중인 방: 요청은 쌓아만 두고 상태와 기록을 건드리지 않는다', async t => {
  // [L3·Neg] README "한 방에서 토론을 돌리는 프로세스는 하나다(room.lock)". 토론 프로세스가 다음 차례 전에 직접 반영한다
  const dir = room();
  const runner = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' }); // 토론 프로세스 대신 세워 둔 내 자식
  await once(runner, 'spawn');
  t.after(async () => { runner.kill('SIGKILL'); await once(runner, 'exit'); });
  writeFileSync(join(dir, 'room.lock'), String(runner.pid));
  const before = readFileSync(join(dir, 'state.json'), 'utf8');
  R.postControl(dir, 'join', 'glm');
  R.applyControlIfIdle(dir);
  assert.equal(readFileSync(join(dir, 'state.json'), 'utf8'), before);
  assert.deepEqual(R.loadHistory(dir), []);
  assert.equal(pending(dir).length, 1);
  assert.equal(readFileSync(join(dir, 'room.lock'), 'utf8'), String(runner.pid));
});

// ---------- 권한 ----------
test('권한: 1:1 작업에서 그 AI가 받는 값만 바뀌고, 다른 AI로 바꾸면 기본값으로 돌아간다', () => {
  const dir = room({ mode: 'solo', with: 'claude' });
  put(dir, 'a.json', { op: 'perm', who: 'claude', perm: 'full' });
  const { st, added } = apply(dir);
  assert.equal(st.members[0].perm, 'full');
  assert.deepEqual(notes(added), [{ kind: 'system', event: 'perm', who: 'claude', text: ko('sys.permChanged', { name: 'Claude', from: ko('perm.edit'), to: ko('perm.full') }) }]);
  R.saveState(dir, st);
  put(dir, 'b.json', { op: 'swap', who: 'claude', cli: 'codex' });
  assert.equal(apply(dir).st.members[0].perm, undefined);
});
test('권한: 토론 방, 모르는 값, 그 AI에 없는 값, 지금과 같은 값은 그대로 둔다', () => {
  for (const [opt, c] of [[{}, { who: 'claude', perm: 'full' }], [{ mode: 'solo', with: 'claude' }, { who: 'claude', perm: 'root' }], [{ mode: 'solo', with: 'claude' }, { who: 'claude', perm: 'edit' }], [{ mode: 'solo', with: 'opencode' }, { who: 'opencode', perm: 'edit' }], [{ mode: 'solo', with: 'opencode' }, { who: 'opencode', perm: 'full' }], [{ mode: 'solo', with: 'claude' }, { who: 'codex', perm: 'full' }]]) {
    const dir = room(opt); put(dir, 'a.json', { op: 'perm', ...c });
    const { st, added } = apply(dir);
    assert.deepEqual([st.members[0].perm, added], [undefined, []], JSON.stringify(c));
  }
});
