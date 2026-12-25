// 브리핑의 지난 기록: AI가 물은 것과 내가 한 답, 여러 곳에 시킨 말. 폰과 PC가 같은 것을 보게 서버에 둔다. AI에게는 주지 않는다
// <ROOT>/hq-log.json [{ at, id?, no?, title?, project?, agent?, q?, me?, note?, to?: [{ no, title, text, after?, id?, ok, msg }] }]. 최근 60개, 3일. 채팅을 지우면 그 채팅의 것도 뺀다
//   id·no·title = 물은 채팅, q = 물은 말, me = 내가 쓴 말, note = 한 일(합침, 허락), to = 보낸 곳
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './room.mjs';

const FILE = () => join(ROOT, 'hq-log.json'), MAX = 60, KEEP = 3 * 864e5, LONG = 4000;
const read = () => { try { const l = JSON.parse(readFileSync(FILE(), 'utf8')); return Array.isArray(l) ? l : []; } catch { return []; } };
const save = l => { mkdirSync(ROOT, { recursive: true }); writeFileSync(FILE() + '.tmp', JSON.stringify(l), { mode: 0o600 }); renameSync(FILE() + '.tmp', FILE()); };
const text = (v, n = 200) => typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : undefined, no = v => /^(\d{1,4}|[A-Z]{1,3})$/.test(String(v ?? '')) ? String(v) : undefined;
const talk = x => ({ id: text(x.id, 400), no: no(x.no), title: text(x.title) });

export const hqLog = (now = Date.now()) => read().filter(e => now - e.at < KEEP);
export function addHqLog(b, now = Date.now()) {
  const e = { at: now, ...talk(b), project: text(b.project), agent: text(b.agent, 20), q: text(b.q, LONG), me: text(b.me, LONG), note: text(b.note),
    ...(Array.isArray(b.to) && { to: b.to.slice(0, 50).map(x => ({ ...talk(x ?? {}), text: text(x?.text, LONG), after: text(x?.after), ok: x?.ok === true, msg: text(x?.msg, 400) })) }) };
  if (!e.me && !e.note) return null;
  const l = hqLog(now); while (l.some(x => x.at === e.at)) e.at++; // at이 이름표를 겸한다
  save([...l, e].slice(-MAX)); return JSON.parse(JSON.stringify(e));
}
// 지운 채팅의 글을 남기지 않는다
export function forgetTalk(id) {
  const l = read(); if (!l.some(e => e.id === id || e.to?.some(x => x.id === id))) return;
  save(l.filter(e => e.id !== id).map(e => e.to?.some(x => x.id === id) ? { ...e, me: undefined, to: e.to.filter(x => x.id !== id) } : e).filter(e => e.me || e.note || e.to?.length));
}
