// 앞 대화를 모르는 새 세션에 1:1 대화를 넘긴다: 가져온 대화, 새 대화로 넘기기, 맡은 AI 바꾸기, 이어 갈 수 없어 새로 시작한 세션 (debate.mjs의 promptFor)
//   원문을 다 보내지 않는다. 설정의 `요약` 모델(lib/models.mjs의 briefing)이 앞 대화를 요약하고, 새 세션에는 요약 + 마지막으로 주고받은 말과 아직 답하지 않은 말의 원문 + 전체 기록의 위치만 준다
//   짧은 대화(RAW)는 요약하는 것이 더 들어서 그대로 준다. 요약하지 못하면 최근 말만 조금(LEAN) 준다. 어떤 때에도 전체를 보내지 않는다
//   요약은 기록에 남긴다(event: 'summary', upto = 요약에 들어간 줄 수). 다시 넘길 때는 그 뒤만 더한다
import { fmtEntry } from './room.mjs';
import { askModel, modelFor, nameOf } from './models.mjs';
import { prompt } from './prompts.mjs';
import { tt } from './i18n.mjs';

export const RAW = 6000;       // 이만큼(글자)까지는 요약하지 않는다
export const LEAN = 20_000;    // 요약하지 못했을 때 보낼 양(바이트)
export const READ = 120_000;   // 요약할 AI에게 한 번에 보내는 양(바이트). 리눅스는 인자 하나가 128KB를 넘으면 실행하지 못하고(agy -p), Antigravity는 192KB에서 뒤를 자른다
const bytes = s => Buffer.byteLength(s, 'utf8');
const cut = (s, head, tail) => s.length > head + tail ? `${s.slice(0, head)}\n…\n${s.slice(-tail)}` : s;
export const isSummed = e => e.event === 'summary' && e.upto != null;
const isTalk = e => ['user', 'ai', 'end'].includes(e.kind); // 허락, 권한 변경 같은 알림은 요약할 것이 없다
const brief = e => fmtEntry({ ...e, text: cut(String(e.text ?? ''), 1000, 2000) }); // 결과는 앞에, 묻는 말은 끝에 있다

// 뒤에서부터 max바이트까지 담는다. 마지막 것은 넘쳐도 담는다 → { list, left: 뺀 수 }
export function recent(list, max) {
  let n = 0, i = list.length; while (i > 0 && (i === list.length || n + bytes(list[i - 1]) <= max)) n += bytes(list[--i]);
  return { list: list.slice(i), left: i };
}
const dropped = n => n ? [`${tt('tag.notice')} ${tt('dbt.dropped', { n })}`] : [];

// history = /clear 뒤의 기록 → { text: 새 세션에 줄 앞 대화, event: 기록에 남길 것 | null }
//   file = 전체 기록의 위치. ai = 요약할 AI (글 → { text, usage })
export async function handoff(history, { name, file = null, ai = null, by = modelFor('briefing') } = {}) {
  const had = history.findLast(isSummed), from = had?.upto ?? 0, all = history.map((e, i) => ({ e, i })).filter(x => x.i >= from && !isSummed(x.e));
  const more = file ? tt('dbt.readMore', { file }).trim() : '';
  const withSum = (sum, who, rest) => [tt('dbt.summary', { by: who }), sum, more, tt('dbt.recent'), ...rest].filter(Boolean).join('\n\n');
  const full = all.map(x => fmtEntry(x.e));
  if (full.join('\n\n').length <= RAW) return { text: had ? withSum(had.summary, had.label, full) : [tt('dbt.soFar'), ...full].join('\n\n'), event: null };
  // 남길 원문: 마지막 답과 그것을 시킨 말부터 끝까지. 답이 없으면 마지막에 시킨 말부터
  const last = all.findLastIndex(x => x.e.kind === 'ai'), ask = all.findLastIndex((x, i) => x.e.kind === 'user' && (last < 0 || i < last)), at = Math.max(0, ask >= 0 ? ask : last);
  const keep = all.slice(at).map((x, i) => at + i <= last ? fmtEntry({ ...x.e, text: cut(String(x.e.text ?? ''), 2000, 4000) }) : fmtEntry(x.e)); // 아직 답하지 않은 말은 자르지 않는다
  const old = all.slice(0, at).filter(x => isTalk(x.e)).map(x => brief(x.e));
  if (!old.length) return { text: had ? withSum(had.summary, had.label, keep) : [tt('dbt.soFar'), ...keep, more].filter(Boolean).join('\n\n'), event: null };
  try {
    if (!by && !ai) throw new Error(tt('err.modelNone'));
    const r = recent(old, READ), talk = [...(had ? [`${tt('dbt.summary', { by: had.label })}\n${had.summary}`] : []), ...dropped(r.left), ...r.list].join('\n\n');
    const res = await (ai ?? (p => askModel(by, p, { timeoutMs: 240_000 })))(prompt('handoff', { talk })), summary = String(res?.text ?? '').trim();
    if (!summary) throw new Error(tt('err.emptySummary'));
    const label = nameOf(by);
    return { text: withSum(summary, label, keep), event: { kind: 'system', event: 'summary', label, upto: all[at].i, summary, ...(res.usage && { usage: res.usage }), text: tt('sys.handoff', { by: label, name }) } };
  } catch (e) {
    const r = recent(old, LEAN), rest = [...dropped(r.left), ...r.list, ...keep];
    return { text: had ? withSum(had.summary, had.label, rest) : [tt('dbt.soFar'), ...rest, more].filter(Boolean).join('\n\n'), event: { kind: 'system', event: 'summary-fail', text: tt('sys.handoffFail', { name, msg: String(e.message).slice(0, 200) }) } };
  }
}
