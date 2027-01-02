// lycao가 넣은 말을 상대의 글과 lycao의 안내로 나누기 (lib/mail.mjs)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readMail, userEntry, withMail } from '../lib/mail.mjs';
import { SUPPORTED_LOCALES, t } from '../lib/i18n.mjs';

const ASK = '문구를 고쳐 주세요.\n\n- 첫째\n- 둘째: (괄호)', cut = (text, m) => m.at ? text.slice(...m.at) : '';
for (const { code } of SUPPORTED_LOCALES) {
  test(`[L1·EP] 시킨 일: 요청은 그대로, 안내는 따로 (${code})`, () => {
    for (const key of ['relay.from', 'relay.fromPush']) {
      const text = `${t(code, key, { title: '문구 (새것) (room-1)' })}\n${ASK}\n${t(code, 'relay.mine', { into: 'main' })}`, m = readMail(text);
      assert.deepEqual([m.kind, m.title, m.id, cut(text, m)], ['tell', '문구 (새것)', 'room-1', ASK]); assert.match(m.notes, /git merge main/);
    }
  });
  test(`[L1·EP] 돌아온 답: 답은 그대로, 하기로 한 일은 안내로 (${code})`, () => {
    const text = `${t(code, 'watch.doneMsg', { title: '물 주기 (water)' })}\n${t(code, 'relay.task', { task: '확인하기' })}\n${t(code, 'watch.lastAnswer')}\n${ASK}`, m = readMail(text);
    assert.deepEqual([m.kind, m.id, cut(text, m)], ['done', 'water', ASK]); assert.match(m.notes, /확인하기/);
  });
  test(`[L1·EP] 보낸 것: 옛 기록은 글에서, 새 기록은 적어 둔 자리에서 나눈다 (${code})`, () => {
    const text = t(code, 'relay.told', { title: '물 주기', text: ASK }), old = { kind: 'system', event: 'told', text }, now = { ...old, to: { id: 'water', title: '물 주기', at: [text.length - ASK.length, text.length] } };
    for (const e of [old, now]) { const [x] = withMail([e], () => ({ cli: 'claude' })); assert.equal(x.mail.title, '물 주기'); assert.equal(cut(text, x.mail), ASK); }
  });
}
test('[L3·Neg] 사용자가 한 말은 나누지 않는다', () => {
  for (const text of ['고마워', '이 말이 뭐야? [lycao] 다른 대화', '`git merge main`을 해 줘']) { assert.equal(readMail(text), null); assert.deepEqual(userEntry(text), { kind: 'user', text }); assert.equal(withMail([{ kind: 'user', text }])[0].mail, undefined); }
});
test('[L3·Neg] 요청의 마지막 줄이 안내와 비슷한 목록이면 요청에 남긴다', () => {
  const ask = '순서대로 해 주세요.\n- `git merge main`으로 받기', text = `${t('ko', 'relay.from', { title: '가 (a)' })}\n${ask}`; assert.equal(cut(text, readMail(text)), ask);
});
test('[Inv] 원래 기록과 글은 바꾸지 않는다', () => {
  const text = `${t('ko', 'relay.from', { title: '가 (a)' })}\n${ASK}`, e = Object.freeze({ kind: 'user', text, ts: 1 }), [x] = withMail([e]); assert.equal(x.text, text); assert.equal(x.ts, 1); assert.equal('mail' in e, false);
});
test('[DT] lycao만 말한 것은 감독 채팅에서만 나눈다', () => {
  const e = userEntry(`${t('ko', 'uncommitted.first', { n: 1 })}\n커밋해 주세요`); assert.equal(e.mail.kind, 'note');
  assert.equal(withMail([e])[0].mail, undefined); assert.equal(withMail([e], () => null, { notes: true })[0].mail.kind, 'note');
});
