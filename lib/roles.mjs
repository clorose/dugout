// 토론 종류와 맡은 일. 종류(레드팀 등)는 누가 어느 편이고 어떤 순서로 말하는지의 틀이고, 각자 할 일은 토론마다 Claude가 주제에 맞춰 쓴다 (planRoles).
// 쓴 것은 시작 전에 사용자에게 보여 주고, 사용자가 고치거나 확인해야 토론이 시작된다. 맡은 일은 참가자 객체(member.role)에 저장하고
// debate.mjs가 말할 차례마다 다시 넣는다. 사용자가 직접 적은 할 일은 풀어 쓰지 않고 그대로 넣는다.
//   role = { name: "공격", duty: "무엇을 할지", blind?: true }   blind = 첫 발언 전에는 다른 blind 참가자의 말을 못 본다 (같은 말로 쏠리지 않게)
import { tmpdir } from 'node:os';
import { adapters } from '../adapters/index.mjs';
import { checkFiles } from './workspace.mjs';
import { t as msg, tt, SUPPORTED_LOCALES } from './i18n.mjs';

// 역할 이름 → 기본 할 일. Claude에게는 보여 주지 않는다. Claude가 쓰지 못했을 때와, 사용자가 "!역할 클로드2 크리틱"처럼 이름만 적었을 때 쓴다
export const DUTIES = {
  설계자: '정확한지, 나중에 고치기 쉬운지, 오래 두고 봤을 때 어떤지를 따진다.',
  회의론자: '전제부터 의심한다. 꼭 해야 하는지, 더 단순한 방법은 없는지 묻는다.',
  현실주의자: '실제로 하는 데 드는 시간, 사용자에게 미치는 영향, 운영할 때 생기는 일을 따진다.',
  크리틱: '이 안이 실패하는 경우를 찾는다. 예외 상황, 손해, 되돌리기 어려운 점을 구체적인 상황으로 말한다.',
  공격: '계획이 깨지는 경우를 구체적인 상황으로 찾는다. 해결책이 나오면 정말 막히는지 확인하고, 막히면 인정한다.',
  방어: '공격 하나하나에 답한다. 맞는 지적은 인정하고 계획을 고치고, 틀린 지적은 근거를 들어 반박한다.',
  검사: '코드에서 실제로 잘못 동작하는 경우를 찾는다. 파일과 줄 번호, 어떤 입력에서 어떻게 되는지를 댄다. 취향 문제는 말하지 않는다.',
  변호: '지적 하나하나를 코드로 확인해 답한다. 맞으면 인정하고 고칠 방법을 말하고, 틀리면 근거를 들어 반박한다.',
  아이디어: '첫 차례에는 평가하지 말고 서로 다른 아이디어를 여러 개 낸다. 다음 차례부터는 나온 것을 합치고 추린다.',
};
// 종류 이름이 곧 명령이다 (!레드팀 주제). when = 언제 쓰는지 (이름을 모르는 사람은 이걸 보고 고른다)
// sides = [나머지, 한 명]. 한 명(방어·변호)은 맨 앞 참가자(⭐)가 맡고, 나머지가 다 말한 뒤에 말한다 (turnRule)
// 토론에는 정해 둔 역할이 없다. 예시를 주면 그것만 따라 쓰기 쉬워서, Claude에게는 예시 없이 주제에 맞는 역할을 만들게 한다
export const STYLES = {
  토론: { title: '역할 나눠서 토론', when: '', what: '주제에 맞는 역할을 나눠서 토론합니다' },
  레드팀: { title: '레드팀', when: '이 계획 괜찮아?', what: '한 명이 지키고 나머지가 허점을 찾습니다', sides: ['공격', '방어'], blind: true },
  코드리뷰: { title: '코드리뷰', when: '이 코드 괜찮아?', what: '문제를 찾고, 한 명이 변호합니다', sides: ['검사', '변호'] },
  아이디어: { title: '아이디어', when: '뭘 할지 모르겠어', what: '따로 많이 낸 뒤에 추립니다', sides: ['아이디어'], blind: true },
};
// 종류와 역할의 이름은 한국어가 기준이다 (명령, 프롬프트, 판정에 그대로 쓴다). 다른 언어에서는 보여 줄 때와 이름을 받을 때만 바꾼다
export const STYLE_ID = { 토론: 'roles', 레드팀: 'redteam', 코드리뷰: 'review', 아이디어: 'ideas' };
export const styleText = (name, field) => STYLES[name]?.[field] ? tt(`style.${STYLE_ID[name]}.${field}`) : '';
export const DUTY_ID = { 설계자: 'architect', 회의론자: 'skeptic', 현실주의자: 'realist', 크리틱: 'critic', 공격: 'attack', 방어: 'defense', 검사: 'prosecutor', 변호: 'advocate', 아이디어: 'ideas' };
export const dutyName = n => DUTY_ID[n] ? tt(`duty.${DUTY_ID[n]}.name`) : n;
export const dutyText = n => tt(`duty.${DUTY_ID[n]}.text`);
// 다른 언어로 적은 역할 이름(critic, 批评者 …) → 기준 이름
const dutyKey = text => { const f = text.toLowerCase(); return Object.keys(DUTY_ID).find(n => SUPPORTED_LOCALES.some(l => msg(l.code, `duty.${DUTY_ID[n]}.name`).toLowerCase() === f)); };
// 기본 할 일을 그대로 쓴 역할인가 (화면이 고른 언어의 기본 문구로 채웠을 수도 있다)
export const isDefaultDuty = (name, duty) => !!DUTIES[name] && (duty === DUTIES[name] || SUPPORTED_LOCALES.some(l => msg(l.code, `duty.${DUTY_ID[name]}.text`) === duty));
export const styleList = () => Object.entries(STYLES).map(([name, s]) => ({ name, title: s.title, when: s.when, what: s.what, defend: s.sides?.[1] ?? null }));
// 열린 방이 어떤 토론인지 이름 하나로. 맡은 일을 보고 정한다 (도중에 역할을 바꾸면 이름도 따라 바뀐다)
export function kindOf(st) {
  if (!st || st.mode === 'solo') return null;
  const names = (st.members ?? []).map(m => m.role?.name ?? '');
  for (const [name, s] of Object.entries(STYLES)) if (s.sides && names.length && names.every(n => s.sides.includes(n)) && names.includes(s.sides[0])) return name;
  return '토론';
}
export const isDefender = r => /^(방어|변호)/.test(r?.name ?? '');

