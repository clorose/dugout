// Codex를 켜 둔 채 쓰는 1:1 작업 (debate.mjs): `codex app-server`에 JSON-RPC로 말을 넣는다. 스레드(대화) 하나를 계속 쓴다.
//   모델·노력 수준·권한은 차례를 시작할 때(turn/start) 같이 넘긴다. 그래서 답하는 중에 바꾸면 다음 차례부터 적용된다
// 권한 (lib/perm.mjs) → Codex의 승인 정책 · 검토자 · 샌드박스. `codex exec`로 부를 때(adapters/codex.mjs)와 같다
//   read = never · read-only    ask = on-request · 사용자 · read-only (고치거나 실행하려면 묻는다)
//   edit = on-request · 사용자 · workspace-write (작업 폴더 안은 묻지 않고, 밖으로 나가려면 묻는다)
//   auto = on-request · 검토 AI · workspace-write    full = never · 샌드박스 없음
//   full이어도 직접 하는 머지·푸시를 막을 때(guard)는 untrusted: 명령마다 lycao에 묻게 하고, 막을 것이 아니면 사용자에게 묻지 않고 바로 허락한다
//   어떤 권한이든 명령 직전의 훅(lib/codex-hook.mjs)이 먼저 본다. 훅이 걸리지 않는 Codex면 lycao를 거치지 않는 길이 없게 auto는 사용자에게 묻고, full은 untrusted로 한다
import { gitDenied, hooked, hookFor } from './codex-hook.mjs';
import { leakOut } from './leak.mjs';
import { turnClock, rpcProcess } from './live-core.mjs';
import { splitEffort } from './effort.mjs';
import { ownVisuals } from './visuals.mjs';
import { tt } from './i18n.mjs';
import { wideSearch } from './wide-search.mjs';

const READ_ONLY = { type: 'readOnly', networkAccess: false }, OPEN = { type: 'dangerFullAccess' };
const policy = (perm, workspace, guarded, hook) => ({
  read: { approvalPolicy: 'never', approvalsReviewer: 'user', sandboxPolicy: READ_ONLY },
  ask: { approvalPolicy: 'on-request', approvalsReviewer: 'user', sandboxPolicy: READ_ONLY },
  edit: { approvalPolicy: 'on-request', approvalsReviewer: 'user', sandboxPolicy: workspace },
  auto: { approvalPolicy: 'on-request', approvalsReviewer: hook ? 'auto_review' : 'user', sandboxPolicy: workspace },
  full: { approvalPolicy: guarded || !hook ? 'untrusted' : 'never', approvalsReviewer: 'user', sandboxPolicy: OPEN },
})[perm];

