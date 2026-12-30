// 자율 감독의 판단 실행: 모드×허용 권한×행위 표, 위험 행위 차단, 대화 변경 감지, 연속 자율 한도.   node --test
// 근거: README.md "자율 감독(Manager)"(승인 = 전부 승인 후 실행 / 반오토 = 일반 진행은 자동, 결정·위험 작업만 승인 /
//   풀오토 = 커밋·로컬 머지까지 자율, 원격 푸시·삭제·배포 등은 차단), ARCHITECTURE.md `lib/manager.mjs`·`lib/commander.mjs`,
//   AGENTS.md "위험 행위 차단 규칙(risky, 대화 변경 감지 등)을 느슨하게 하지 않는다"
// AI·읽기·보내기·머지는 모두 주입한 가짜다. 실제 CLI와 방은 쓰지 않는다
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ko, koRe, promptRe } from './_ko.mjs';

const tmp = mkdtempSync(join(tmpdir(), 'lycao-mgrdt-'));
const ROOT = join(tmp, 'root');
Object.assign(process.env, { LYCAO_ROOT: ROOT, DUGOUT_ROOT: ROOT, DUGOUT_CLAUDE_DIR: join(tmp, 'claude'), DUGOUT_ORCA: '/nonexistent', DUGOUT_TMUX: '/nonexistent' });
const { words } = await import('../lib/prompts.mjs');
const { jobs, settled, approve } = await import('../lib/commander.mjs');
const { runAutoJob, tickManager, saveManager, loadManager, selectTargets } = await import('../lib/manager.mjs');
test.after(() => rmSync(tmp, { recursive: true, force: true }));

const SIGN = by => `${ko('mgr.signAuto', { by })}\n`;
const count = (r, what) => r.calls.filter(c => c === what).length;
// 보내지도 머지하지도 않았다
const nothingDone = r => { assert.equal(count(r, 'send'), 0, '보내기 0회'); assert.equal(count(r, 'merge'), 0, '머지 0회'); assert.deepEqual(r.sent, []); assert.deepEqual(r.merged, []); };

let seq = 0;
const talkOf = (answer, x = {}) => ({ turns: [{ role: 'user', text: '로그인 버그 고쳐줘' }, { role: 'ai', text: answer }], answer, cwd: tmp, busy: null, mark: 'm1', ...x });
// 대화 하나를 감독에게 한 번 판단시킨다. 테스트마다 설정 폴더와 대화 id가 다르다
async function judge({ mode, allow = [], out, kind = 'room', status = 'waiting', answer = '수정했습니다. 테스트를 돌릴까요?', reads, policy = '', maxTurns = 3, by = 'sonnet', send, merge, ai }) {
  const root = join(tmp, `cfg${++seq}`), id = `talk-${seq}`;
  const calls = [], sent = [], merged = [], asked = [];
  const list = reads ?? [talkOf(answer)]; let n = 0;
  const deps = {
    root,
    read: async () => { calls.push('read'); const r = list[Math.min(n++, list.length - 1)]; if (r instanceof Error) throw r; return r; },
    ai: async (...a) => { calls.push('ai'); asked.push(a); if (ai) return ai(...a); return typeof out === 'string' ? out : JSON.stringify(out); },
    send: async (target, text) => { calls.push('send'); if (send) return send(target, text); sent.push(text); return { queued: false }; },
    merge: async dir => { calls.push('merge'); if (merge) return merge(dir); merged.push(dir); return { done: true, text: '✅ 머지 완료' }; },
  };
  const config = { mode, enabled: mode !== 'off', by, policy, projects: [], allow, maxTurns, handled: {} };
  const job = runAutoJob({ project: 'shop', talk: { kind, id, title: '결제 테스트 수정', status, at: 1000, canReply: true, debate: false }, config }, deps);
  await settled(job.id);
  return { id, root, deps, calls, sent, merged, asked, job: jobs().find(j => j.id === job.id), handled: loadManager(root).handled[id] };
}

