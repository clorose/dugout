// 시험용 가짜 AI CLI가 "켜 둔 채 쓰기" 통로를 흉내 낸다: claude -p --input-format stream-json, codex app-server, agy acp
//   근거: 2026-12-22에 실제 CLI와 주고받은 줄 (lib/claude-live.mjs, lib/codex-live.mjs, lib/agy-live.mjs)
// live(args, turn, note) → 그 통로로 불렸으면 true. turn({ prompt, ask(도구, 입력) → 허락했나 }) → 답 글. note(신호) = 모델·권한 바꾸기 등을 기록할 때
module.exports = function live(args, turn, note = () => {}) {
  const kind = args.includes('--input-format') ? 'claude' : args[0] === 'app-server' ? 'codex' : args[0] === 'acp' ? 'agy' : null;
  if (!kind) return false;
  const out = o => process.stdout.write(JSON.stringify(o) + '\n'), waits = {}, tag = `${process.pid}-`; let n = 0, turns = Promise.resolve();
  const asking = make => new Promise(r => { const id = tag + ++n; waits[id] = r; out(make(id)); });
  const queue = f => { turns = turns.then(f).catch(e => { console.error(String(e?.message ?? e)); process.exit(1); }); };
  let sid = 'fake-claude-session';
  const claude = e => {
    if (e.type === 'user') return queue(async () => {
      if (e.message.content[0].text === '/clear') sid = 'fake-claude-session-2'; // 2026-12-24에 실제 claude로 확인: 켜 둔 채 새 세션이 된다
      out({ type: 'system', subtype: 'init', session_id: sid }); out({ ...e, isReplay: true });
      if (sid.endsWith('-2') && e.message.content[0].text === '/clear') return out({ type: 'result', subtype: 'success', result: '', session_id: sid });
      const ask = async (tool_name, input) => { const r = await asking(request_id => ({ type: 'control_request', request_id, request: { subtype: 'can_use_tool', tool_name, input } })); note({ answered: r }); return r.behavior === 'allow'; };
      const result = await turn({ prompt: e.message.content[0].text, ask });
      out({ type: 'result', subtype: 'success', result, session_id: sid, usage: { input_tokens: 1200, output_tokens: 80 } });
    });
    if (e.type === 'control_response') { waits[e.response.request_id]?.(e.response.response); delete waits[e.response.request_id]; return; }
    note(e.request); out({ type: 'control_response', response: { subtype: 'success', request_id: e.request_id, ...(e.request.subtype === 'get_usage' && { response: { rate_limits: { five_hour: { utilization: 35, resets_at: new Date(Date.now() + 3600e3).toISOString() }, seven_day: { utilization: 88, resets_at: null } } } }), ...(e.request.subtype === 'initialize' && { response: { commands: [{ name: 'my-skill', description: '지어낸 스킬' }, { name: 'compact', description: 'Free up context', argumentHint: '<optional>' }, { name: 'context', description: 'Show context' }, { name: 'model', description: 'x' }] } }) } });
  };
  const thread = 'fake-codex-thread', total = { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0 }; let turnNo = 0, steered = null;
  const codex = e => {
    if (!e.method) { waits[e.id]?.(e.result); delete waits[e.id]; return; }
    if (e.id == null) return;
    note({ method: e.method, ...e.params }); const ok = result => out({ id: e.id, result }), tell = (method, p) => out({ method, params: { threadId: thread, ...p } });
    if (/^thread\/(start|resume)$/.test(e.method)) return ok({ thread: { id: e.params.threadId ?? thread }, sandbox: { type: 'workspaceWrite', writableRoots: [], networkAccess: false } });
    // 2026-12-31에 codex 0.180.0으로 확인: -c로 건 훅은 지문이 맞으면 trusted. LYCAO_FAKE_NO_HOOK = 훅이 없는 옛 Codex
    if (e.method === 'hooks/list') return process.env.LYCAO_FAKE_NO_HOOK ? out({ id: e.id, error: { code: -32601, message: 'unknown method' } }) : ok({ data: [{ hooks: [{ key: '/<session-flags>/config.toml:pre_tool_use:0:0', command: JSON.parse(args.find(a => a.startsWith('hooks.PreToolUse=')).match(/command=("(?:[^"\\]|\\.)*")/)[1]), enabled: true, trustStatus: 'trusted' }] }] });
    ok({});
    if (e.method === 'turn/steer') steered?.(e.params.input[0].text);
    if (e.method === 'turn/start') queue(async () => {
      const threadId = e.params.threadId, turnId = `turn-${++turnNo}`; tell('turn/started', { threadId, turn: { id: turnId } });
      const ask = async (tool, input) => tool === 'AskUserQuestion' ? new Promise(r => { steered = r; tell('item/completed', { threadId, turnId, item: { type: 'agentMessage', id: 'q', text: '묻는 말', questions: input.questions.map(q => ({ title: q.question, options: q.options })) } }); }) : input.path ? (tell('item/started', { threadId, turnId, item: { type: 'fileChange', id: 'f', changes: [{ path: input.path, kind: { type: 'add' }, diff: 'x' }] } }), await asking(id => ({ id, method: 'item/fileChange/requestApproval', params: { threadId, turnId, itemId: 'f' } }))).decision === 'accept' : (await asking(id => ({ id, method: 'item/commandExecution/requestApproval', params: { threadId, turnId, itemId: 'i', command: input.command } }))).decision === 'accept';
      const text = await turn({ prompt: e.params.input[0].text, ask });
      const last = { inputTokens: 900, cachedInputTokens: 0, outputTokens: 60 }; total.inputTokens += 900; total.outputTokens += 60;
      tell('item/completed', { threadId, turnId, item: { type: 'agentMessage', phase: 'final_answer', text } }); tell('thread/tokenUsage/updated', { threadId, turnId, tokenUsage: { total, last } }); tell('turn/completed', { threadId, turn: { id: turnId, status: 'completed' } });
    });
  };
  const agy = e => {
    if (!e.method) { waits[e.id]?.(e.result); delete waits[e.id]; return; }
    if (e.id == null) return;
    note({ method: e.method, ...e.params }); const ok = result => out({ jsonrpc: '2.0', id: e.id, result });
    if (/^session\/(new|resume)$/.test(e.method)) return ok({ sessionId: e.params.sessionId ?? 'fake-agy-session', configOptions: [{ id: 'model', currentValue: 'gemini-fake' }] });
    if (e.method !== 'session/prompt') return ok({});
    queue(async () => {
      const { sessionId } = e.params, options = [{ optionId: 'y', kind: 'allow_once' }, { optionId: 'n', kind: 'reject_once' }];
      const ask = async (tool, input) => tool === 'AskUserQuestion' ? JSON.stringify(await asking(id => ({ jsonrpc: '2.0', id, method: 'elicitation/create', params: { sessionId, mode: 'form', requestedSchema: { type: 'object', properties: Object.fromEntries(input.questions.flatMap((q, i) => { const o = q.options.map((title, n) => ({ const: String(n + 1), title })); return [[`q${i + 1}`, q.multiSelect ? { type: 'array', title: q.question, items: { anyOf: o } } : { type: 'string', title: q.question, oneOf: o }], [`q${i + 1}_other`, { type: 'string', title: 'Other' }]]; })) } } }))) : (await asking(id => ({ jsonrpc: '2.0', id, method: 'session/request_permission', params: { sessionId, toolCall: input.path ? { kind: 'edit', title: input.path, content: [{ type: 'diff', path: input.path, oldText: null, newText: 'x' }] } : { toolCallId: input.callId, kind: 'execute', title: input.command, rawInput: { CommandLine: input.command } }, options } }))).outcome.optionId === 'y';
      const text = await turn({ prompt: e.params.prompt[0].text, ask });
      out({ jsonrpc: '2.0', method: 'session/update', params: { sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } } } });
      ok({ stopReason: 'end_turn', usage: { inputTokens: 700, outputTokens: 40 } });
    });
  };
  require('readline').createInterface({ input: process.stdin }).on('line', l => ({ claude, codex, agy })[kind](JSON.parse(l))).on('close', () => turns.then(() => process.exit(0)));
  return true;
};