// defaults(모델) → { model, effort } 고르지 않았을 때 쓸 것. 한 번 고른 모델은 스레드에 남아서, 기본으로 돌아가려면 이름을 넘겨야 한다
//   onStep = 답하는 동안 한 말과 한 일 (lib/steps.mjs의 put에 그대로 넣는 모양)
export function openCodex({ bin = 'codex', cwd, sessionId, fork, model: spec, perm = 'edit', temp = false, sandbox, env, visuals, guard, defaults = () => ({}), onAsk = () => {}, onAskGone = () => {}, onStep = () => {}, onPacking = () => {}, onCompact = () => {} }) {
  const now = { ...splitEffort(spec), perm }, items = new Map(); // items = 진행 중인 파일 수정 (허락을 물을 때 무엇을 고치는지 보여 준다)
  const pushed = []; // 일하는 중에 넣었고 아직 대화에 안 들어간 말 [{ text, onRead }]
  let begun = false, workspace = null, thread = null, turnId = null, reply = null, base = null, last = null, started = null; // base, last = 이번 차례 앞과 지금까지의 토큰 (스레드 전체의 합으로 온다)
  let size = null; // 대화에 든 양
  let hook = false; const pre = hookFor(guard?.where); // hook = 명령 직전의 훅이 걸렸다
  let turnPerm = null, again = false, carry = null; // 이번 차례를 시작한 권한, 끊고 다시 시키는 중인가, 끊은 차례에 쓴 양
  const zero = { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0 }, less = (a, b) => Object.fromEntries(Object.keys(zero).map(k => [k, (a[k] ?? 0) - (b?.[k] ?? 0)]));
  const added = c => (c.kind?.type === 'add' ? c.diff.replace(/^(?=.)/gm, '+') : c.diff);
  // 파일을 읽기만 하는 명령은 읽기로 보여 준다
  const says = new Map(), thoughts = new Map(); // 지금 나오는 말: 항목 id → 글, 생각의 요약: 항목 id → [글] (OpenAI가 안 주는 모델이 많다. 2026-12-23에 gpt-6.1-sol은 빈 목록으로 왔다)
  const doing = i => {
    const acts = i.commandActions ?? [];
    return i.type === 'commandExecution' ? (acts.length && acts.every(a => a.type === 'read') ? { tool: 'Read', input: { path: acts.map(a => a.path ?? a.name).join(' ') } } : { tool: 'Bash', input: { command: acts.map(a => a.command).filter(Boolean).join('; ') || i.command } })
      : i.type === 'fileChange' ? { tool: 'Edit', input: { path: (i.changes ?? []).map(c => c.path).join(' ') } }
      : i.type === 'webSearch' ? { tool: 'WebSearch', input: { query: i.query } }
      : i.type === 'mcpToolCall' ? { tool: `${i.server}:${i.tool}` } : null;
  };
  // 선택지로 묻기: Codex는 말에 questions를 붙여 보내고, 답이 올 때까지 기다리거나(sleep) 다른 일을 한다. 답은 일하는 중에 넣는 말로 준다 (2026-12-24에 codex 0.179로 확인)
  const choose = i => {
    says.delete(i.id); onStep({ id: i.id, text: '' }); // 묻는 말은 선택지 상자에 나온다
    const say = (yes, { answers, text }) => p.call('turn/steer', { threadId: thread, expectedTurnId: turnId, input: [{ type: 'text', text: text ?? (yes && answers ? Object.entries(answers).map(x => x.join(' → ')).join('\n') : tt('sys.askDeniedAi')), text_elements: [] }] }).catch(() => {});
    clock.ask(i.id, say, true);
    onAsk({ id: i.id, tool: 'AskUserQuestion', input: { questions: i.questions.map(q => ({ question: q.title, options: (q.options ?? []).map(label => ({ label })) })) } });
  };
  const watch = (method, e) => {
    if (method === 'item/agentMessage/delta') { const text = (says.get(e.itemId) ?? '') + e.delta; says.set(e.itemId, text); return onStep({ id: e.itemId, text }); }
    if (method === 'item/reasoning/summaryTextDelta') { const l = thoughts.get(e.itemId) ?? []; l[e.summaryIndex] = (l[e.summaryIndex] ?? '') + e.delta; thoughts.set(e.itemId, l); return onStep({ id: e.itemId, think: l.filter(Boolean).join('\n\n') }); }
    if (method !== 'item/started' && method !== 'item/completed') return;
    const i = e.item, end = method === 'item/completed', d = doing(i);
    if (i.type === 'agentMessage' && end && i.questions?.length) return choose(i);
    if (i.type === 'agentMessage' && end) { says.delete(i.id); if (i.text) onStep({ id: i.id, text: i.text }); }
    else if (i.type === 'reasoning' && end) { thoughts.delete(i.id); if (i.summary?.length) onStep({ id: i.id, think: i.summary.join('\n\n') }); }
    else if (d) onStep({ id: i.id, ...d, ...(end && { done: true, failed: i.status !== 'completed' }) });
  };
  const clock = turnClock({ name: bin, onAskGone, kill: () => p.kill(), interrupt: () => { if (turnId) p.call('turn/interrupt', { threadId: thread, turnId }).catch(() => {}); } });
  const p = rpcProcess({
    bin, args: ['app-server', ...pre.args], cwd, sandbox, env: { ...env, ...pre.env },
    onGone: e => { clock.end(e); },
    onCall(method, q, answer, fail, rid) {
      const tool = method === 'mcpServer/elicitation/request' && q._meta?.codex_approval_kind === 'mcp_tool_call' ? [q.serverName, q._meta.tool_name ?? q._meta.tool_title].filter(Boolean).join(':') || 'MCP' : null; // MCP 도구를 써도 되는지. MCP 서버가 스스로 묻는 것은 아니다
      const mine = q.threadId === thread, kind = tool ? 'MCP' : { 'item/commandExecution/requestApproval': 'Bash', 'item/fileChange/requestApproval': 'Edit', 'item/permissions/requestApproval': 'Permission' }[method];
      if (!kind) return fail('unsupported');
      const say = yes => answer(tool ? { action: yes ? 'accept' : 'decline', content: yes ? {} : null, _meta: null } : kind === 'Permission' ? { permissions: yes ? q.permissions : {}, scope: 'turn' } : { decision: yes ? 'accept' : 'decline' });
      if (now.perm === 'read' || !mine && now.perm !== 'full') return say(false); // 하위 에이전트의 것은 전체 액세스에서만 허락한다
      if (kind === 'Bash' && wideSearch(q.commandActions?.map(a => a.command).filter(Boolean).join('\n') || q.command, q.cwd ?? cwd)) return say(false); // 컴퓨터 전체 검색
      const leak = tool ? leakOut(`mcp__${q.serverName}__${q._meta.tool_name ?? ''}`, q._meta.tool_params ?? {}, q.cwd ?? cwd) : kind === 'Bash' && leakOut('Bash', { command: q.command || q.commandActions?.map(a => a.command).filter(Boolean).join('\n') }, q.cwd ?? cwd); // 비밀값이 나가는 것 (lib/leak.mjs)
      if (leak) { say(false); s.push(`${tt('tag.notice')} ${tt(`sys.secretAi.${leak}`)}`).catch(() => {}); return; }
      const direct = kind === 'Bash' && guard?.check(q.command || q.commandActions?.map(a => a.command).filter(Boolean).join('\n'), q.cwd ?? cwd); // 직접 하는 머지·푸시 (lib/own-git.mjs)
      if (direct) { say(false); if (!direct.end) s.push(`${tt('tag.notice')} ${tt('sys.ownGitAi')}`).catch(() => {}); return; } // 거절에는 까닭을 못 붙여서 말로 알린다
      if (now.perm === 'full') return say(true);
      const changes = kind === 'Edit' ? items.get(q.itemId)?.changes ?? [] : [], id = `${turnId}-${rid}`;
      if (visuals && kind === 'Edit' && !q.grantRoot && changes.every(c => !c.kind?.move_path) && ownVisuals(visuals, changes.map(c => c.path))) return say(true); // 답에 띄울 그림·HTML을 만드는 것 (lib/visuals.mjs)
      if (again) return say(false);
      clock.ask(id, say);
      if (now.perm === 'auto' && turnPerm !== 'auto') return rejudge();
      if (tool) return onAsk({ id, tool, note: q.message, input: { command: JSON.stringify(q._meta.tool_params ?? {}, null, 2) } }); // 넘기는 값을 다 보여 준다
      onAsk({ id, tool: kind, note: q.reason, input: kind === 'Bash' ? { command: q.commandActions?.map(a => a.command).filter(Boolean).join('\n') || q.command || q.reason || '' }
        : kind === 'Edit' ? { file_path: changes.map(c => c.path).join('\n') || q.grantRoot || q.reason || '', diff: changes.filter(c => c.diff).map(added).join('\n') } : { reason: q.reason, ...q.permissions } });
    },
    onNote(method, e) {
      if (method === 'hook/completed') { const c = gitDenied(e.run); if (c) guard?.denied?.(c); return; } // 하위 에이전트가 한 것도 센다
      if (e.threadId !== thread) return; // 하위 에이전트의 스레드
      // 넣은 말이 대화에 들어간 자리. 답을 쓰던 중이면 그 뒤에 온다 (2026-12-23에 실제 codex로 확인)
      if (method === 'item/started' && e.item.type === 'userMessage') { const text = (e.item.content ?? []).map(c => c.text ?? '').join(''), i = pushed.findIndex(x => x.text === text); if (i >= 0) pushed.splice(i, 1)[0].onRead(); return; }
      watch(method, e);
      // 대화를 압축했다 (/compact나 Codex가 스스로). 줄인 뒤의 양은 알려 주지 않는다 (2026-12-31에 codex 0.179.0으로 확인)
      if (e.item?.type === 'contextCompaction') { const end = method === 'item/completed'; onPacking(!end); if (end) { onCompact({ from: size, to: null }); size = null; } return; }
      if (method === 'turn/started') { turnId = e.turn.id; begun = true; }
      else if (method === 'item/started' && e.item.type === 'fileChange') items.set(e.item.id, e.item);
      else if (method === 'item/completed' && e.item.type === 'agentMessage' && e.item.text?.trim()) { if (!reply || e.item.phase === 'final_answer' || reply.phase !== 'final_answer') reply = e.item; }
      else if (method === 'item/completed' && e.item.type === 'exitedReviewMode' && e.item.review?.trim()) reply = { text: e.item.review, phase: 'final_answer' }; // /review의 결과
      else if (method === 'thread/tokenUsage/updated') { size = e.tokenUsage.last?.inputTokens || size; if (!turnId || e.turnId !== turnId) return; last = e.tokenUsage.total; base ??= less(last, e.tokenUsage.last); }
      else if (method === 'model/rerouted') now.used = e.toModel;
      else if (method === 'turn/completed') {
        onPacking(false); // 압축하다 실패하면 끝났다는 줄이 없다
        const t = e.turn, one = less(last ?? zero, base), text = reply?.text.trim() ?? ''; base = last = null; turnId = null; items.clear();
        const u = Object.fromEntries(Object.keys(zero).map(k => [k, (one[k] ?? 0) + (carry?.[k] ?? 0)])); carry = null;
        if (again) { again = false; if (clock.busy) { carry = u; return begin(`${tt('tag.notice')} ${tt('sys.askAgainAi')}`).catch(e => clock.end(new Error(tt('err.codexError', { msg: e.message })))); } }
        if (t.status === 'failed' || t.status === 'interrupted') return clock.end(new Error(tt('err.codexError', { msg: t.error?.message ?? t.status })));
        clock.end(null, { text, sessionId: thread, usage: { model: now.used, input: u.inputTokens, cached: u.cachedInputTokens, output: u.outputTokens, ...(now.effort && { effort: now.effort }) } });
      }
    },
  });
  // 스레드를 연다. 작업 폴더 샌드박스로 열어서, 사용자의 Codex 설정(더 쓸 수 있는 폴더, 네트워크)이 든 정책을 받아 둔다
  const open = async () => {
    await p.call('initialize', { clientInfo: { name: 'lycao', title: 'lycao', version: '0' }, capabilities: null }); p.note('initialized');
    hook = hooked(await p.call('hooks/list', { cwds: [cwd] }).catch(() => null)); // 훅이 없는 옛 Codex는 오류로 답한다
    const o = { cwd, sandbox: 'workspace-write', approvalPolicy: 'on-request', approvalsReviewer: 'user', ...(temp && { ephemeral: true }) }; // temp = 세션을 남기지 않는다 (lib/ask.mjs)
    const r = await (sessionId ? p.call(fork ? 'thread/fork' : 'thread/resume', { threadId: sessionId, excludeTurns: true, ...o }) : p.call('thread/start', o));
    thread = r.thread.id; workspace = visuals && r.sandbox?.type === 'workspaceWrite' ? { ...r.sandbox, writableRoots: [...r.sandbox.writableRoots ?? [], visuals] } : r.sandbox;
  };
  const begin = text => {
    const d = defaults(now.model), model = now.model ?? d.model; now.used = model; turnPerm = now.perm;
    return p.call('turn/start', { threadId: thread, input: [{ type: 'text', text, text_elements: [] }], ...(model && { model }), ...((now.effort ?? d.effort) && { effort: now.effort ?? d.effort }), ...policy(now.perm, workspace, !!guard, hook) });
  };
  // 권한은 차례를 시작할 때 정해진다. 일하는 중에 대신 승인으로 바꿨는데 물을 것이 생기면, 그 차례를 끊고 새 권한으로 이어서 하게 한다
  const rejudge = () => { again = true; clock.settle(false); p.call('turn/interrupt', { threadId: thread, turnId }).catch(() => {}); };
  const isSkill = async name => (await p.call('skills/list', { cwds: [cwd] }).catch(() => ({}))).data?.some(x => x.skills?.some(k => k.name === name && k.enabled !== false));
  const s = {
    now, get alive() { return p.alive; }, get sessionId() { return begun ? thread : null; }, kill: p.kill, close: p.close, answer: clock.answer,
    async turn(prompt, timeoutMs) {
      if (!p.alive) throw new Error(tt('err.liveGone'));
      if (clock.busy) throw new Error(tt('err.liveBusy'));
      const done = clock.begin(timeoutMs); reply = null; pushed.length = 0;
      try {
        await (started ??= open());
        now.used = now.model ?? defaults(now.model).model; carry = null; again = false;
        const [, cmd, rest = ''] = prompt.match(/^\/([\w:-]+)(?:\s+([\s\S]*))?$/) ?? [];
        if (cmd === 'compact') return await p.call('thread/compact/start', { threadId: thread }), done;
        if (cmd === 'review') return await p.call('review/start', { threadId: thread, target: rest ? { type: 'custom', instructions: rest } : { type: 'uncommittedChanges' } }), done;
        const text = cmd && await isSkill(cmd) ? `$${cmd} ${rest}`.trim() : prompt; // Codex는 스킬을 $이름으로 부른다
        await begin(text);
      } catch (e) { clock.end(new Error(tt('err.codexError', { msg: e.message }))); }
      return done;
    },
    // 일하는 중에 말을 넣는다. 그사이 차례가 끝났으면 Codex가 거절한다
    //   onRead = 대화에 들어갔다
    async push(text, onRead = () => {}) {
      if (!turnId) throw new Error(tt('err.liveGone'));
      const x = { text, onRead }; pushed.push(x);
      try { await p.call('turn/steer', { threadId: thread, expectedTurnId: turnId, input: [{ type: 'text', text, text_elements: [] }] }); }
      catch (e) { const i = pushed.indexOf(x); if (i >= 0) pushed.splice(i, 1); throw e; }
    },
    async set({ model: spec, perm } = {}) {
      if (spec !== undefined) Object.assign(now, splitEffort(spec));
      if (perm) { now.perm = perm; if (perm === 'read' || perm === 'full') clock.settle(perm === 'full'); if (perm === 'auto' && turnPerm !== 'auto' && clock.asking) rejudge(); }
    },
  };
  return s;
}
