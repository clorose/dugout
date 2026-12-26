// 대화 기록 한 건을 Discord 메시지로 바꾼다.
import { plainVisuals } from '../lib/visuals.mjs';
import { dutyName } from '../lib/roles.mjs';
import { proposalLabel, voteLabel } from '../lib/room.mjs';
import { tt } from '../lib/i18n.mjs';
export const LIMIT = 2000;

// 긴 글을 줄 단위로 나눈다. 코드 블록 중간에서 잘리면 닫고 다음 조각에서 다시 연다
export function split(text, max = LIMIT) {
  const out = []; let cur = '', fence = null;
  const room = () => max - (fence ? 4 : 0);
  const flush = () => { if (cur.trim()) out.push(fence ? `${cur}\n\`\`\`` : cur); cur = fence ?? ''; };
  for (let line of text.split('\n')) {
    const mark = line.match(/^\s*```(.*)$/);
    // 여는 줄은 다음 조각에서 그대로 다시 쓰므로 언어 이름만 남긴다
    const opens = mark && !fence && !mark[1].includes('`');
    const closes = mark && fence && !mark[1].trim();
    const extra = opens ? 4 : 0; // 이 줄로 블록이 열리면 닫는 자리도 남겨 둔다
    const limit = closes ? max : room(); // 닫는 줄은 남겨 둔 자리에 들어간다
    if (cur && cur !== fence && cur.length + 1 + line.length + extra > limit) flush();
    while (line.length + (cur ? cur.length + 1 : 0) + extra > (closes ? max : room())) {
      let n = room() - (cur ? cur.length + 1 : 0);
      if (/[\uD800-\uDBFF]/.test(line[n - 1])) n--; // 이모지 중간에서 자르지 않게
      cur += (cur ? '\n' : '') + line.slice(0, n); line = line.slice(n); flush();
    }
    cur += (cur ? '\n' : '') + line;
    if (opens) fence = '```' + mark[1].trim().slice(0, 20); else if (closes) fence = null;
  }
  if (cur.trim() && cur !== fence) out.push(fence ? `${cur}\n\`\`\`` : cur);
  return out;
}
const quote = text => split(text, LIMIT - 4).map(t => `>>> ${t}`);
const small = text => split(text.replace(/\s*\n\s*/g, ' · '), LIMIT - 3).map(t => `-# ${t}`);

// 진행 상황(e.steps: 읽은 파일, 실행한 명령)은 올리지 않는다. 웹에서만 본다
// → [{ content, as?: 참가자, ping?: true }]  as가 없으면 봇 이름으로 보낸다
export function render(e, owner) {
  if (e.kind === 'ai') {
    const as = { cli: e.cli ?? e.id.replace(/-\d+$/, ''), label: e.role?.name ? `${e.label} · ${dutyName(e.role.name)}` : e.label }; // 맡은 일이 있으면 "Claude 2 · 공격"
    const parts = split(plainVisuals(e.text, t => tt('fmt.visual', { title: t }))); // 그림과 HTML은 보내지 않는다. 경로 대신 제목만
    if (e.proposal) parts.push(`**📌 ${proposalLabel(e.proposal.name)}**`, ...quote(e.proposal.text));
    else if (e.vote) parts.push(e.vote === '찬성' ? tt('fmt.voteYes') : e.vote === '반대' ? tt('fmt.voteNo') : `-# ${voteLabel(e.vote)}`);
    return parts.map(content => ({ content, as }));
  }
  // 의장: 경고는 눈에 띄게, 다음 발언자 지목은 작게, 그냥 계속이면 올리지 않는다
  if (e.kind === 'chair') {
    const as = { cli: 'chair', label: tt('common.chair') };
    if (e.warn) return split(`${tt('fmt.warn', { warn: e.warn })}${e.next ? tt('fmt.nextIs', { name: e.nextLabel ?? e.text.match(/다음은 (.+) 님\./)?.[1] ?? e.next }) : ''}`).map(content => ({ content, as }));
    // 예전 기록에는 ended·nextLabel이 없어서 글로 가린다
    if (e.ended ?? e.text?.startsWith('쟁점이 정리돼')) return [{ content: `🔨 ${e.text}`, as }];
    if (e.next) return small(e.text).map(content => ({ content, as }));
    return [];
  }
  if (e.kind === 'user') return split(`${tt('fmt.fromElsewhere')}\n${e.text}`).map(content => ({ content }));
  if (e.kind === 'end') {
    // 직접 멈춘 토론은 알리지 않는다
    const ping = e.status !== 'aborted';
    const icon = { consensus: '✅', 'max-rounds': '⏸️', aborted: '⏹️' }[e.status] ?? '⚠️';
    const parts = split(`${ping ? `<@${owner}> ` : ''}${icon} **${e.text}**`).map((content, i) => ({ content, ping: ping && i === 0 }));
    if (e.proposal) parts.push(...quote(e.proposal.text).map(content => ({ content })));
    if (e.tally) parts.push(...small(e.tally).map(content => ({ content })));
    return parts;
  }
  if (e.event === 'did') return []; // 일하는 중에 새 말을 읽기 전까지 한 일. 진행 상황이라 올리지 않는다
  // 작업 모드에서 차례가 끝남: 주인을 불러 바뀐 파일을 보여 준다
  if (e.event === 'changes') {
    const [head, ...files] = (e.text ?? '').split('\n');
    return split(`<@${owner}> 📝 **${head}**${files.length ? `\n\`\`\`diff\n${files.join('\n')}\n\`\`\`\n${tt('fmt.changesHint')}` : ''}`)
      .map((content, i) => ({ content, ping: i === 0 }));
  }
  // 토론에서 바뀐 파일: 바로 앞의 결론에서 이미 주인을 불렀다
  if (e.event === 'pick') {
    const [head, ...rest] = (e.text ?? '').split('\n');
    return split(`📦 **${head}**${rest.length ? `\n\`\`\`diff\n${rest.join('\n')}\n\`\`\`` : ''}${e.patch ? `\n\`\`\`diff\n${e.patch.replace(/```/g, "'''").slice(0, 6000)}${e.patch.length > 6000 ? tt('fmt.restOnWeb') : ''}\n\`\`\`` : ''}\n-# ${e.files?.length ? tt('fmt.pickTake') : ''}${tt('fmt.pickHint')}`).map(content => ({ content }));
  }
  // 도구를 써도 되는지 묻는다: 주인을 불러 답하게 한다
  if (e.event === 'ask') {
    if (e.form) return split(`<@${owner}> ${e.form === 'plan' ? '📋' : '❓'} **${e.text}**\n${e.what}\n${tt(e.form === 'plan' ? 'fmt.planHint' : 'fmt.pickAskHint')}`).map((content, i) => ({ content, ping: i === 0 }));
    const code = (t, lang = '') => t ? `\n\`\`\`${lang}\n${t.replace(/```/g, "'''")}\n\`\`\`` : '';
    return split(`<@${owner}> 🔐 **${e.text}**${e.why ? `\n${e.why}` : ''}${code(e.what)}${code(e.patch?.length > 1200 ? `${e.patch.slice(0, 1200)}\n${tt('ask.cut', { n: e.patch.length - 1200 })}` : e.patch, 'diff')}\n${tt('fmt.askHint')}`).map((content, i) => ({ content, ping: i === 0 }));
  }
  // 모드 전환 알림은 눈에 띄게 (리뷰용 diff는 AI에게만 넘기고 스레드에는 올리지 않는다)
  if (e.event === 'mode') return split(`🔀 **${e.text}**`).map(content => ({ content }));
  return small(e.text ?? '').map(content => ({ content }));
}

// 브리핑 DM. 번호는 답장할 때 쓴다 ("1/ 응 2/ 커밋해")
export function renderBriefing({ items, todos, more }) {
  const out = [];
  if (items.length) {
    out.push(tt('fmt.briefHead', { n: items.length + more }));
    items.forEach((x, i) => out.push(`**${i + 1}. ${x.projectName ?? x.title}** ${x.ask ? '❓ ' : ''}${x.line}${x.projectName ? `\n-# ${x.title}${x.status === 'merge' ? tt('fmt.briefMerge') : ''}${x.canReply ? '' : tt('fmt.briefReadOnly')}` : ''}${x.draft ? `\n> ${x.draft.replace(/\n/g, '\n> ')}` : ''}`));
    if (more) out.push(tt('fmt.briefMore', { n: more }));
  }
  if (todos.length) out.push(`${items.length ? '' : `${tt('fmt.briefNone')}\n`}${tt('fmt.todos')}\n${todos.map(t => `- **${t.projectName}** ${t.line}`).join('\n')}`);
  if (items.some(x => x.canReply)) out.push(tt('fmt.briefHint'));
  return out.join('\n');
}