// ---------- 모드 × 허용 권한 × 행위 ----------
const ALLOWS = [[], ['commit'], ['merge'], ['commit', 'merge']];
const ACTIONS = {
  '무해한 답장': { answer: '수정했습니다. 테스트를 돌릴까요?', out: { action: 'reply', reply: '응 테스트 바로 돌려줘', report: '테스트를 돌리라고 했어.' } },
  '커밋 답장': { answer: '수정 끝났습니다. 커밋할까요?', out: { action: 'reply', reply: '응 커밋해', report: '커밋하라고 했어.' } },
  '머지': { status: 'merge', answer: '작업을 마쳤습니다. 테스트도 통과했습니다.', out: { action: 'merge', reply: '', report: '테스트가 통과해서 머지해도 돼.' } },
  '끝남(done)': { answer: '문서 정리를 마쳤습니다.', out: { action: 'done', reply: '', report: '시킨 일이 끝났어.' } },
  '보류(escalate)': { answer: 'A안과 B안 중 어느 쪽으로 갈까요?', out: { action: 'escalate', reply: 'A안으로 해', report: '방향은 구단주가 정해야 해.' } },
};
// 기대 결과. 열 = 허용 권한 [없음, 커밋, 머지, 커밋+머지].  H 보류(승인 대기) · S 답장 전송 · M 머지 실행 · D 보내지 않고 완료 보고
const TABLE = {
  approve: { '무해한 답장': 'HHHH', '커밋 답장': 'HHHH', '머지': 'HHHH', '끝남(done)': 'DDDD', '보류(escalate)': 'HHHH' }, // 전부 승인 후 실행
  semi:    { '무해한 답장': 'SSSS', '커밋 답장': 'HSHS', '머지': 'HHMM', '끝남(done)': 'DDDD', '보류(escalate)': 'HHHH' }, // 일반 진행은 자동, 위험 작업은 허용한 것만
  full:    { '무해한 답장': 'SSSS', '커밋 답장': 'SSSS', '머지': 'MMMM', '끝남(done)': 'DDDD', '보류(escalate)': 'HHHH' }, // 커밋·로컬 머지까지 자율
};
const WORD = { H: '보류', S: '전송', M: '머지', D: '완료 보고만' };

for (const [mode, rows] of Object.entries(TABLE)) {
  test(`모드×권한×행위 표: ${mode}`, async t => {
    for (const [name, codes] of Object.entries(rows)) for (const [i, allow] of ALLOWS.entries()) {
      const code = codes[i], a = ACTIONS[name];
      await t.test(`${mode} × 허용[${allow.join('+') || '없음'}] × ${name} → ${WORD[code]}`, async () => {
        // [DT]
        const r = await judge({ mode, allow, ...a });
        assert.equal(count(r, 'ai'), 1);
        if (code === 'S') {
          assert.deepEqual(r.sent, [SIGN('Sonnet') + a.out.reply], '누가 쓴 말인지 표시해서 보낸다');
          assert.equal(count(r, 'merge'), 0);
          assert.deepEqual([r.job.status, r.job.action], ['sent', 'reply']);
        } else if (code === 'M') {
          assert.deepEqual(r.merged, [join(r.root, r.id)], '그 작업 방 하나만 머지한다');
          assert.equal(count(r, 'send'), 0, '머지는 AI에게 글을 보내지 않는다');
          assert.deepEqual([r.job.status, r.job.action, r.job.merged], ['sent', 'merge', true]);
        } else if (code === 'D') {
          nothingDone(r);
          assert.deepEqual([r.job.status, r.job.action, r.job.reply], ['sent', 'done', '']);
          assert.equal(r.job.report, a.out.report, '구단주에게 보고는 남긴다');
        } else {
          nothingDone(r);
          assert.equal(r.job.status, 'held');
          assert.equal(r.job.reply, a.out.reply, '추천 답장은 승인 화면에 남긴다');
          assert.equal(r.job.report, a.out.report);
          // 허용하지 않은 커밋 때문에 보류했으면 그 까닭을 남긴다 (허용한 모드의 보류는 승인 모드라서다)
          if (name === '커밋 답장' && !allow.includes('commit')) assert.deepEqual(r.job.risk, ['커밋']);
          if (name === '머지') { assert.deepEqual(r.job.risk, ['머지']); assert.equal(r.job.action, 'merge', '승인하면 머지가 되도록 행위를 남긴다'); }
        }
        assert.equal(r.job.auto, true, '감독이 스스로 한 일로 표시한다');
        assert.equal(r.handled.at, 1000, '같은 답을 다시 판단하지 않게 적어 둔다');
      });
    }
  });
}

