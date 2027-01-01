// Claude Code 어댑터: `claude -p` 헤드리스 모드. 세션은 --resume으로 이어간다.
import { run } from './_spawn.mjs';
import { readyUploads } from '../lib/uploads.mjs';
import { tt } from '../lib/i18n.mjs';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { EFFORTS, splitEffort } from '../lib/effort.mjs';
import { CLAUDE_DIR } from '../lib/transcript.mjs';
import { openClaude } from '../lib/claude-live.mjs';
import { claudeCommands } from '../lib/commands.mjs';
import { claudeUsage } from '../lib/usage.mjs';

// modelUsage는 세션 누적이라 이전 차례에 쓴 모델도 들어 있다. 이번 호출에서 쓴 모델에만 canonicalModel이 붙어 있어서
// 그중 출력이 가장 많은 것(보조 모델 제외)을 이번 차례 모델로 본다.
function turnModel(mu = {}) {
  const all = Object.entries(mu);
  const now = all.filter(([, v]) => v.canonicalModel);
  return (now.length ? now : all).sort((x, y) => (y[1].outputTokens ?? 0) - (x[1].outputTokens ?? 0))[0]?.[0];
}

// 목록을 주는 명령이 없어서 CLI가 받는 별칭을 쓴다. 별칭은 각 계열의 최신 모델로 연결되고,
// 이름 옆 버전은 2026-12-22에 실제로 불러 본 결과다 (새 버전이 나오면 여기만 고친다). full = 설정 파일에 적히는 이름
const LATEST = [
  { id: 'fable', name: 'Fable 5.2', full: 'claude-fable-5-2' },
  { id: 'opus', name: 'Opus 5.6', full: 'claude-opus-5-6' },
  { id: 'sonnet', name: 'Sonnet 5.6', full: 'claude-sonnet-5-6' },
  { id: 'haiku', name: 'Haiku 5.5', full: 'claude-haiku-5-5' },
];
const settings = () => { try { return JSON.parse(readFileSync(join(CLAUDE_DIR(), 'settings.json'), 'utf8')) ?? {}; } catch { return {}; } };
// 노력 수준을 고르지 않았을 때 켜지는 것 (code.claude.com/docs/en/model-config, 2027-01-01에 확인).
// 모델마다 저장한 값이 먼저다. 사용자 설정의 맨 위 effortLevel은 최신 모델에는 적용되지 않고, 최신 모델의 기본은 모두 medium이다. 그 밖의 모델은 설정에 없으면 모른다(null)
function defaultEffort(model) {
  const s = settings(), now = LATEST.find(m => m.id === model || m.full === model), own = s.modelSettings?.[now?.full ?? model]?.effortLevel;
  return [own, now ? 'medium' : model && s.effortLevel].find(e => EFFORTS.includes(e)) ?? null;
}