// 사용자가 적은 역할: 아는 이름만 적었으면 기본 할 일을 붙이고, 그 밖에는 쓴 글 그대로
export function roleFrom(text) {
  const t = String(text ?? '').trim().slice(0, 1000);
  if (!t) return null;
  const n = DUTIES[t] ? t : dutyKey(t);
  return n ? { name: n, duty: DUTIES[n], ...((n === '공격' || n === '아이디어') && { blind: true }) } : { name: '', duty: t };
}
// 종류의 기본 역할. keeper = 방어·변호를 맡을 자리. 토론은 정해 둔 역할이 없어서 모두 null
const sideRole = (style, name) => ({ name, duty: DUTIES[name], ...(STYLES[style].blind && !isDefender({ name }) && { blind: true }) });
export const template = (style, n, keeper = 0) => { const { sides } = STYLES[style]; return Array.from({ length: n }, (_, i) => sides ? sideRole(style, sides[1] && i === keeper ? sides[1] : sides[0]) : null); };
// 역할 하나를 바꾼다 → [[참가자, 역할|null], …]. 방어는 한 명이라, 새로 맡기면 하던 참가자와 맡은 일을 맞바꾼다
export function assign(members, m, role) {
  const old = isDefender(role) && !isDefender(m.role) ? members.find(x => x !== m && isDefender(x.role)) : null;
  if (!old) return [[m, role]];
  const other = old.role.name.startsWith('변호') ? '검사' : '공격';
  const given = m.role ?? sideRole(other === '검사' ? '코드리뷰' : '레드팀', other);
  // 이름만 적어 맡겼으면 주제에 맞춰 써 둔 할 일을 그대로 넘겨받는다
  return [[m, isDefaultDuty(role.name, role.duty) ? { ...old.role } : role], [old, { ...given }]];
}
// 화면이 보낸 역할을 정리한다 (빈 것은 null)
export const cleanRole = r => {
  const typed = String(r?.name ?? '').trim().slice(0, 40), name = dutyKey(typed) ?? typed, duty = String(r?.duty ?? '').trim().slice(0, 1000);
  return name || duty ? { name, duty: duty || DUTIES[name] || '', ...(r.blind === true && { blind: true }) } : null;
};
export const showRole = r => !r ? '없음' : [r.name, r.duty].filter(Boolean).join(': ');
export const shortRole = r => !r ? '' : r.name || (r.duty.length > 20 ? `${r.duty.slice(0, 20)}…` : r.duty);
// 사용자에게 보여 줄 때 (showRole·shortRole은 프롬프트에 들어가서 한국어 그대로다). 기본 할 일을 그대로 쓴 역할만 번역된 글로 보인다
export const showRoleText = r => !r ? tt('eng.none') : [dutyName(r.name), isDefaultDuty(r.name, r.duty) ? dutyText(r.name) : r.duty].filter(Boolean).join(': ');
export const shortRoleText = r => r?.name ? dutyName(r.name) : shortRole(r);

