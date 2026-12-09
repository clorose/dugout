// Cursor Agent 어댑터: `cursor-agent -p --output-format json`. 세션은 --resume <chatId>.
// 주의: 로그인 전이라 실호출 검증 안 됨. 먼저 터미널에서 `cursor-agent login`.
import { run } from './_spawn.mjs';

export default {
  name: 'cursor', label: 'Cursor', bin: 'cursor-agent',
  async turn({ sandbox, prompt, sessionId, cwd, model, timeoutMs }) {
    const args = ['-p', '--output-format', 'json'];
    if (sessionId) args.push('--resume', sessionId);
    if (model) args.push('--model', model);
    args.push(prompt);
    const { code, out, err } = await run(this.bin, args, { cwd, timeoutMs, sandbox });
    if (/sign in/i.test(out) && !out.trim().startsWith('{')) throw new Error('Cursor 로그인이 필요합니다. 터미널에서 `cursor-agent login`을 실행하세요.');
    let d;
    try { d = JSON.parse(out.trim().split('\n').filter(l => l.startsWith('{')).pop()); }
    catch { throw new Error(`cursor 출력 파싱 실패 (exit ${code}): ${(err || out).slice(0, 600)}`); }
    if (d.is_error) throw new Error(`cursor 오류: ${d.result}`);
    return { text: String(d.result ?? '').trim(), sessionId: d.session_id ?? d.chatId ?? sessionId };
  },
};