export default {
  name: 'claude',
  label: 'Claude',
  bin: 'claude',
  modelMidTurn: true, // 켜 둔 채 답하는 중에 모델을 바꾸면 그 답의 다음 단계부터 쓴다. 다른 AI는 하던 답을 앞 모델로 끝낸다 (2026-12-27에 확인)
  setup: {
    pkg: { npm: '@anthropic-ai/claude-code', args: ['update'] }, // 버전 확인과 업데이트 (lib/ai-update.mjs)
    installs: {
      curl: 'curl -fsSL https://claude.ai/install.sh | bash',
      brew: 'brew install --cask claude-code',
      npm: 'npm install -g @anthropic-ai/claude-code@latest',
    },
    loginCmd: 'claude auth login',
    statusArgs: ['auth', 'status'],
    parseLogin(code, out, err) {
      try {
        const d = JSON.parse(out);
        if (typeof d?.loggedIn === 'boolean') return d.loggedIn ? 'yes' : 'no';
      } catch {}
      const text = `${out}\n${err}`;
      if (/not\s+logged\s+in|logged\s+out/i.test(text)) return 'no';
      if (code === 0 && /logged\s+in/i.test(text)) return 'yes';
      return 'unknown';
    },
  },
  usage() { return claudeUsage(this.bin); }, // 구독 한도를 얼마나 썼는지 (lib/usage.mjs)
  // 세션을 갈라서 이어 갈 수 있다 (토론 세션을 1:1 작업 방으로 넘길 때 원래 방의 세션은 그대로 둔다)
  canFork: true,
  perms: ['read', 'plan', 'ask', 'edit', 'auto', 'full'], // 1:1 작업에서 고를 수 있는 권한 (lib/perm.mjs). 승인 요청은 켜 둘 때(live)만 된다
  // 1:1 작업에서 켜 둔 채 쓴다 (lib/claude-live.mjs). { cwd, sessionId, fork, model, perm, sandbox, onAsk }
  slash: true, // /compact 같은 명령을 글 그대로 보내면 실행한다
  commands({ cwd }) { return claudeCommands(this.bin, cwd); }, // 입력칸의 / 목록 (lib/commands.mjs)
  push: true, // 일하는 중에 말을 넣을 수 있다 (지금 보내기, 작업 중간에)
  live(o) { return openClaude({ bin: this.bin, ...o }); },
  // 모델을 고르지 않으면 켜지는 것. Claude Code의 설정 파일에서 읽고, 정해 두지 않았으면 모른다(null)
  usual() { const m = settings().model, model = typeof m === 'string' && m !== 'default' ? m.replace(/\[.*\]$/, '') || null : null; return { model, effort: defaultEffort(model) }; },
  canEffort: true, // 노력 수준을 고를 수 있다 (models()의 efforts)
  async models() {
    return LATEST.map(({ id, name }) => ({ id, name, efforts: ['low', 'medium', 'high', 'xhigh', 'max'], effort: defaultEffort(id) })); // efforts = claude --help의 --effort, effort = 고르지 않았을 때 켜지는 것
  },

  // { prompt, sessionId, cwd, model, timeoutMs, write, fork } -> { text, sessionId, usage }
  // write: 1:1 작업 방. 파일 수정 도구와 셸을 주고 묻지 않고 받아들인다 (폰에서는 하나하나 허락할 수 없다)
  //   격리 안 함: Claude Code 자체 샌드박스를 켠다. 셸 명령은 작업 폴더와 임시 폴더에만 쓸 수 있고, 샌드박스를 끄고 실행하는 것은 막는다
  //   격리함: 이미 lycao 샌드박스 안이라 셸만 허용한다 (맥은 샌드박스 안에서 샌드박스를 또 켤 수 없다)
  // perm: 1:1 작업의 권한 (1:1 작업은 보통 live로 켜 두고, 이것은 그러지 못할 때). ask는 물어볼 곳이 없어서 edit처럼 한다. auto = 위험한 일만 Claude Code가 골라 막는다, full = 아무것도 막지 않는다. 둘 다 도구와 폴더를 제한하지 않는다
  //   격리한 참가자는 어느 권한이든 lycao 샌드박스를 벗어나지 못한다
  // fork: 이어 가되 새 세션 ID로 (원래 세션에는 이번 대화가 붙지 않는다)
  async turn({ sandbox, prompt, sessionId, cwd, model: spec, timeoutMs, write, perm, fork, dirs = [] }) {
    const { model, effort } = splitEffort(spec);
    const args = ['-p', '--output-format', 'json', '--add-dir', readyUploads(), ...dirs]; // 붙여넣은 이미지(lib/uploads.mjs)를 작업 폴더 밖에서도 읽게 한다
    if (sessionId) args.push('--resume', sessionId, ...(fork ? ['--fork-session'] : []));
    if (model) args.push('--model', model);
    if (effort) args.push('--effort', effort);
    // 토론에서는 읽기 도구만 준다 (다른 참가자들도 각 CLI의 읽기 전용 모드로 파일을 읽는다).
    // --tools는 가변 인자라 반드시 마지막에 두고 프롬프트는 stdin으로 넘긴다.
    const open = write && { auto: ['--permission-mode', 'auto'], full: ['--dangerously-skip-permissions'] }[perm];
    if (open) args.push(...open);
    else if (write) {
      args.push('--permission-mode', 'acceptEdits');
      if (sandbox) args.push('--allowedTools', 'Bash');
      else args.push('--settings', JSON.stringify({ sandbox: { enabled: true, autoAllowBashIfSandboxed: true, allowUnsandboxedCommands: false } }));
    }
    if (!open) args.push('--tools', 'Read', 'Grep', 'Glob', ...(write ? ['Edit', 'Write', 'Bash'] : []));

    const { code, out, err } = await run(this.bin, args, { cwd, stdin: prompt, timeoutMs, sandbox });
    let data;
    try { data = JSON.parse(out); } catch { throw new Error(tt('err.claudeParse', { code, out: err || out }).slice(0, 800)); }
    if (data.is_error) throw new Error(tt('err.claudeError', { msg: data.result }));
    const u = data.usage ?? {};
    const cached = u.cache_read_input_tokens ?? 0;
    const usage = {
      model: turnModel(data.modelUsage) ?? model ?? null,
      input: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + cached, cached,
      output: u.output_tokens ?? 0, ...(effort && { effort }),
    };
    return { text: String(data.result ?? '').trim(), sessionId: data.session_id, usage };
  },
};