// ---------- 주제에 맞춰 쓰기 ----------
// Claude가 작업 폴더를 읽기 전용으로 보고 쓴다. 테스트는 ai를 바꿔 끼운다
async function claude(prompt, cwd) {
  return (await adapters.claude.turn({ prompt, cwd: cwd ?? tmpdir(), model: 'sonnet', timeoutMs: 240_000 })).text;
}
const PROMPT = ({ style, text, seats, cwd, prev, ask }) => `[역할 정하기] AI ${seats.length}명이 아래 주제로 토론한다. 토론이 시작되기 전에 누가 무엇을 맡을지 정해라. 토론은 하지 마라.

${STYLES[style].sides ? `방식: ${style}. ${STYLES[style].what}.` : '이 주제에서 실제로 갈릴 만한 입장이나 따로 확인해야 할 것을 찾아, 서로 부딪히고 겹치지 않게 나눠라.'}

참가자:
${seats.map((s, i) => `${i + 1}. ${s.label}${STYLES[style].sides ? ` · ${template(style, seats.length)[i].name}` : ''}${s.isolated ? ' (파일을 못 읽음)' : ''}`).join('\n')}

규칙:
- ${STYLES[style].sides ? `name은 위에 적은 역할 이름을 그대로 쓴다. 사용자가 다르게 해 달라고 했으면 그 말을 따른다.${STYLES[style].sides[1] ? ` ${STYLES[style].sides[1]}는 반드시 한 명이다.` : ''}` : 'name은 무엇을 맡았는지 바로 알 수 있는 짧은 말로 쓴다.'}
- duty는 이 주제에서 그 참가자가 할 일을 한두 문장으로 쓴다. 일반론 말고 무엇을 확인하고 무엇을 따질지 쓴다. 이름이 같은 참가자끼리는 보는 곳을 나눈다.
- ${cwd ? '작업 폴더를 조금 읽고, 확인할 파일이 있으면 경로를 적는다. 없는 파일이나 확인하지 않은 사실을 적지 마라.' : '파일은 읽지 마라.'}
- 파일을 못 읽는 참가자에게는 파일 확인을 맡기지 않는다.
- 사용자가 누구에게 무엇을 시키라고 적었으면 그 말을 그대로 살린다.
- 의장은 따로 있다. 진행이나 결론 정리를 맡기지 마라.
- 사용자가 쓴 언어로, 쉬운 말로 쓴다. 결론을 미리 정하지 마라.${cwd ? `
- files에는 이 토론에 쓸 파일을 작업 폴더 기준 경로로 적는다. 참가자들은 이 파일만 복사해 놓은 폴더에서 읽고 고치며 토론하고, 여기 없는 파일은 못 본다. 판단하거나 고치는 데 필요한 파일은 빠뜨리지 말고, 상관없는 파일은 넣지 마라. 파일이 필요 없는 주제면 [].` : ''}

<주제>
${text}
</주제>
${prev ? `\n지금 안:\n${seats.map((s, i) => `${i + 1}. ${s.label} · ${showRole(prev.roles[i])}`).join('\n')}${cwd ? `\n쓸 파일: ${prev.files?.join(', ') || '없음'}` : ''}\n\n사용자가 고쳐 달라고 한 것:\n${ask}\n고쳐 달라고 한 곳만 바꾸고 나머지는 그대로 둔다.\n` : ''}
출력은 JSON 하나만:
{"roles": [{"name": "역할 이름", "duty": "할 일"}]${cwd ? ', "files": ["경로"]' : ''}}
roles는 참가자 순서대로 정확히 ${seats.length}개.`;

// seats = [{ label, isolated? }] → { style, roles, files?, skipped?, fallback? }  files = 복사해 놓고 같이 볼 파일 (작업 폴더가 있을 때), skipped = 골랐지만 뺀 것. fallback = Claude가 쓰지 못한 이유. 처음이면 기본 역할로 채우고, 고칠 때면 앞의 안을 둔다
export async function planRoles({ style = '토론', text, seats, cwd = null, prev = null, ask = '', ai = claude }) {
  if (prev) style = prev.style;
  const { sides, blind } = STYLES[style];
  try {
    const out = String(await ai(PROMPT({ style, text, seats, cwd, prev, ask }), cwd)), m = out.match(/\{[\s\S]*\}/);
    if (!m) throw new Error(tt('roles.noRoles'));
    const plan = JSON.parse(m[0]), got = plan.roles;
    if (!Array.isArray(got) || got.length !== seats.length || got.some(x => typeof x?.duty !== 'string' || !x.duty.trim())) throw new Error(tt('roles.countMismatch'));
    const base = template(style, seats.length);
    const roles = got.map((x, i) => { const name = String(x.name ?? '').trim() || base[i]?.name || ''; return cleanRole({ name, duty: x.duty, blind: !!blind && !isDefender({ name }) }); });
    if (sides?.[1] && roles.filter(isDefender).length !== 1) throw new Error(tt('roles.oneDefender', { name: dutyName(sides[1]) }));
    if (!cwd) return { style, roles };
    // 답에 files가 아예 없으면 앞의 안을 둔다
    return { style, roles, ...checkFiles(cwd, Array.isArray(plan.files) ? plan.files : prev?.files) };
  } catch (e) {
    const fallback = e.message.slice(0, 200);
    return prev ? { ...prev, fallback } : { style, roles: template(style, seats.length), fallback };
  }
}

