// Claude를 켜 둔 채 쓰는 1:1 작업 (debate.mjs). 차례마다 새로 띄우지 않고 stream-json으로 말을 넣는다.
//   모델·노력 수준·권한은 켜 둔 프로세스에 제어 신호로 바꾼다 (set_model, apply_flag_settings, set_permission_mode). 대화에 글이 남지 않고 답하는 중에도 바로 바뀐다
//   도구를 쓰기 전에 허락이 필요하면 Claude가 묻고(can_use_tool), lycao가 사용자에게 물어 답을 돌려준다 (--permission-prompt-tool stdio)
// 권한 (lib/perm.mjs)
//   read = 읽기 도구만 쓴다. 사용자의 Claude 설정에 허용 규칙이 있어도 막히도록 도구를 쓰기 직전에 부르는 훅(PreToolUse)에서 거른다
//   ask = 묻는 것을 사용자에게 넘긴다
//   edit = 파일 수정은 묻지 않는다. 셸은 Claude 샌드박스 안에서만(작업 폴더·임시 폴더에만 쓴다). 그 밖은 사용자에게 묻는다
//   auto = 위험한 일만 Claude가 골라 막는다    full = 아무것도 막지 않는다
//   샌드박스는 편집 허용에서만 켠다. 다른 권한으로 바꾸면 켜 둔 채 끈다
//   격리한 참가자는 이미 lycao 샌드박스 안이라 Claude 샌드박스를 켜지 않고, 편집 허용이면 셸도 묻지 않고 허락한다
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { randomUUID } from 'node:crypto';
import { readyUploads } from './uploads.mjs';
import { ownVisuals } from './visuals.mjs';
import { splitEffort } from './effort.mjs';
import { tt } from './i18n.mjs';
import { hookOf } from './transcript.mjs';
import { wideSearch, wideRoot } from './wide-search.mjs';

const MODE = { read: 'default', plan: 'plan', ask: 'default', edit: 'acceptEdits', auto: 'auto', full: 'bypassPermissions' };
const SANDBOX = on => ({ sandbox: { enabled: on, autoAllowBashIfSandboxed: true, allowUnsandboxedCommands: false } });
const READ_TOOLS = new Set(['Read', 'Grep', 'Glob', 'ToolSearch', 'TodoWrite', 'Task', 'Agent', 'AskUserQuestion']); // 하위 에이전트가 쓰는 도구도 같은 훅을 거친다
const TALK = new Set(['AskUserQuestion', 'ExitPlanMode']); // 허락이 아니라 사용자의 생각을 묻는 것. 어떤 권한이든 사용자에게 넘긴다 (2026-12-23에 실제 claude와 주고받아 확인)
let thinks = true; // 생각 요약을 받는 옵션을 아는 CLI인가. 예전 것은 모르는 옵션이면 켜지지 않아서, 한 번 실패하면 빼고 켠다
const WHY = { workingDir: 'out', rule: 'rule', classifier: 'risk' }; // Claude가 알려 주는 묻는 까닭 (decision_reason_type). 나머지는 권한으로 안다
const GRACE = 10_000; // 멈추라고 한 뒤 기다리는 시간

