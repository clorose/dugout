// OpenCode 어댑터: `opencode run --format json`. 세션은 -s <id>로 이어간다.
// 같은 CLI로 여러 모델을 붙일 수 있게 팩토리로 만든다.
// defaultModel 이 'latest:<prefix>' 이면 실행 시점에 `opencode models`에서 가장 높은 버전을 고른다.
// (프로바이더 모델 목록이 자주 바뀌어서 고정 이름은 금방 깨진다)
import { run } from './_spawn.mjs';
import { tt } from '../lib/i18n.mjs';

// JSON 한 줄 → 답하는 동안 한 말·생각·한 일 (lib/steps.mjs의 put에 넣는 모양). 도구는 끝난 뒤에 한 줄로 온다 (2026-12-26에 opencode 2.4.1로 확인)
const TOOL = { shell: 'Bash', bash: 'Bash', read: 'Read', list: 'Read', grep: 'Grep', glob: 'Glob', edit: 'Edit', write: 'Write', patch: 'Edit', apply_patch: 'Edit', multiedit: 'Edit', webfetch: 'WebFetch', websearch: 'WebSearch', task: 'Task', todowrite: 'TodoWrite' };
export function stepOf(e) {
  const p = e?.part; if (!p) return null;
  if (e.type === 'text' && p.text) return { id: p.id, text: p.text };
  if (e.type === 'reasoning' && p.text) return { id: p.id, think: p.text };
  if (e.type !== 'tool_use' || !p.tool) return null;
  const i = p.state?.input ?? {}, st = p.state?.status;
  return { id: p.callID ?? p.id ?? p.partID, tool: TOOL[p.tool] ?? p.tool, input: { ...i, file_path: i.file_path ?? i.filePath ?? undefined }, ...(/^(completed|error)$/.test(st) && { done: true, failed: st === 'error' }) };
}

const resolved = new Map();
export async function resolveModel(spec) {
  if (!spec?.startsWith('latest:')) return spec;
  if (resolved.has(spec)) return resolved.get(spec);
  const prefix = spec.slice(7);
  const { out } = await run('opencode', ['models'], { timeoutMs: 60000 });
  const ver = s => s.slice(prefix.length).split('.').map(Number);
  const cands = out.split('\n').map(s => s.trim()).filter(s => s.startsWith(prefix) && /^[\d.]+$/.test(s.slice(prefix.length)));
  cands.sort((a, b) => { const x = ver(a), y = ver(b); for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] ?? 0) - (y[i] ?? 0); if (d) return d; } return 0; });
  const pick = cands.at(-1);
  if (!pick) throw new Error(tt('err.opencodeNoModel', { prefix }));
  resolved.set(spec, pick);
  return pick;
}

// ANSI 색상 코드를 떼고 opencode auth list 출력을 판정한다. 출력 내용(이메일·토큰 등)은 밖으로 내보내지 않는다.
const stripAnsi = s => String(s ?? '').replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '');

export function makeOpencode({ name, label, defaultModel, authMatch = null }) {
  return {
    name, label, bin: 'opencode', defaultModel,
    setup: {
      pkg: { npm: '@opencode/cli', args: ['upgrade'] }, // 버전 확인과 업데이트 (lib/ai-update.mjs)
      installs: {
        curl: 'curl -fsSL https://opencode.ai/v2/install | bash',
        brew: 'brew install anomalyco/tap/opencode-v2',
        npm: 'npm i -g @opencode/cli@latest',
      },
      loginCmd: 'opencode auth login',
      statusArgs: ['auth', 'list'],
      parseLogin(code, out, err) {
        if (code !== 0) return 'unknown';
        const lines = stripAnsi(out).split('\n').map(l => l.trim()).filter(Boolean);
        if (!lines.length || lines.every(l => /no\s+authenticated\s+integrations|no\s+credentials|\b0\s+credentials|not\s+logged\s+in|^none$/i.test(l))) return 'no';
        if (authMatch) return lines.some(l => authMatch.test(l)) ? 'yes' : 'no';
        if (lines.some(l => /\b(stored|oauth|api\s*key|env)\b/i.test(l))) return 'yes';
        return 'unknown';
      },
    },
    // build 에이전트는 작업 폴더 밖에 쓰는 것도 막지 않는다 (2026-12-21 실제로 확인). 그래서 중간 권한이 없다
    perms: ['read', 'full'],
    // 기본 모델과 같은 프로바이더의 모델 (기본 모델이 없으면 전부)
    async models() {
      const { out } = await run('opencode', ['models'], { timeoutMs: 60000 });
      const provider = defaultModel?.replace(/^latest:/, '').split('/')[0];
      return out.split('\n').map(s => s.trim()).filter(s => s.includes('/') && (!provider || s.startsWith(provider + '/')))
        .map(id => ({ id, name: id.split('/').pop() }));
    },
    async turn({ sandbox, prompt, sessionId, cwd, model, timeoutMs, write, onStep }) {
      // plan 에이전트 = 파일 수정 불가 (읽기만), build = 수정 가능 (1:1 작업 방). 오류 원인을 받기 위해 ERROR 로그를 stderr로.
      const args = ['run', '--format', 'json', '--agent', write ? 'build' : 'plan', '--print-logs', '--log-level', 'error'];
      // 보통은 따로 떠 있는 OpenCode 서버가 일을 해서 샌드박스 밖이다 → 격리할 때는 이 프로세스 안에서 돌린다
      if (sandbox) args.push('--standalone');
      if (sessionId) args.push('-s', sessionId);
      const m = await resolveModel(model || defaultModel);
      if (m) args.push('-m', m);
      if (onStep) args.push('--thinking'); // 없으면 생각을 빼고 준다
      const onLine = onStep && (l => { let s; try { s = stepOf(JSON.parse(l)); } catch {} if (s) onStep(s); });
      const { code, out, err } = await run(this.bin, args, { cwd, stdin: prompt, timeoutMs, sandbox, onLine });
      const cause = () => err.match(/error="([^"]+)"/)?.[1] ?? '';
      let sid = sessionId, lastMsg = null; const texts = new Map();
      const usage = { model: m ?? null, input: 0, cached: 0, output: 0 };
      for (const line of out.split('\n')) {
        let e; try { e = JSON.parse(line); } catch { continue; }
        if (e.sessionID) sid = e.sessionID;
        if (e.type === 'error') throw new Error(tt('err.aiError', { name: label, msg: cause() || e.error?.data?.message || JSON.stringify(e.error).slice(0, 300) }));
        if (e.type === 'step_finish' && e.part?.tokens) {
          const t = e.part.tokens, read = t.cache?.read ?? 0;
          usage.input += (t.input ?? 0) + read + (t.cache?.write ?? 0); usage.cached += read; usage.output += (t.output ?? 0) + (t.reasoning ?? 0);
        }
        if (e.type === 'text' && e.part?.text) {
          const mid = e.part.messageID; lastMsg = mid;
          texts.set(mid, (texts.get(mid) ?? '') + e.part.text);
        }
      }
      const text = (lastMsg && texts.get(lastMsg)) || '';
      if (!text.trim()) throw new Error(tt('err.aiNoReply', { name: label, code, out: cause() || (err || out).slice(0, 400) }));
      if (usage.model?.includes('/')) usage.model = usage.model.split('/').pop();
      return { text: text.trim(), sessionId: sid, usage };
    },
  };
}

export default makeOpencode({ name: 'opencode', label: 'OpenCode' });