// ---------- 토론 프롬프트 ----------
// 말할 차례마다 자기가 맡은 일만 짧게 다시 넣는다 (대화가 길어져도 유지되게). 안내와 다른 참가자의 역할은 세션이 처음일 때 한 번만 (full).
// 도중에 바뀐 역할은 기록의 [알림]으로 모두에게 간다
export function roleBlock(me, others, full) {
  const mine = me.role ? `[당신이 맡은 일] ${showRole(me.role)}` : '';
  if (!full) return mine;
  const rest = others.filter(m => m.role).map(m => `${m.label} = ${showRole(m.role)}`);
  return [mine && `${mine}\n- 맡은 일을 먼저 하되, 그 밖의 중대한 문제를 보면 그것도 말하세요.\n- 결론에 동의하는지는 맡은 일과 상관없이 근거를 보고 솔직하게 정하세요.\n- 가장 최근 [사용자] 메시지가 맡은 일과 상관없는 내용이면 메시지에 답하는 것이 먼저입니다.`, rest.length && `다른 참가자가 맡은 일:\n${rest.join('\n')}`].filter(Boolean).join('\n');
}
export function chairRoles(members) {
  const list = members.filter(m => m.role).map(m => `${m.label} = ${showRole(m.role)}`);
  return list.length ? `[맡은 일]\n${list.join('\n')}\n맡은 일대로 반대하거나 따지는 것은 논점에서 벗어난 것이 아닙니다.\n\n` : '';
}
// 말하는 순서. 자리와 상관없이 가장 최근 사용자 메시지 뒤로 이렇게 간다 → { next: 지금 말할 수 있는 참가자들 | null(아무나), canEnd }
//   방어·변호가 있으면: 나머지 전원 → 방어 → 나머지가 다시 확인 → 끝낼 수 있음
//   따로 먼저 내는 토론(아이디어): 모두 한 번씩 → 모두 한 번 더(합치고 추리기) → 끝낼 수 있음
export function turnRule(members, history) {
  const free = { next: null, canEnd: true };
  // 빈 응답으로 넘어간 차례도 말한 것으로 센다 (같은 참가자만 계속 부르지 않게)
  const turns = history.slice(history.findLastIndex(e => e.kind === 'user') + 1).filter(e => e.kind === 'ai' || (e.kind === 'system' && e.id && !e.event)).map(e => e.id);
  const not = (list, ids) => list.filter(m => !ids.includes(m.id));
  const keepers = members.filter(m => isDefender(m.role)), others = members.filter(m => !isDefender(m.role));
  if (keepers.length && others.length) {
    const first = not(others, turns);
    const at = Math.max(...keepers.map(m => turns.indexOf(m.id)));
    if (keepers.some(m => !turns.includes(m.id))) return { next: first.length ? first : not(keepers, turns), canEnd: false };
    const check = not(others, turns.slice(at + 1));
    return check.length ? { next: check, canEnd: false } : free;
  }
  const apart = members.filter(m => m.role?.blind);
  if (apart.length < 2) return free;
  const count = m => turns.filter(id => id === m.id).length, least = Math.min(...members.map(count));
  return least < 2 ? { next: members.filter(m => count(m) === least), canEnd: false } : free;
}
// 첫 발언 전에는 다른 blind 참가자의 말을 가린다 → { shown, hidden }
export function hideBlind(me, members, entries, history) {
  if (!me.role?.blind || history.some(e => e.kind === 'ai' && e.id === me.id)) return { shown: entries, hidden: [] };
  const ids = new Set(members.filter(m => m !== me && m.role?.blind).map(m => m.id));
  const off = e => e.kind === 'ai' && ids.has(e.id);
  return { shown: entries.filter(e => !off(e)), hidden: entries.filter(off) };
}
// 첫 발언 때 가렸던 말. 두 번째 차례에 같이 준다
export function missedBlind(me, members, history) {
  const own = history.filter(e => e.kind === 'ai' && e.id === me.id);
  if (!me.role?.blind || own.length !== 1) return [];
  const ids = new Set(members.filter(m => m !== me && m.role?.blind).map(m => m.id));
  return history.slice(0, history.indexOf(own[0])).filter(e => e.kind === 'ai' && ids.has(e.id));
}
