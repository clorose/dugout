// OpenCode 어댑터: `opencode run --format json`. 세션은 -s <id>로 이어간다.
// 같은 CLI로 여러 모델을 붙일 수 있게 팩토리로 만든다.
// defaultModel 이 'latest:<prefix>' 이면 실행 시점에 `opencode models`에서 가장 높은 버전을 고른다.
// (프로바이더 모델 목록이 자주 바뀌어서 고정 이름은 금방 깨진다)
import { run } from './_spawn.mjs';
import { tt } from '../lib/i18n.mjs';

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

export function makeOpencode({ name, label, defaultModel }) {
  return {
    name, label, bin: 'opencode', defaultModel,
    // 기본 모델과 같은 프로바이더의 모델 (기본 모델이 없으면 전부)
    async models() {
      const { out } = await run('opencode', ['models'], { timeoutMs: 60000 });
      const provider = defaultModel?.replace(/^latest:/, '').split('/')[0];
      return out.split('\n').map(s => s.trim()).filter(s => s.includes('/') && (!provider || s.startsWith(provider + '/')))
        .map(id => ({ id, name: id.split('/').pop() }));
    },
    async turn({ sandbox, prompt, sessionId, cwd, model, timeoutMs, write }) {
      // plan 에이전트 = 파일 수정 불가 (읽기만), build = 수정 가능 (1:1 작업 방). 오류 원인을 받기 위해 ERROR 로그를 stderr로.
      const args = ['run', '--format', 'json', '--agent', write ? 'build' : 'plan', '--print-logs', '--log-level', 'error'];
      // 보통은 따로 떠 있는 OpenCode 서버가 일을 해서 샌드박스 밖이다 → 격리할 때는 이 프로세스 안에서 돌린다
      if (sandbox) args.push('--standalone');
      if (sessionId) args.push('-s', sessionId);
      const m = await resolveModel(model || defaultModel);
      if (m) args.push('-m', m);
      const { code, out, err } = await run(this.bin, args, { cwd, stdin: prompt, timeoutMs, sandbox });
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
