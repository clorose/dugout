// lycao가 대화에 넣은 말([lycao] …)을 보낸 쪽의 글과 lycao가 알리는 말로 나눈다. AI는 전체를 그대로 읽고, 화면만 나눠 보인다 (ui/app/mail.js)
//   적을 때 기록에 mail로 남긴다(debate.mjs, lib/group.mjs). 그 전의 기록은 보낼 때 나눈다(ui/server.mjs). 문구가 바뀌어도 이미 적힌 것은 그대로다
//   mail = { kind, head, notes, id?, title?, at? }. kind = tell(다른 채팅이 시킨 일) | done(기다리던 채팅의 답) | give(넘겨받은 답) | closed | note(lycao의 알림)
//     head = 무슨 일인지 한 줄, notes = lycao가 알리는 나머지, at = 본문에서 보낸 쪽 글의 자리 [시작, 끝]
import { SUPPORTED_LOCALES, t } from './i18n.mjs';
import { newHead, ours } from './marks.mjs';

const HOLE = '\u0001', HEADS = [['tell', 'relay.from'], ['tell', 'relay.fromPush'], ['done', 'watch.doneMsg'], ['give', 'watch.giveMsg'], ['closed', 'watch.closedMsg']];
const OLD = { tell: ['[lycao] 다른 대화의 AI가 사용자의 지시를 받아 보낸 말입니다: '], answer: ['마지막 답:'] }; // 2027-01-02까지 쓰던 문구
let forms = null;
const load = () => forms ??= {
  heads: [...SUPPORTED_LOCALES.flatMap(({ code }) => HEADS.map(([kind, key]) => [kind, t(code, key, { title: HOLE }).split('\n')[0].split(HOLE)[0]])), ...OLD.tell.map(x => ['tell', x])],
  answers: new Set([...SUPPORTED_LOCALES.map(({ code }) => t(code, 'watch.lastAnswer')), ...OLD.answer]),
};
const goalTails = () => tails ??= SUPPORTED_LOCALES.flatMap(({ code }) => [['relay.goalLine', { id: HOLE }], ['relay.goalIs', { goal: HOLE }]].map(([k, x]) => t(code, k, x).split(HOLE)[0])); let tails = null; // 목적을 이루면 알리라는 말
const pulls = line => /`git merge [^`]+`/.test(line) && !/^\s*[-*\d]/.test(line); // relay.mine: 보낸 쪽 작업을 받아 오라는 말. 늘 맨 끝에 있다
function endOf(lines) { let n = lines.length; while (n > 3 && (n === lines.length && pulls(lines[n - 1]) || goalTails().some(x => lines[n - 1].startsWith(x)))) n--; return n; }
export function readMail(text) {
  if (!ours(text)) return null;
  const { heads, answers } = load(), lines = text.split('\n'), first = newHead(lines[0]), hit = heads.find(([, h]) => first.startsWith(h));
  const plain = s => s.replace(/^\[lycao\]\s*/, '').replace(/\s*[:：]\s*$/, '');
  if (!hit) return { kind: 'note', head: plain(first), notes: lines.slice(1).join('\n').trim() };
  const [kind, head] = hit, who = first.slice(head.length).match(/^(.*) \(([^()]+)\)$/), out = { kind, head: plain(head), title: who?.[1] ?? first.slice(head.length), ...(who && { id: who[2] }) };
  const from = kind === 'tell' ? 2 : lines.findIndex((l, i) => i && answers.has(l)) + 1, to = kind === 'tell' ? endOf(lines) : lines.length;
  if (kind !== 'tell' && !from) return { ...out, notes: lines.slice(1).join('\n').trim() };
  const at = [lines.slice(0, from).join('\n').length + 1, lines.slice(0, to).join('\n').length];
  return { ...out, notes: [...lines.slice(1, kind === 'tell' ? from : from - 1), ...lines.slice(to)].join('\n').trim(), ...(at[1] > at[0] && { at }) };
}
export const userEntry = text => { const mail = readMail(text); return { kind: 'user', text, ...(mail && { mail }) }; };
// 이 채팅이 다른 채팅에 보낸 것. to가 없던 때의 기록은 글에서 나눈다
function readTold(e) {
  for (const { code } of SUPPORTED_LOCALES) { const [a, b] = t(code, 'relay.told', { title: HOLE, text: '' }).split(HOLE); if (!e.text.startsWith(a)) continue; const i = e.text.indexOf(b, a.length); if (i > 0) return { title: e.text.slice(a.length, i), at: [i + b.length, e.text.length] }; }
  return null;
}
// 화면에 보낼 기록에 채운다. face = 채팅 번호 → { cli, label } (얼굴). lycao만 말한 것(note)은 감독 채팅(notes)에서만 나눈다
export function withMail(history, face = () => null, { notes = false } = {}) {
  const seen = new Map(), look = id => { if (!seen.has(id)) seen.set(id, face(id)); return seen.get(id); };
  return history.map(e => {
    if (e.lite) return e;
    const mail = e.kind === 'user' ? e.mail ?? readMail(e.text ?? '') : e.event === 'told' && !e.talks ? e.to ?? readTold(e) : null; if (!mail) return e; if (mail.kind === 'note' && !notes) { const { mail: _, ...rest } = e; return rest; }
    return { ...e, mail: { ...mail, ...(mail.id && { face: look(mail.id) ?? undefined }) } };
  });
}