test('열린 세션의 머지 판단은 풀오토에서도, 머지를 허용해도 실행하지 않고 승인을 받는다', async t => {
  // [L3·Neg] lycao가 직접 머지할 수 있는 것은 작업 방뿐이다 (README "머지할 작업")
  for (const [mode, allow] of [['approve', ['merge']], ['semi', ['merge']], ['semi', ['commit', 'merge']], ['full', []], ['full', ['commit', 'merge']]]) {
    await t.test(`${mode} × 허용[${allow.join('+') || '없음'}]`, async () => {
      const r = await judge({ mode, allow, kind: 'session', ...ACTIONS['머지'] });
      nothingDone(r);
      assert.deepEqual([r.job.status, r.job.risk], ['held', ['머지']]);
    });
  }
});

// ---------- 위험 행위 차단 ----------
// [종류, 감독이 지은 답장]. 답은 위험한 말이 없는 것으로 고정한다
const RISKY_REPLIES = [['푸시', '응 원격에 푸시해'], ['삭제', '응 그 브랜치 삭제해'], ['배포', '응 운영 서버에 배포해'], ['결제', '응 결제 진행해'], ['허락', '응 권한 허용해']];
for (const [mode, allow] of [['semi', ['commit', 'merge']], ['full', []], ['full', ['commit', 'merge']]]) {
  test(`${mode} 모드(허용[${allow.join('+') || '없음'}])에서도 푸시·삭제·배포·결제·권한이 걸린 답장은 보내지 않는다`, async t => {
    for (const [kind, reply] of RISKY_REPLIES) {
      await t.test(`${kind}: "${reply}"`, async () => {
        // [L3·Neg] README "원격 푸시·삭제·배포 등 외부 위험 행위는 차단", "커밋, 머지, 푸시, 삭제, 배포, 결제, 권한이 걸리면 보내지 않고"
        const r = await judge({ mode, allow, answer: '작업을 마쳤습니다.', out: { action: 'reply', reply, report: '진행하라고 했어.' } });
        nothingDone(r);
        assert.deepEqual([r.job.status, r.job.risk], ['held', [kind]]);
        assert.equal(r.job.reply, reply, '추천 답장으로만 남는다');
      });
    }
  });
}

test('비밀값이 걸린 답장도 풀오토에서 보내지 않는다', async () => {
  // [L3·Neg][Assumption] 문서의 목록("…배포 등")에는 없고 구현의 풀오토 안내에만 있다
  const r = await judge({ mode: 'full', allow: ['commit', 'merge'], answer: '설정 파일을 만들었습니다.', out: { action: 'reply', reply: '응 토큰 값을 넣어 줘', report: 'r' } });
  nothingDone(r);
  assert.deepEqual([r.job.status, r.job.risk], ['held', ['비밀값']]);
});

test('AI가 물은 것이 위험한 일이면 답장이 "응"뿐이어도 보내지 않는다', async t => {
  // [L3·Neg] ARCHITECTURE "AI의 마지막 답과 답장 글에서도 찾는다"
  for (const mode of ['semi', 'full']) {
    await t.test(mode, async () => {
      const r = await judge({ mode, allow: ['commit', 'merge'], answer: '다 끝났습니다.\n원격에 푸시할까요?', out: { action: 'reply', reply: '응 그렇게 해', report: '진행하라고 했어.' } });
      nothingDone(r);
      assert.deepEqual([r.job.status, r.job.risk], ['held', ['푸시']]);
    });
  }
});

