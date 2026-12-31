// Antigravity CLI 어댑터: `agy -p --output-format json`. 세션은 --conversation <id>로 이어간다.
// 프롬프트는 -p 인자로만 받는다 (stdin 불가). --mode plan = 파일 수정 불가, accept-edits = 수정 허용(1:1 작업 방).
import { run } from './_spawn.mjs';
import { tt } from '../lib/i18n.mjs';
import { openAgy } from '../lib/agy-live.mjs';
import { acpCommands } from '../lib/commands.mjs';
import { agyUsage } from '../lib/usage.mjs';
import { markOwn, markSaid } from '../lib/own.mjs';

export default {
  name: 'agy', label: 'Antigravity', bin: 'agy',
  setup: {
    pkg: { feed: `https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests/${process.platform}_${process.arch === 'x64' ? 'amd64' : process.arch}.json`, args: ['update'] }, // 버전 확인과 업데이트 (lib/ai-update.mjs)
    installs: {
      curl: 'curl -fsSL https://antigravity.google/cli/install.sh | bash',
      brew: 'brew install --cask antigravity-cli',
    },
    loginCmd: 'agy login',
    statusArgs: ['login', '--status'],
    parseLogin(code, out, err) {
      const text = `${out}\n${err}`;
      if (/unknown\s+flag|usage\s+of\s+agy/i.test(text)) return 'unknown';
      if (/not\s+signed\s+in|not\s+logged\s+in|signed\s+out/i.test(text)) return 'no';
      if (code === 0) return 'yes';
      if (code === 1) return 'no';
      return 'unknown';
    },
  },
  cmdAsks: true, // 편집 허용이어도 명령은 묻는다 (lib/perm.mjs의 askWhy)
  perms: ['read', 'ask', 'edit', 'auto', 'full'], // edit는 파일만 고치고 명령은 묻는다 (turn으로 한 번씩 부를 때는 물어볼 수 없어서 거절된다)
  usage() { return agyUsage(this.bin); }, // 구독 한도를 얼마나 썼는지 (lib/usage.mjs)
  // 1:1 작업에서 켜 둔 채 쓴다 (lib/agy-live.mjs)
  push: true, // 일하는 중에 말을 넣을 수 있다 (지금 보내기, 작업 중간에)
  live(o) { return openAgy({ bin: this.bin, ...o }); },
  slash: true,
  commands({ cwd }) { return acpCommands(this.bin, cwd); }, // 입력칸의 / 목록 (lib/commands.mjs)
  async models() {
    const { out } = await run(this.bin, ['models'], { timeoutMs: 60000 });
    return out.split('\n').filter(l => l.includes('\t')).map(l => { const [id, name] = l.split('\t'); return { id: id.trim(), name: name.trim() }; });
  },
  async turn({ sandbox, prompt, sessionId, cwd, model, timeoutMs, write, perm }) {
    const args = ['--output-format', 'json', ...(write && perm === 'full' ? ['--dangerously-skip-permissions'] : ['--mode', !write ? 'plan' : perm === 'auto' ? 'auto' : 'accept-edits'])];
    if (sessionId) args.push('--conversation', sessionId);
    if (model) args.push('--model', model);
    args.push('-p', prompt); if (!sessionId) markSaid(prompt);
    const { code, out, err } = await run(this.bin, args, { cwd, timeoutMs, sandbox });
    // agy는 응답 문자열 안의 줄바꿈을 이스케이프하지 않는다 → 제어문자를 이스케이프한 뒤 파싱
    let d;
    try { d = JSON.parse(out.trim().replace(/\r/g, '\\r').replace(/\n/g, '\\n').replace(/\t/g, '\\t')); }
    catch { throw new Error(tt('err.aiParse', { code, out: (err || out).slice(0, 600) })); }
    markOwn(d.conversation_id);
    if (d.status && d.status !== 'SUCCESS') throw new Error(tt('err.agyError', { status: d.status, msg: String(d.response ?? '').slice(0, 300) }));
    const u = d.usage ?? {};
    const usage = { model: model || null, input: u.input_tokens ?? 0, cached: u.cache_read_tokens ?? 0, output: (u.output_tokens ?? 0) + (u.thinking_tokens ?? 0) };
    const text = String(d.response ?? '').trim();
    return { text, sessionId: d.conversation_id ?? sessionId, usage, ...(!text && { raw: out.slice(0, 20000) }) }; // 빈 답이면 원래 출력도 넘긴다 (방 폴더에 남긴다)
  },
};