// → { turn(prompt, timeoutMs) → { text, sessionId, usage }, set({ model?, perm? }), answer(id, allow, { answers, text, perm }), close() → 꺼지면 끝나는 Promise, kill(), alive, sessionId = 말을 읽기 시작한 대화 (답하기 전에 끊어도 이어 쓸 수 있다) }
//   dirs = 작업 폴더 밖에서 더 읽을 폴더, temp = 세션 파일을 남기지 않는다 (lib/ask.mjs)
//   onAsk({ id, tool, input, why, note }) = 사용자에게 물을 것. answer로 답한다. why = 묻는 까닭 (lib/perm.mjs의 askWhy), said = 대신 승인하지 않은 까닭을 AI가 쓴 말, note = 무엇을 하는지 AI가 쓴 말    onAskGone(id) = 답하기 전에 필요 없어졌다
//   onCompact({ from, to }) = 대화를 압축했다. 앞뒤로 대화에 든 토큰(모르면 null). s.packed = 그 알림까지 끝나는 Promise
//   onTurn({ text, usage }) = 시키지 않았는데 스스로 한 말 (뒤에서 돌리던 명령이 끝났을 때 등)
//   onSession(id) = 말을 읽기 시작한 대화를 알았다. 첫 답이 끝나기 전에도 온다
//   onSelf(켜짐) = 시키지 않은 차례를 스스로 시작했다(true), 마쳤다(false)    s.tasks = 차례가 끝나도 뒤에서 도는 것 [{ id, what, at }] (명령, 하위 에이전트). s.stopTask(id)로 하나만 끈다
//   onStep = 답하는 동안 한 말과 한 일 (lib/steps.mjs의 put에 그대로 넣는 모양)
export function openClaude({ bin = 'claude', cwd, sessionId, fork, model: spec, perm = 'edit', dirs = [], temp = false, sandbox, env, visuals, guard, onAsk = () => {}, onAskGone = () => {}, onTurn = () => {}, onStep = () => {}, onHook = () => {}, onSelf = () => {}, onTasks = () => {}, onPacking = () => {}, onSession = () => {}, onCompact = () => {} }) {
  const now = { ...splitEffort(spec), perm };
  // --replay-user-messages: 보낸 말을 읽기 시작하면 되돌려준다. 그 뒤의 결과가 그 말의 답이다
  const args = ['-p', '--output-format', 'stream-json', '--input-format', 'stream-json', '--verbose', '--replay-user-messages', '--include-partial-messages', '--permission-prompt-tool', 'stdio',
    '--allow-dangerously-skip-permissions', '--add-dir', readyUploads(), ...(visuals ? [visuals] : []), ...dirs, '--permission-mode', MODE[perm]];
  if (sessionId) args.push('--resume', sessionId, ...(fork ? ['--fork-session'] : []));
  if (thinks) args.push('--thinking-display', 'summarized'); // 없으면 생각이 빈 글로 온다
  if (now.model) args.push('--model', now.model);
  if (now.effort) args.push('--effort', now.effort);
  if (!sandbox) args.push('--settings', JSON.stringify(SANDBOX(perm === 'edit')));
  if (temp) args.push('--no-session-persistence');
  const [cmd, ...pre] = sandbox ?? [bin];
  const child = spawn(cmd, [...pre, ...(sandbox ? [bin] : []), ...args], { cwd, env: { ...process.env, ...(cwd && { PWD: cwd }), ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
  const s = { alive: true, tasks: [], self: false };
  let err = '', seq = 0, model = null, cur = null; // model = 지금 답하는 모델, cur = 시킨 차례 { uuid, read: 읽기 시작했나, resolve, reject, left, timer, late }
  const pushed = new Map(); // 일하는 중에 넣었고 아직 안 읽은 말: uuid → 읽으면 부를 함수
  const waiting = new Map(), asks = new Map(); // 보낸 제어 요청, 사용자에게 넘긴 허락 요청
  const write = o => { if (s.alive) child.stdin.write(`${JSON.stringify(o)}\n`); };
  const control = request => new Promise((resolve, reject) => {
    if (!s.alive) return reject(new Error(tt('err.liveGone')));
    const id = `d${++seq}`; waiting.set(id, { resolve, reject }); write({ type: 'control_request', request_id: id, request });
  });
  const reply = (id, response) => write({ type: 'control_response', response: { subtype: 'success', request_id: id, response } });
  const allow = (id, input, more) => reply(id, { behavior: 'allow', updatedInput: input, ...more });
  const deny = (id, message) => reply(id, { behavior: 'deny', message });

  const ruled = (id, permissionDecision, permissionDecisionReason) => reply(id, { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision, ...(permissionDecisionReason && { permissionDecisionReason }) } }); // 훅의 답

  // 시간 재기. 사용자의 허락을 기다리는 동안은 재지 않는다
  const timeout = () => {
    cur.late = true; control({ subtype: 'interrupt' }).catch(() => {});
    cur.timer = setTimeout(() => { finish(); s.kill(); }, GRACE);
  };
  const clock = () => {
    if (!cur?.left || cur.late) return;
    if (asks.size) { if (cur.timer) { clearTimeout(cur.timer); cur.timer = null; cur.left = Math.max(1, cur.left - (Date.now() - cur.from)); } }
    else if (!cur.timer) { cur.from = Date.now(); cur.timer = setTimeout(timeout, cur.left); }
  };
  const self = on => { if (s.self !== on) { s.self = on; onSelf(on); } };
  const drop = id => { if (asks.delete(id)) { onAskGone(id); clock(); } };
  function finish(e, v) {
    const c = cur; if (!c) return;
    cur = null; pushed.clear(); clearTimeout(c.timer);
    if (c.late) c.reject(Object.assign(new Error(tt('err.aiTimeout', { cmd: bin, sec: c.sec })), { timeout: true }));
    else e ? c.reject(e) : c.resolve(v);
  }

  // 답하는 동안 한 말과 한 일. 말은 조각(stream_event)으로 오고, 도구는 다 정해진 뒤(assistant) 온다. 하위 에이전트의 것은 뺀다
  let saying = null, said = 0; // saying = 지금 나오는 말 { id, text }
  const watch = e => {
    if (e.parent_tool_use_id) return;
    if (e.type === 'stream_event') {
      const v = e.event ?? {};
      if (v.type === 'content_block_start') saying = ['text', 'thinking'].includes(v.content_block?.type) ? { id: `t${++said}`, text: '', think: v.content_block.type === 'thinking' } : null;
      else if (v.delta?.type === 'text_delta' && saying) onStep({ id: saying.id, text: saying.text += v.delta.text });
      else if (v.delta?.type === 'thinking_delta' && v.delta.thinking && saying) onStep({ id: saying.id, think: saying.text += v.delta.thinking });
      return;
    }
    if (!Array.isArray(e.message?.content) || e.message.model?.startsWith('<')) return;
    for (const c of e.message.content) {
      if (e.type === 'assistant' && c.type === 'text') { onStep({ id: saying && !saying.think ? saying.id : `t${++said}`, text: c.text }); saying = null; }
      else if (e.type === 'assistant' && c.type === 'thinking') { if (c.thinking?.trim()) onStep({ id: saying?.think ? saying.id : `t${++said}`, think: c.thinking }); saying = null; }
      else if (e.type === 'assistant' && c.type === 'tool_use') onStep({ id: c.id, tool: c.name, input: c.input });
      else if (e.type === 'user' && c.type === 'tool_result') onStep({ id: c.tool_use_id, done: true, failed: !!c.is_error, out: typeof c.content === 'string' ? c.content : (Array.isArray(c.content) ? c.content : []).map(x => x.text ?? '').join('\n') });
    }
  };

  createInterface({ input: child.stdout }).on('line', line => {
    let e; try { e = JSON.parse(line); } catch { return; }
    if (e.type === 'control_response') {
      const r = e.response ?? {}, w = waiting.get(r.request_id); if (!w) return;
      waiting.delete(r.request_id);
      return r.subtype === 'success' ? w.resolve(r.response) : w.reject(new Error(r.error ?? tt('err.liveRefused')));
    }
    if (e.type === 'system' && e.subtype === 'init') { if (s.sessionId !== e.session_id) { s.sessionId = e.session_id; onSession(s.sessionId); } if (!cur) self(true); } // 말을 읽기 시작했다. 시킨 말이 없으면 뒤에서 돌던 것이 끝나 스스로 깬 것이다
    if (e.type === 'system' && e.subtype === 'background_tasks_changed') { s.tasks = (e.tasks ?? []).map(t => ({ id: t.task_id, what: String(t.description ?? ''), at: t.start_time ?? Date.now() })); onTasks(); }
    if (e.type === 'system' && e.subtype === 'status') onPacking(e.status === 'compacting'); // 압축을 시작했다 · 끝났다
    // 대화를 압축했다 (/compact나 Claude가 스스로). 줄인 뒤의 양은 물어봐야 안다
    if (e.type === 'system' && e.subtype === 'compact_boundary') {
      const from = (e.compact_metadata ?? e.compactMetadata)?.pre_tokens ?? e.compactMetadata?.preTokens ?? null, late = new Promise(r => setTimeout(r, 10_000).unref());
      s.packed = Promise.race([control({ subtype: 'get_context_usage' }).catch(() => null), late]).then(r => onCompact({ from, to: r?.totalTokens ?? null }));
    }
    if (e.type === 'control_cancel_request') return drop(e.request_id);
    if (e.type === 'control_request') {
      const q = e.request ?? {};
      if (q.subtype === 'hook_callback') {
        const no = now.perm === 'read' && !READ_TOOLS.has(q.input?.tool_name);
        const i = q.input?.tool_input ?? {}, at = q.input?.cwd ?? cwd, wide = q.input?.tool_name === 'Bash' ? wideSearch(i.command, at) : ['Grep', 'Glob'].includes(q.input?.tool_name) && wideRoot(i.path ?? '.', at);
        const stop = !no && !wide && q.input?.tool_name === 'Bash' ? guard?.check(i.command, at) : null; // 직접 하는 머지·푸시(lib/own-git.mjs), 필요 없는 테스트(lib/test-gate.mjs)
        if (stop?.ask) { asks.set(e.request_id, { input: i, tool: 'Bash', hook: true }); clock(); return onAsk({ id: e.request_id, tool: 'Bash', input: i, test: stop.ask }); }
        const why = no ? tt('sys.readOnlyAi') : wide ? tt('sys.wideSearchAi') : stop ? tt(stop.key ?? 'sys.ownGitAi') : null;
        return why ? ruled(e.request_id, 'deny', why) : reply(e.request_id, {});
      }
      if (q.subtype !== 'can_use_tool') return write({ type: 'control_response', response: { subtype: 'error', request_id: e.request_id, error: 'unsupported' } });
      const talk = TALK.has(q.tool_name);
      if (now.perm === 'read' && !talk) return deny(e.request_id, tt('sys.readOnlyAi'));
      if (q.tool_name === 'EnterPlanMode') return allow(e.request_id, q.input); // 스스로 계획부터 세우겠다는 것. 하는 일이 줄 뿐이라 묻지 않는다
      if (visuals && now.perm !== 'plan' && ['Write', 'Edit'].includes(q.tool_name) && ownVisuals(visuals, [q.input?.file_path])) return allow(e.request_id, q.input); // 답에 띄울 그림·HTML을 만드는 것 (lib/visuals.mjs)
      if (!talk && (now.perm === 'full' || now.perm === 'edit' && sandbox && q.tool_name === 'Bash')) return allow(e.request_id, q.input);
      asks.set(e.request_id, { input: q.input, tool: q.tool_name }); clock();
      return onAsk({ id: e.request_id, tool: q.tool_name, input: q.input, why: q.tool_name === 'SandboxNetworkAccess' ? 'net' : WHY[q.decision_reason_type], said: q.decision_reason, note: q.input?.description });
    }
    // Stop Hook이 답을 마치지 못하게 돌려보냈다. 그때까지의 답은 이미 나갔고, 이유를 읽고 한 번 더 답한다
    if (e.type === 'user' && !e.parent_tool_use_id && (e.hook_feedback?.event === 'Stop' || e.isSynthetic)) { const why = hookOf(e.message?.content); if (why) return onHook(why); }
    if (e.type === 'stream_event' || e.type === 'assistant' || (e.type === 'user' && !e.isReplay)) watch(e);
    if (e.type === 'user' && e.isReplay && pushed.has(e.uuid)) { const read = pushed.get(e.uuid); pushed.delete(e.uuid); return read(); }
    if (e.type === 'user' && e.isReplay && cur && e.uuid === cur.uuid) cur.read = true;
    else if (e.type === 'assistant' && e.message?.model && !e.parent_tool_use_id && !e.message.model.startsWith('<')) model = e.message.model; // <synthetic> = CLI가 지어낸 글
    else if (e.type === 'result') {
      const mine = cur?.read, bad = e.is_error || (e.subtype && e.subtype !== 'success');
      if (bad) {
        const msg = e.result ?? e.errors?.join('\n') ?? e.subtype;
        if (!mine) err = `${err}${msg}\n`; // 켜자마자 실패하면(세션이 없음 등) 곧 꺼진다. 그때 이유로 쓴다
        return mine ? finish(new Error(tt('err.claudeError', { msg }))) : undefined;
      }
      const u = e.usage ?? {}, cached = u.cache_read_input_tokens ?? 0, text = String(e.result ?? '').trim();
      const usage = { model: model ?? now.model ?? null, input: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + cached, cached, output: u.output_tokens ?? 0, ...(now.effort && { effort: now.effort }) };
      if (mine && pushed.size) return onTurn({ text, usage }); // 넣은 말을 읽기 전에 답을 마쳤다. 곧 그 말에 이어서 답하므로 차례는 끝나지 않았다
      if (mine) finish(null, { text, sessionId: e.session_id, usage }); else { if (text) onTurn({ text, usage }); self(false); }
    }
  });
  child.stderr.on('data', d => { err = (err + d).slice(-2000); });
  child.stdin.on('error', () => {}); // 꺼지는 중에 쓴 것. 꺼진 것은 close에서 안다
  let closed; const ended = new Promise(r => { closed = r; });
  const gone = e => {
    if (!s.alive) return; s.alive = false; s.tasks = []; self(false);
    if (thinks && /unknown option.*thinking-display/.test(err)) thinks = false;
    for (const w of waiting.values()) w.reject(new Error(tt('err.liveGone'))); waiting.clear();
    for (const id of [...asks.keys()]) drop(id);
    finish(e ?? new Error(tt('err.claudeParse', { code: child.exitCode, out: err }).slice(0, 800)));
    closed();
  };
  child.on('error', gone); child.on('close', () => gone());
  control({ subtype: 'initialize', hooks: { PreToolUse: [{ hookCallbackIds: ['perm'], timeout: 86_400 }] } }).catch(() => {});

  s.turn = (prompt, timeoutMs) => new Promise((resolve, reject) => {
    if (!s.alive) return reject(new Error(tt('err.liveGone')));
    if (cur) return reject(new Error(tt('err.liveBusy')));
    cur = { uuid: randomUUID(), read: false, resolve, reject, left: timeoutMs, sec: timeoutMs / 1000 };
    clock();
    write({ type: 'user', uuid: cur.uuid, message: { role: 'user', content: [{ type: 'text', text: prompt }] } });
  });
  // 일하는 중에 말을 넣는다. AI는 지금 쓰는 도구를 마치면(도구가 없으면 답을 마친 뒤) 읽는다. onRead = 읽기 시작했다
  s.push = async (text, onRead = () => {}) => {
    if (!s.alive || !(cur?.read || s.self)) throw new Error(tt('err.liveGone'));
    const uuid = randomUUID(); pushed.set(uuid, onRead);
    write({ type: 'user', uuid, message: { role: 'user', content: [{ type: 'text', text }] } });
  };
  // 바뀐 것만 보낸다. model은 노력 수준을 붙인 글자("opus@high", 기본 모델이면 null). 거절되면 오류를 던지고, 그 앞까지 바뀐 것은 s.now에 남는다
  s.set = async ({ model: spec, perm: p } = {}) => {
    if (spec !== undefined) {
      const { model, effort } = splitEffort(spec);
      if (model !== now.model) { await control({ subtype: 'set_model', model }); now.model = model; }
      if (effort !== now.effort) { await control({ subtype: 'apply_flag_settings', settings: { effortLevel: effort } }); now.effort = effort; }
    }
    if (p && p !== now.perm) {
      const was = now.perm;
      if (p === 'read') now.perm = p; // 좁히는 것은 먼저 막는다
      if (!sandbox && p === 'edit') await control({ subtype: 'apply_flag_settings', settings: SANDBOX(true) }); // 셸을 풀어 주기 전에 샌드박스부터
      await control({ subtype: 'set_permission_mode', mode: MODE[p] });
      if (!sandbox && was === 'edit') await control({ subtype: 'apply_flag_settings', settings: SANDBOX(false) });
      now.perm = p;
      if (p === 'read' || p === 'full') for (const [id, a] of [...asks]) if (!TALK.has(a.tool) && !(a.hook && p === 'full')) { s.answer(id, p === 'full'); onAskGone(id); } // 기다리던 허락도 새 권한대로
      // 대신 승인: 이미 물은 것은 Claude가 다시 판단하지 않는다. 돌려보내 다시 하게 하면 이번에는 묻지 않고 판단한다. 샌드박스의 인터넷 접속은 돌려보낸 이유가 AI에게 가지 않아서 말로도 넣는다 (2026-12-26에 실제 claude로 확인)
      if (p === 'auto') for (const [id, a] of [...asks]) if (!TALK.has(a.tool) && !a.hook) { asks.delete(id); deny(id, tt('sys.askAgainAi')); if (a.tool === 'SandboxNetworkAccess') s.push(`${tt('tag.notice')} ${tt('sys.askAgainAi')}`).catch(() => {}); onAskGone(id); clock(); }
    }
  };
  // 물은 것에 답한다. 이미 끝난 것이면 false
  //   answers = { 질문: 고른 것 } (선택지로 물은 것)    text = 고르거나 승인하는 대신 쓴 말    perm = 계획을 승인하고 돌아갈 권한
  s.answer = (id, yes, { answers, text, perm: next } = {}) => {
    if (!asks.has(id)) return false;
    const { input, tool, hook } = asks.get(id); asks.delete(id);
    if (hook) ruled(id, yes ? 'allow' : 'deny', yes ? '' : tt('sys.askDeniedAi')); // 전체 테스트를 돌려도 되는지 (lib/test-gate.mjs)
    else if (tool === 'ExitPlanMode' && yes) {
      if (next && next !== now.perm) { if (!sandbox && next === 'edit') control({ subtype: 'apply_flag_settings', settings: SANDBOX(true) }).catch(() => {}); now.perm = next; }
      allow(id, input, { updatedPermissions: [{ type: 'setMode', mode: MODE[now.perm], destination: 'session' }] });
    } else if (yes) allow(id, answers ? { ...input, answers } : input);
    else deny(id, text ? tt(tool === 'ExitPlanMode' ? 'sys.planTextAi' : 'sys.askTextAi', { text }) : tt(tool === 'ExitPlanMode' ? 'sys.planDeniedAi' : 'sys.askDeniedAi'));
    clock();
    return true;
  };
  // 대화를 비운다. 켜 둔 채 새 세션이 되고 뒤에서 도는 명령은 그대로다. 세션이 바뀌지 않았으면 비워지지 않은 것이다
  s.clear = async () => { const was = s.sessionId, r = await s.turn('/clear', 60_000); if (!r.sessionId || r.sessionId === was) throw new Error(tt('err.liveRefused')); };
  s.stopTask = id => control({ subtype: 'stop_task', task_id: id });
  s.now = now;
  s.kill = () => { if (s.alive) child.kill('SIGTERM'); };
  s.close = () => {
    if (!s.alive) return ended;
    child.stdin.end();
    const t = setTimeout(s.kill, 3000), hard = setTimeout(() => child.kill('SIGKILL'), 6000);
    return ended.finally(() => { clearTimeout(t); clearTimeout(hard); });
  };
  return s;
}