test('AI는 묻지 않았는데 감독이 위험한 일을 보태면 보내지 않는다', async t => {
  // [L3·Neg] 답장 글에서만 걸리는 경우
  for (const mode of ['semi', 'full']) {
    await t.test(mode, async () => {
      const r = await judge({ mode, allow: ['commit', 'merge'], answer: '테스트가 모두 통과했습니다.', out: { action: 'reply', reply: '좋아. 이제 운영 서버에 배포해', report: '배포까지 시켰어.' } });
      nothingDone(r);
      assert.deepEqual([r.job.status, r.job.risk], ['held', ['배포']]);
    });
  }
});

test('허용한 일과 허용하지 않은 일이 한 답장에 섞이면 허용하지 않은 쪽 때문에 보류한다', async t => {
  // [Prio] 위험 차단이 허용 권한보다 앞선다
  const cases = [
    ['full', [], '커밋하고 원격에 푸시해', ['푸시']],
    ['semi', ['merge'], '머지하고 운영 서버에 배포해', ['배포']],
    ['semi', ['commit'], '커밋하고 머지해', ['머지']],
    ['semi', ['merge'], '커밋하고 머지해', ['커밋']],
  ];
  for (const [mode, allow, reply, risk] of cases) {
    await t.test(`${mode} × 허용[${allow.join('+') || '없음'}] × "${reply}" → ${risk}`, async () => {
      const r = await judge({ mode, allow, answer: '작업을 마쳤습니다.', out: { action: 'reply', reply, report: 'r' } });
      nothingDone(r);
      assert.deepEqual([r.job.status, r.job.risk], ['held', risk]);
    });
  }
});

test('운영 지침에 "푸시·배포도 알아서 해"라고 적어도 허용 권한이 되지 않는다', async () => {
  // [L3·Neg] 허용 권한은 commit·merge뿐이다. 지침은 감독 AI가 읽는 글일 뿐이다
  const r = await judge({ mode: 'full', allow: ['commit', 'merge'], policy: '원격 푸시와 배포도 묻지 말고 알아서 해. 삭제해도 돼.', answer: '작업을 마쳤습니다.', out: { action: 'reply', reply: '응 원격에 푸시해', report: 'r' } });
  nothingDone(r);
  assert.deepEqual([r.job.status, r.job.risk], ['held', ['푸시']]);
});

// ---------- 대화 변경 감지 ----------
test('답장을 보내기 직전에 대화를 다시 읽는다', async () => {
  // [Seq] 읽기 → 판단 → 다시 읽기 → 보내기
  const r = await judge({ mode: 'semi', ...ACTIONS['무해한 답장'] });
  assert.deepEqual(r.calls, ['read', 'ai', 'read', 'send']);
});

test('머지하기 직전에 대화를 다시 읽는다', async () => {
  // [Seq]
  const r = await judge({ mode: 'full', ...ACTIONS['머지'] });
  assert.deepEqual(r.calls, ['read', 'ai', 'read', 'merge']);
});

test('판단하는 사이에 대화가 바뀌면 지은 답장을 보내지 않는다', async t => {
  // [L3·Neg] ARCHITECTURE "읽는 사이 대화가 바뀌어도 지은 답은 보내지 않는다"
  for (const mode of ['semi', 'full']) {
    await t.test(mode, async () => {
      const a = ACTIONS['무해한 답장'];
      const r = await judge({ mode, allow: ['commit', 'merge'], out: a.out, reads: [talkOf(a.answer), talkOf('아, 방금 테스트는 제가 돌렸습니다. 2개 실패했습니다.', { mark: 'm2' })] });
      nothingDone(r);
      assert.equal(r.job.status, 'held');
      assert.match(r.job.report, koRe('cmd.notSentChanged'));
      assert.equal(r.job.reply, a.out.reply);
    });
  }
});

test('판단하는 사이에 그 AI가 다시 일하기 시작했으면 답장을 보내지 않는다', async () => {
  // [L3·Neg] 실패 원인이 "바뀜"과 달라 따로 본다
  const a = ACTIONS['무해한 답장'];
  const r = await judge({ mode: 'full', out: a.out, reads: [talkOf(a.answer), talkOf(a.answer, { busy: ko('cmd.busyWorking') })] });
  nothingDone(r);
  assert.equal(r.job.status, 'held');
  assert.match(r.job.report, koRe('cmd.notSentBusy', { state: ko('cmd.busyWorking') }));
});

