// 진행 상황: 켜 둔 AI가 답하는 동안 한 말과 한 일(읽은 파일, 실행한 명령 등)을 모은다 (debate.mjs가 1:1 작업에서 쓴다)
//   답하는 동안은 방 폴더의 progress.json에 적어 웹이 바로 보여 주고, 답이 끝나면 기록의 steps로 옮긴다
//   웹에서만 보여 준다. Discord와 다른 AI에게는 넘기지 않는다
// 한 단계 = { text } 말 | { think } 생각(AI가 주는 요약) | { tool: 종류나 도구 이름, what: 무엇을, done?, failed? }
const KIND = { Bash: 'run', Read: 'read', Grep: 'search', Glob: 'search', Edit: 'edit', Write: 'edit', NotebookEdit: 'edit', WebFetch: 'web', WebSearch: 'web', Task: 'agent', Agent: 'agent', TodoWrite: 'plan', ToolSearch: 'plan', EnterPlanMode: 'plan', ExitPlanMode: 'plan', AskUserQuestion: 'ask' };
const KEEP = 80, WHAT = 200; // 기록에 남기는 단계 수, 한 일의 길이. 한 말과 생각은 자르지 않는다
const clip = (t, n) => t.length > n ? `${t.slice(0, n)}…` : t;
const target = (i = {}) => i.command ?? i.file_path ?? i.notebook_path ?? i.url ?? i.query ?? i.pattern ?? i.path ?? i.description ?? i.questions?.[0]?.question ?? '';

// 도구 한 번을 짧게 → { tool, what }. 서브에이전트가 하는 일을 한 줄로 보일 때 쓴다. AI가 적은 설명이 있으면 그것을, 파일은 이름만
export const brief = (tool, i) => ({ tool: KIND[tool] ?? tool, what: clip(String(i?.description ?? i?.file_path?.split(/[\\/]/).pop() ?? bareCommand(target(i))).replace(/\s+/g, ' ').trim(), WHAT) });

// 열린 대화의 기록에서 읽은 것(lib/transcript.mjs, lib/codex-sessions.mjs) 다듬기. 화면에 보일 때만 쓴다
//   도구를 쓴 줄은 한 번에 수백 개라서 5개를 말 하나로 센다. 그래야 한 쪽에 대화가 남는다
export const weigh = items => items.reduce((n, x) => n + (['begin', 'took'].includes(x.role) ? 0 : x.role === 'tool' ? .2 : 1), 0);
export function lastPage(items, limit) { // 끝에서 limit만큼이 시작하는 자리
  let i = items.length, n = 0;
  while (i > 0 && (n += weigh([items[i - 1]])) <= limit + 1e-6) i--;
  return i;
}
//   차례가 시작한 때(begin)부터 마지막 답(end)까지를 그 답에 걸린 초(took)로 붙인다. 기록에 걸린 시간이 있으면(role 'took') 그것을 쓴다
export function timed(items) {
  let from = null, last = null;
  for (const x of items) {
    if (x.begin || x.role === 'begin') { from = x.ts; last = null; }
    else if (x.role === 'took') { if (last) last.took = x.took; from = last = null; }
    else if (x.role === 'ai') { if (x.end && from && x.ts >= from) { if (last) delete last.took; x.took = Math.round((x.ts - from) / 1000); } last = x; }
  }
  return items.filter(x => !['begin', 'took'].includes(x.role)).map(({ begin, end, ...x }) => x);
}

// 화면에 보일 명령: 맨 앞의 `cd 폴더 &&`를 뺀다. 줄이 짧아서 정작 실행한 명령이 가려진다. 허락을 물을 때는 쓰지 않는다 (전부 보여 준다)
export const bareCommand = t => String(t).replace(/^\s*cd\s+(?:"[^"]*"|'[^']*'|(?:\\.|[^\s;&|\\"'])+)[ \t]*(?:;|&&|\n)\s*(?=\S)/, '');

// short(글) = 작업 폴더의 경로를 짧게 하는 함수    pics(글, 앞에서 얻은 것) = 말에 적힌 그림을 복사해 두는 함수 (lib/visuals.mjs). 얻은 것은 그 말의 vis가 된다
export function stepLog(short = t => t, pics = null) {
  let all = new Map();
  return {
    // { id, text } = 지금까지 한 말 전체 | { id, think } = 지금까지 한 생각 전체 | { id, tool, input } = 도구를 쓰기 시작 | { id, done, failed } = 끝남
    put({ id, text, think, tool, input, done, failed }) {
      const s = all.get(id);
      if (text != null) all.set(id, { ...(s?.vis && { vis: s.vis }), text });
      else if (think != null) all.set(id, { think });
      else if (tool) all.set(id, { ...s, tool: KIND[tool] ?? tool, what: clip(short(bareCommand(target(input))).replace(/\s+/g, ' ').trim(), WHAT) });
      if (done && all.get(id)?.tool) Object.assign(all.get(id), { done: true, ...(failed && { failed: true }) });
    },
    list: () => [...all.values()].filter(s => { if (pics && s.text) { const vis = pics(s.text, s.vis); if (vis) s.vis = vis; } return s.tool || (s.text ?? s.think).trim(); }),
    clear() { all = new Map(); },
    // 기록에 남길 것을 꺼내고 비운다. 마지막에 한 말이 답(reply)과 같으면 뺀다 → { steps, stepsCut? } | {}
    take(reply = '') {
      const l = this.list(); this.clear();
      if (l.at(-1)?.text?.trim() === reply.trim()) l.pop();
      return keep(l);
    },
    // 일하는 중에 새 말을 읽었다: 거기까지를 꺼낸다. 아직 도는 도구는 남겨 두고 다음에 꺼낸다 → { steps, stepsCut? } | {}
    split() {
      const l = this.list().filter(s => !s.tool || s.done);
      all = new Map([...all].filter(([, s]) => s.tool && !s.done));
      return keep(l);
    },
  };
}
// 기록에 남길 모양으로 줄인다
function keep(l) {
  const steps = l.slice(-KEEP).map(({ done, ...s }) => s.text != null ? { text: s.text.trim(), ...(s.vis && { vis: s.vis }) } : s.think != null ? { think: s.think.trim() } : s);
  return steps.length ? { steps, ...(l.length > KEEP && { stepsCut: l.length - KEEP }) } : {};
}
