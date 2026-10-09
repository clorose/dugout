// Codex CLI 어댑터: `codex exec` 헤드리스 모드. 세션은 `codex exec resume <id>`로 이어간다.
import { run } from './_spawn.mjs';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join } from 'node:path';

// 응답에 모델 이름이 없어서, 지정하지 않았으면 Codex 설정 파일의 기본 모델을 쓴다
function configModel() {
  try { return readFileSync(join(homedir(), '.codex', 'config.toml'), 'utf8').match(/^model\s*=\s*"([^"]+)"/m)?.[1] ?? null; } catch { return null; }
}

export default {
  name: 'codex',
  label: 'Codex',
  bin: 'codex',
  // Codex가 받아 둔 모델 목록 중 화면에 보이는 것만
  async models() {
    try {
      const d = JSON.parse(readFileSync(join(homedir(), '.codex', 'models_cache.json'), 'utf8'));
      return (d.models ?? d).filter(m => m.visibility === 'list').map(m => ({ id: m.slug, name: m.display_name ?? m.slug }));
    } catch { return []; }
  },

  async turn({ prompt, sessionId, cwd, model, timeoutMs }) {
    const dir = mkdtempSync(join(tmpdir(), 'debate-codex-'));
    const lastFile = join(dir, 'last.md');
    const common = ['--json', '--skip-git-repo-check', '-o', lastFile];
    // resume는 -s를 받지 않는다 (세션 생성 시 설정 유지). -m은 받아서 이어 가며 모델을 바꿀 수 있다. 프롬프트 '-' = stdin.
    const args = sessionId
      ? ['exec', 'resume', sessionId, ...common, ...(model ? ['-m', model] : []), '-']
      : ['exec', ...common, '-s', 'read-only', ...(model ? ['-m', model] : []), '-'];

    try {
      const { code, out, err } = await run(this.bin, args, { cwd, stdin: prompt, timeoutMs });
      let threadId = sessionId, lastMsg = '';
      const usage = { model: model || configModel(), input: 0, cached: 0, output: 0 };
      for (const line of out.split('\n')) {
        if (!line.trim()) continue;
        let e; try { e = JSON.parse(line); } catch { continue; }
        if (e.type === 'thread.started') threadId = e.thread_id;
        if (e.type === 'item.completed' && e.item?.type === 'agent_message') lastMsg = e.item.text;
        if (e.type === 'turn.completed' && e.usage) {
          usage.input += e.usage.input_tokens ?? 0; usage.cached += e.usage.cached_input_tokens ?? 0; usage.output += e.usage.output_tokens ?? 0;
        }
        if (e.type === 'error') throw new Error(`codex 오류: ${e.message ?? JSON.stringify(e)}`);
      }
      let text = lastMsg;
      try { text = readFileSync(lastFile, 'utf8'); } catch { /* -o 파일이 없으면 JSONL에서 뽑은 값 사용 */ }
      if (!text.trim()) throw new Error(`codex 응답 없음 (exit ${code}): ${err.slice(0, 800)}`);
      return { text: text.trim(), sessionId: threadId, usage };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
};