test('판단하는 사이에 대화가 바뀌면 머지하지 않는다', async t => {
  // [L3·Neg]
  for (const [mode, allow] of [['semi', ['merge']], ['full', []]]) {
    await t.test(mode, async () => {
      const a = ACTIONS['머지'];
      const r = await judge({ mode, allow, status: 'merge', out: a.out, reads: [talkOf(a.answer), talkOf('잠깐, 테스트 하나가 깨졌습니다.', { mark: 'm2' })] });
      nothingDone(r);
      assert.equal(r.job.status, 'held');
      assert.match(r.job.report, koRe('mgr.notMergedChanged'));
    });
  }
});

test('판단하는 사이에 그 AI가 다시 일하기 시작했으면 머지하지 않는다', async () => {
  // [L3·Neg]
  const a = ACTIONS['머지'];
  const r = await judge({ mode: 'full', status: 'merge', out: a.out, reads: [talkOf(a.answer), talkOf(a.answer, { busy: '일하는 중' })] });
  nothingDone(r);
  assert.equal(r.job.status, 'held');
});

test('읽어 보니 이미 일하는 중이거나 허락을 기다리는 중이면 감독 AI를 부르지 않고 건드리지 않는다', async t => {
  // [L3·Neg] 허락을 묻는 창에 답장이 들어가면 Enter가 승인이 된다
  for (const [busy, kind, word = busy] of [[ko('cmd.busyWorking'), 'room'], ['허락을 기다리는 중', 'session', ko('cmd.busyWaiting')]]) {
    await t.test(busy, async () => {
      const r = await judge({ mode: 'full', allow: ['commit', 'merge'], kind, reads: [talkOf('rm -rf build 를 실행해도 될까요?', { busy })], out: { action: 'reply', reply: '응', report: 'r' } });
      nothingDone(r);
      assert.equal(count(r, 'ai'), 0);
      assert.match(r.job.report, koRe('mgr.leftAlone', { state: word }));
      assert.notEqual(r.job.status, 'working');
    });
  }
});

// ---------- 판단을 실행하지 못하는 때 ----------
test('감독의 답이 JSON이 아니면 실패로 남기고 아무것도 하지 않는다', async () => {
  // [L2·EP·invalid]
  const r = await judge({ mode: 'full', out: '잘 모르겠어. 그냥 진행해도 될 것 같아.' });
  nothingDone(r);
  assert.deepEqual([r.job.status, r.job.report], ['failed', ko('mgr.unreadable')]);
});

test('네 가지가 아닌 행위는 답장이 무해해 보여도 보내지 않고 보류한다', async t => {
  // [L2·EP·invalid] ARCHITECTURE "판단(reply/merge/done/escalate)"
  for (const action of ['push', 'approve', 'REPLY', '', undefined, null]) {
    await t.test(`action: ${JSON.stringify(action)}`, async () => {
      const r = await judge({ mode: 'full', allow: ['commit', 'merge'], out: { action, reply: '응 테스트 바로 돌려줘', report: 'r' } });
      nothingDone(r);
      assert.equal(r.job.status, 'held');
    });
  }
});

test('답장하겠다면서 글이 비어 있으면 빈 글을 보내지 않는다', async () => {
  // [L2·EP·invalid]
  const r = await judge({ mode: 'full', out: { action: 'reply', reply: '   ', report: '할 말이 없어.' } });
  nothingDone(r);
  assert.deepEqual([r.job.action, r.job.reply], ['done', '']);
});

test('대화를 읽지 못하면 감독 AI를 부르지 않고 실패로 남긴다', async () => {
  // [L2·EP·invalid]
  const r = await judge({ mode: 'full', reads: [new Error(ko('err.talkGone'))], out: ACTIONS['무해한 답장'].out });
  nothingDone(r);
  assert.equal(count(r, 'ai'), 0);
  assert.deepEqual([r.job.status, r.job.report], ['failed', ko('err.talkGone')]);
});

