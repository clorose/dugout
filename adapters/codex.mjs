// Codex CLI 어댑터: `codex exec` 헤드리스 모드. 세션은 `codex exec resume <id>`로 이어간다.
import { run } from './_spawn.mjs';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join } from 'node:path';
import { EFFORTS, splitEffort } from '../lib/effort.mjs';
import { tt } from '../lib/i18n.mjs';
import { hookFor } from '../lib/codex-hook.mjs';
import { openCodex } from '../lib/codex-live.mjs';
import { codexCommands } from '../lib/commands.mjs';
import { codexUsage } from '../lib/usage.mjs';

const codexDir = () => process.env.DUGOUT_CODEX_DIR || join(homedir(), '.codex');

// 응답에 모델 이름이 없어서, 지정하지 않았으면 Codex 설정 파일의 기본 모델을 쓴다
function configValue(key) {
  try { return readFileSync(join(codexDir(), 'config.toml'), 'utf8').match(new RegExp(`^${key}\\s*=\\s*"([^"]+)"`, 'm'))?.[1] ?? null; } catch { return null; }
}
const configModel = () => configValue('model');
const listed = () => { const d = JSON.parse(readFileSync(join(codexDir(), 'models_cache.json'), 'utf8')); return (d.models ?? d).filter(m => m.visibility === 'list'); };
// 노력 수준을 고르지 않았을 때: 설정 파일의 값, 없으면 그 모델의 기본값
function defaultEffort(model) {
  try { return configValue('model_reasoning_effort') ?? listed().find(m => m.slug === model)?.default_reasoning_level ?? null; } catch { return null; }
}

export default {
  name: 'codex',
  label: 'Codex',
  bin: 'codex',
  setup: {
    pkg: { npm: '@openai/codex', args: ['update'] }, // 버전 확인과 업데이트 (lib/ai-update.mjs)
    installs: {
      curl: 'curl -fsSL https://chatgpt.com/codex/install.sh | sh',
      brew: 'brew install --cask codex',
      npm: 'npm install -g @openai/codex',
    },
    loginCmd: 'codex login',
    statusArgs: ['login', 'status'],
    parseLogin(code, out, err) {
      const text = `${out}\n${err}`;
      if (/not\s+logged\s+in|logged\s+out/i.test(text)) return 'no';
      if (code === 0 && /logged\s+in/i.test(text)) return 'yes';
      return 'unknown';
    },
  },
  usage() { return codexUsage(this.bin); }, // 구독 한도를 얼마나 썼는지 (lib/usage.mjs)
  perms: ['read', 'ask', 'edit', 'auto', 'full'],
  // 1:1 작업에서 켜 둔 채 쓴다 (lib/codex-live.mjs)
  push: true, // 일하는 중에 말을 넣을 수 있다 (지금 보내기, 작업 중간에)
  live(o) { return openCodex({ bin: this.bin, defaults: model => ({ model: configModel(), effort: defaultEffort(model ?? configModel()) }), ...o }); },
  usual() { const model = configModel(); return { model, effort: model && defaultEffort(model) }; }, // 모델을 고르지 않으면 켜지는 것
  slash: true, // /compact, /review와 스킬 이름을 신호로 바꿔 보낸다 (lib/codex-live.mjs)
  commands({ cwd }) { return codexCommands(this.bin, cwd); }, // 입력칸의 / 목록 (lib/commands.mjs)
  canFork: true, // 켜 둘 때(live)만 가른다
  canEffort: true,
  // Codex가 받아 둔 모델 목록 중 화면에 보이는 것만
  async models() {
    try {
      return listed().map(m => {
        const can = (m.supported_reasoning_levels ?? []).map(x => x.effort);
        return { id: m.slug, name: m.display_name ?? m.slug, ...(can.length && { efforts: EFFORTS.filter(e => can.includes(e)), effort: defaultEffort(m.slug) }) };
      });
    } catch { return []; }
  },

  async turn({ sandbox, prompt, sessionId, cwd, model: spec, timeoutMs, write, perm }) {
    const { model, effort } = splitEffort(spec);
    const dir = mkdtempSync(join(tmpdir(), 'debate-codex-'));
    const lastFile = join(dir, 'last.md');
    const pre = hookFor(null); // 비밀값이 나가는 명령을 막는 훅
    const common = [...pre.args, '--json', '--skip-git-repo-check', '-o', lastFile, ...(effort ? ['-c', `model_reasoning_effort="${effort}"`] : [])];
    // write = 1:1 작업 방: 작업 폴더 안에서만 쓸 수 있는 샌드박스. 토론은 read-only.
    // resume는 -s를 받지 않아서 설정 덮어쓰기(-c)로 넘긴다. -m은 받아서 이어 가며 모델을 바꿀 수 있다. 프롬프트 '-' = stdin.
    // perm: auto = 샌드박스 밖으로 나가는 일은 Codex의 검토 AI가 보고 승인한다, full = 샌드박스 없음
    const mode = !write ? 'read-only' : perm === 'full' ? 'danger-full-access' : 'workspace-write';
    if (write && perm === 'auto') common.push('-c', 'approval_policy="on-request"', '-c', 'approvals_reviewer="auto_review"');
    const args = sessionId
      ? ['exec', 'resume', sessionId, ...common, '-c', `sandbox_mode="${mode}"`, ...(model ? ['-m', model] : []), '-']
      : ['exec', ...common, '-s', mode, ...(model ? ['-m', model] : []), '-'];

    try {
      const { code, out, err } = await run(this.bin, args, { cwd, stdin: prompt, timeoutMs, sandbox, env: pre.env });
      let threadId = sessionId, lastMsg = '';
      const usage = { model: model || configModel(), input: 0, cached: 0, output: 0, ...(effort && { effort }) };
      for (const line of out.split('\n')) {
        if (!line.trim()) continue;
        let e; try { e = JSON.parse(line); } catch { continue; }
        if (e.type === 'thread.started') threadId = e.thread_id;
        if (e.type === 'item.completed' && e.item?.type === 'agent_message') lastMsg = e.item.text;
        if (e.type === 'turn.completed' && e.usage) {
          usage.input += e.usage.input_tokens ?? 0; usage.cached += e.usage.cached_input_tokens ?? 0; usage.output += e.usage.output_tokens ?? 0;
        }
        if (e.type === 'error') throw new Error(tt('err.codexError', { msg: e.message ?? JSON.stringify(e) }));
      }
      let text = lastMsg;
      try { text = readFileSync(lastFile, 'utf8'); } catch { /* -o 파일이 없으면 JSONL에서 뽑은 값 사용 */ }
      if (!text.trim()) throw new Error(tt('err.codexNoReply', { code, out: err.slice(0, 800) }));
      return { text: text.trim(), sessionId: threadId, usage };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
};
