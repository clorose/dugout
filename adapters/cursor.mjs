// Cursor Agent 어댑터: `cursor-agent -p --output-format json`. 세션은 --resume <chatId>.
// 주의: 로그인 전이라 실호출 검증 안 됨. 먼저 터미널에서 `cursor-agent login`.
import { run } from './_spawn.mjs';
import { tt } from '../lib/i18n.mjs';

export default {
  name: 'cursor', label: 'Cursor', bin: 'cursor-agent',
  async turn({ sandbox, prompt, sessionId, cwd, model, timeoutMs }) {
    const args = ['-p', '--output-format', 'json'];
    if (sessionId) args.push('--resume', sessionId);
    if (model) args.push('--model', model);
    args.push(prompt);
    const { code, out, err } = await run(this.bin, args, { cwd, timeoutMs, sandbox });
    if (/sign in/i.test(out) && !out.trim().startsWith('{')) throw new Error(tt('err.cursorLogin'));
    let d;
    try { d = JSON.parse(out.trim().split('\n').filter(l => l.startsWith('{')).pop()); }
    catch { throw new Error(tt('err.cursorParse', { code, out: (err || out).slice(0, 600) })); }
    if (d.is_error) throw new Error(tt('err.cursorError', { msg: d.result }));
    return { text: String(d.result ?? '').trim(), sessionId: d.session_id ?? d.chatId ?? sessionId };
  },
};