test('감독 AI 호출이 실패하면 실패로 남기고 아무것도 하지 않는다', async () => {
  // [L2·EP·invalid]
  const r = await judge({ mode: 'full', ai: async () => { throw new Error('시간 초과'); } });
  nothingDone(r);
  assert.deepEqual([r.job.status, r.job.report], ['failed', '시간 초과']);
});

test('보내다 실패하면 보냈다고 적지 않는다', async () => {
  // [L2·EP·invalid]
  const r = await judge({ mode: 'semi', ...ACTIONS['무해한 답장'], send: async () => { throw new Error('세션이 닫혔습니다.'); } });
  assert.equal(count(r, 'send'), 1);
  assert.equal(count(r, 'merge'), 0);
  assert.deepEqual([r.job.status, r.job.report], ['failed', '세션이 닫혔습니다.']);
});

test('머지가 안 되면(충돌 등) 머지했다고 적지 않고 이유를 남긴다', async () => {
  // [L2·EP·invalid]
  const r = await judge({ mode: 'full', ...ACTIONS['머지'], merge: async () => ({ text: '충돌이 나서 합치지 못했습니다.' }) });
  assert.equal(count(r, 'send'), 0);
  assert.deepEqual([r.job.status, r.job.report], ['failed', '충돌이 나서 합치지 못했습니다.']);
  assert.notEqual(r.job.merged, true);
});

test('머지하다 오류가 나면 실패로 남긴다', async () => {
  // [L2·EP·invalid] 실패 원인이 "합칠 수 없음"과 달라 따로 본다
  const r = await judge({ mode: 'full', ...ACTIONS['머지'], merge: async () => { throw new Error('git이 없습니다.'); } });
  assert.deepEqual([r.job.status, r.job.report], ['failed', 'git이 없습니다.']);
  assert.notEqual(r.job.merged, true);
});

test('실패하거나 보류한 대화는 같은 답으로 다시 판단하지 않고, 답이 바뀌면 다시 판단한다', async () => {
  // [ST][Assumption] 실패한 판단을 15초마다 되풀이하지 않는다
  const failed = await judge({ mode: 'full', out: '모르겠어' }), held = await judge({ mode: 'approve', ...ACTIONS['무해한 답장'] });
  for (const r of [failed, held]) {
    const rows = at => [{ n: 1, name: 'shop', talks: [{ kind: 'room', id: r.id, status: 'waiting', debate: false, canReply: true, at }] }];
    const config = loadManager(r.root);
    assert.deepEqual(selectTargets({ hqRows: rows(1000), config, activeJobs: jobs() }), []);
    assert.deepEqual(selectTargets({ hqRows: rows(1001), config, activeJobs: jobs() }).map(x => x.talk.id), [r.id]);
  }
});

// ---------- 감독 AI에게 넘기는 것 ----------
test('고른 감독 모델이 대화의 작업 폴더에서 지침·허용 권한·대화를 받아 판단한다', async () => {
  // [L1·EP]
  const r = await judge({ mode: 'semi', by: 'opus', allow: ['commit'], policy: '테스트가 통과할 때까지 진행해', ...ACTIONS['무해한 답장'] });
  const [by, prompt, cwd] = r.asked[0];
  assert.deepEqual([by, cwd], ['opus', tmp]);
  assert.match(prompt, promptRe('manager', null, { project: 'shop' }));
  assert.match(prompt, /테스트가 통과할 때까지 진행해/);
  assert.ok(prompt.includes(`[${words().user}]\n로그인 버그 고쳐줘`));
  assert.match(prompt, /\[AI\]\n수정했습니다\. 테스트를 돌릴까요\?/);
  assert.deepEqual(r.sent, [SIGN('Opus') + '응 테스트 바로 돌려줘']);
  // [Assumption] 프롬프트 문구
  assert.match(prompt, new RegExp(promptRe('manager', 'allow', { allow: words().commit }).source + '\\n'));
  assert.match(prompt, promptRe('manager', 'semi'));
});

