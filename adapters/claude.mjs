// Claude Code 어댑터: `claude -p` 헤드리스 모드. 세션은 --resume으로 이어간다.
import { run } from './_spawn.mjs';

// modelUsage는 세션 누적이라 이전 차례에 쓴 모델도 들어 있다. 이번 호출에서 쓴 모델에만 canonicalModel이 붙어 있어서
// 그중 출력이 가장 많은 것(보조 모델 제외)을 이번 차례 모델로 본다.
function turnModel(mu = {}) {
  const all = Object.entries(mu);
  const now = all.filter(([, v]) => v.canonicalModel);
  return (now.length ? now : all).sort((x, y) => (y[1].outputTokens ?? 0) - (x[1].outputTokens ?? 0))[0]?.[0];
}

export default {
  name: 'claude',
  label: 'Claude',
  bin: 'claude',
  // 세션을 갈라서 이어 갈 수 있다 (토론 세션을 1:1 작업 방으로 넘길 때 원래 방의 세션은 그대로 둔다)
  canFork: true,
  // 목록을 주는 명령이 없어서 CLI가 받는 별칭을 쓴다. 별칭은 각 계열의 최신 모델로 연결되고,
  // 이름 옆 버전은 2026-10-08에 실제로 불러 본 결과다 (새 버전이 나오면 여기 숫자만 고친다)
  async models() {
    return [['fable', 'Fable 5.1'], ['opus', 'Opus 5.5'], ['sonnet', 'Sonnet 5.5'], ['haiku', 'Haiku 5.5']].map(([id, name]) => ({ id, name }));
  },

  // { prompt, sessionId, cwd, model, timeoutMs, write, fork } -> { text, sessionId, usage }
  // write: 1:1 작업 방. 파일 수정 도구를 주고 수정은 묻지 않고 받아들인다 (셸 명령은 아직 주지 않는다)
  // fork: 이어 가되 새 세션 ID로 (원래 세션에는 이번 대화가 붙지 않는다)
  async turn({ sandbox, prompt, sessionId, cwd, model, timeoutMs, write, fork }) {
    const args = ['-p', '--output-format', 'json'];
    if (sessionId) args.push('--resume', sessionId, ...(fork ? ['--fork-session'] : []));
    if (model) args.push('--model', model);
    // 토론에서는 읽기 도구만 준다 (다른 참가자들도 각 CLI의 읽기 전용 모드로 파일을 읽는다).
    // --tools는 가변 인자라 반드시 마지막에 두고 프롬프트는 stdin으로 넘긴다.
    if (write) args.push('--permission-mode', 'acceptEdits');
    args.push('--tools', 'Read', 'Grep', 'Glob', ...(write ? ['Edit', 'Write'] : []));

    const { code, out, err } = await run(this.bin, args, { cwd, stdin: prompt, timeoutMs, sandbox });
    let data;
    try { data = JSON.parse(out); } catch { throw new Error(`claude 출력 파싱 실패 (exit ${code}): ${err || out}`.slice(0, 800)); }
    if (data.is_error) throw new Error(`claude 오류: ${data.result}`);
    const u = data.usage ?? {};
    const cached = u.cache_read_input_tokens ?? 0;
    const usage = {
      model: turnModel(data.modelUsage) ?? model ?? null,
      input: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + cached, cached,
      output: u.output_tokens ?? 0,
    };
    return { text: String(data.result ?? '').trim(), sessionId: data.session_id, usage };
  },
};