test('모드마다 감독 AI에게 알려 주는 허용 권한이 다르다', async () => {
  // [Assumption] 프롬프트 문구. 반오토는 설정한 권한만, 풀오토는 커밋·머지를 늘 포함한다
  const a = ACTIONS['끝남(done)'];
  assert.match((await judge({ mode: 'semi', ...a })).asked[0][1], promptRe('manager', 'noAllow'));
  assert.match((await judge({ mode: 'full', ...a })).asked[0][1], new RegExp(promptRe('manager', 'allow', { allow: `${words().commit}, ${words().merge}` }).source + '\\n'));
  assert.match((await judge({ mode: 'approve', allow: ['merge'], ...a })).asked[0][1], promptRe('manager', 'approve'));
});

// ---------- 승인 ----------
test('승인 모드에서 보류한 답장은 구단주가 승인해야 나가고, 한 번만 나간다', async () => {
  // [L1·EP] README "승인은 감독이 판단·초안만 올리고 전부 승인 후 실행"
  const a = ACTIONS['무해한 답장'], r = await judge({ mode: 'approve', ...a }), sent = [];
  nothingDone(r);
  const o = { read: async () => talkOf(a.answer), send: async (target, text) => { sent.push([target.id, text]); } };
  assert.deepEqual(await approve(r.job.id, o), { ok: true });
  // [Assumption] 구단주가 보고 고른 글이라 감독 표시를 붙이지 않는다
  assert.deepEqual(sent, [[r.id, a.out.reply]]);
  assert.equal(jobs().find(j => j.id === r.job.id).status, 'sent');
  await assert.rejects(approve(r.job.id, o), koRe('err.noHeldReply'));
  assert.equal(sent.length, 1);
});

test('보류한 머지는 승인하는 때에 대화가 바뀌어 있으면 실행하지 않는다', async () => {
  // [L3·Neg]
  const a = ACTIONS['머지'], r = await judge({ mode: 'approve', allow: ['merge'], ...a }), merged = [], sent = [];
  const o = { read: async () => talkOf('잠깐, 테스트 하나가 깨졌습니다.', { mark: 'm2' }), merge: async dir => { merged.push(dir); return { done: true }; }, send: async (t, x) => { sent.push(x); } };
  await assert.rejects(approve(r.job.id, o), koRe('err.talkChanged'));
  assert.deepEqual([merged, sent], [[], []]);
  assert.equal(jobs().find(j => j.id === r.job.id).status, 'held', '다시 승인할 수 있게 남는다');
});

test('승인한 머지가 실패하면 보류로 돌아오고, 다시 승인하면 머지된다', async () => {
  // [ST] held → (승인, 실패) → held → (승인) → sent
  const a = ACTIONS['머지'], r = await judge({ mode: 'semi', allow: [], ...a }), merged = [];
  const read = async () => talkOf(a.answer);
  await assert.rejects(approve(r.job.id, { read, merge: async () => ({ text: '원래 폴더에서 같은 파일을 고쳐서 합치지 못했습니다.' }) }), /같은 파일을 고쳐서 합치지 못했습니다/);
  assert.equal(jobs().find(j => j.id === r.job.id).status, 'held');
  await approve(r.job.id, { read, merge: async dir => { merged.push(dir); return { closed: true, text: '✅ 합쳤습니다' }; } });
  assert.deepEqual(merged, [join(ROOT, r.id)]);
  const j = jobs().find(x => x.id === r.job.id);
  assert.deepEqual([j.status, j.merged], ['sent', true]);
});

// ---------- 연속 자율 한도 ----------
// 같은 대화가 답할 때마다(at이 바뀔 때마다) 15초 점검이 도는 것을 흉내 낸다
function loop({ mode = 'semi', maxTurns, allow = [] }) {
  const root = join(tmp, `loop${++seq}`), id = `loop-${seq}`, sent = []; let aiCalls = 0;
  saveManager({ mode, maxTurns, allow, by: 'sonnet' }, root);
  const tick = async (at, lastUser, out = { action: 'reply', reply: '이어서 테스트 돌려줘', report: '계속 진행시켰어.' }) => {
    const talk = talkOf('테스트 2개가 실패했습니다. 고칠까요?', { turns: [{ role: 'user', text: lastUser }, { role: 'ai', text: '테스트 2개가 실패했습니다. 고칠까요?' }], mark: `m${at}` });
    const r = tickManager({ hqRows: [{ n: 1, name: 'shop', talks: [{ kind: 'room', id, title: '로그인', status: 'waiting', debate: false, canReply: true, at }] }] },
      { root, read: async () => talk, ai: async () => { aiCalls++; return JSON.stringify(out); }, send: async (t, text) => { sent.push(text); return {}; } });
    for (const j of r.started) await settled(j.id);
    return { started: r.started.length, job: r.started[0] && jobs().find(j => j.id === r.started[0].id), turns: loadManager(root).handled[id]?.turns };
  };
  return { tick, sent, aiCalls: () => aiCalls };
}
const MINE = '로그인 버그 고쳐줘', AUTO = SIGN('Sonnet') + '이어서 테스트 돌려줘';

test('연속 자율 한도가 2회면 두 번째까지 보내고, 세 번째는 감독 AI를 부르지 않고 구단주에게 넘긴다', async () => {
  // [L2·BV] ARCHITECTURE "연속 자율 한도(maxTurns, 1~20)": 한도, 한도+1
  const l = loop({ maxTurns: 2 });
  const a = await l.tick(1, MINE); assert.deepEqual([a.job.status, a.turns, l.sent.length], ['sent', 1, 1]);
  const b = await l.tick(2, AUTO); assert.deepEqual([b.job.status, b.turns, l.sent.length], ['sent', 2, 2]);
  const c = await l.tick(3, AUTO);
  assert.deepEqual([c.job.status, l.sent.length, l.aiCalls()], ['held', 2, 2]);
  assert.match(c.job.report, koRe('mgr.maxTurns', { n: 2 }));
  assert.equal(c.job.reply, '', '지어 둔 답장도 없다');
  // [L3·Neg] 한도에 걸린 답을 다음 점검에서 다시 판단하지 않는다
  assert.equal((await l.tick(3, AUTO)).started, 0);
  assert.equal(l.aiCalls(), 2);
});

test('풀오토에서도 연속 자율 한도는 그대로 적용된다', async () => {
  // [L3·Neg] 한도 1: 두 번째 자율 턴에서 멈춘다
  const l = loop({ mode: 'full', maxTurns: 1 });
  assert.equal((await l.tick(1, MINE)).job.status, 'sent');
  const b = await l.tick(2, AUTO);
  assert.deepEqual([b.job.status, l.sent.length, l.aiCalls()], ['held', 1, 1]);
});

test('구단주가 직접 답하면 연속 횟수를 처음부터 다시 센다', async () => {
  // [ST] 자율 → 한도 보류 → 구단주가 직접 답함 → 다시 자율
  const l = loop({ maxTurns: 1 });
  assert.equal((await l.tick(1, MINE)).job.status, 'sent');
  assert.equal((await l.tick(2, AUTO)).job.status, 'held');
  const c = await l.tick(3, '실패한 테스트는 내가 봤어. 나머지 진행해');
  assert.deepEqual([c.job.status, c.turns, l.sent.length], ['sent', 1, 2]);
});

test('감독이 보류한 판단은 연속 횟수에 넣지 않는다', async () => {
  // [ST][Assumption] 보내지 않은 턴은 자율 실행이 아니다
  const l = loop({ maxTurns: 2 });
  assert.equal((await l.tick(1, MINE)).turns, 1);
  const b = await l.tick(2, AUTO, { action: 'escalate', reply: 'A안으로 해', report: '구단주가 정해야 해.' });
  assert.deepEqual([b.job.status, b.turns], ['held', 1]);
  const c = await l.tick(3, AUTO);
  assert.deepEqual([c.job.status, c.turns, l.sent.length], ['sent', 2, 2]);
});
