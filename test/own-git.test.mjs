// AI가 직접 하는 머지·푸시를 묻지 않고 거절한다 (lib/own-git.mjs). git은 돌리지 않고 글만 본다
// 기대값의 근거: 2026-12-30 사용자의 말 "lycao 말고 다른 걸 쓰면 무조건 거부", 태그와 다른 브랜치는 직접 올린다는 locales/prompts의 relay.md
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ownGit } from '../lib/own-git.mjs';
import { openAgy } from '../lib/agy-live.mjs';
import { openCodex } from '../lib/codex-live.mjs';
import { openClaude } from '../lib/claude-live.mjs';

const H = '/Users/u', R = `${H}/dev/app`, W = `${H}/.lycao/worktrees/app/yak`, guard = { repo: R, tree: W, into: () => 'main' }, alone = { repo: R, tree: null, into: () => 'main' };
const is = (l, want, g = guard, at = W) => { for (const c of l) assert.equal(ownGit(c, at, g, H), want, c); };

test('원래 폴더에 하는 머지는 돌려 써도 거절한다', () => is([`git -C ${R} merge --ff-only yak`, 'git -C ~/dev/app merge yak', `cd ${R} && git merge yak`, `git status && git fetch origin; cd "$HOME/dev/app"; git cherry-pick a1`, `bash -lc "git -C ${R} merge yak"`, `env A=1 git -C ${R} rebase yak`, `git -c user.name=x -C ${R}/sub merge yak`, 'git branch -f main HEAD', 'git update-ref refs/heads/main HEAD'], 'merge'));
test('기본 브랜치를 올리는 푸시는 거절한다', () => {
  const l = ['git push', 'git push origin', 'git push origin main', 'git push origin HEAD:main', 'git push origin +yak:refs/heads/main', 'git push --force origin main', 'git push --all', 'git push --follow-tags', 'git push -o ci.skip origin main', 'git push origin v1 main', 'git rebase main && git push . HEAD:main', `/bin/zsh -lc 'git push origin main'`];
  is(l, 'push'); is([...l, 'git push -u origin HEAD'], 'push', alone, R);
});
test('자기 워크트리의 일, 태그와 다른 브랜치의 푸시, 글로만 적힌 명령은 거절하지 않는다', () => {
  is(['git commit -am "git push origin main"', 'git merge main', 'git rebase main', 'git rebase --continue', 'git fetch origin', `git -C ${R} log main`, `git -C ${R} merge --abort`, 'git push origin v0.1.4', 'git push --tags', 'git push origin tag main', 'git push -u origin feat/x', 'git push --dry-run', 'git stash push', 'git branch -d main', 'echo "git push"', 'grep push .git/config'], null);
  is([`git -C ${R} merge feat/x`, 'git checkout main && git merge feat/x'], null, alone, R); is(['git push'], null, null);
});

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'lycao-own-'))), bin = join(tmp, 'ai'), LOG = join(tmp, 'log'); test.after(() => rmSync(tmp, { recursive: true, force: true }));
writeFileSync(bin, `#!/usr/bin/env node
require(${JSON.stringify(fileURLToPath(new URL('_live-cli.cjs', import.meta.url)))})(process.argv.slice(2), async ({ prompt, ask }) => { require('fs').appendFileSync(${JSON.stringify(LOG)}, prompt + '\\n'); return prompt.startsWith('돌려 ') ? await ask('Bash', { command: prompt.slice(3) }) ? '했음' : '못 함' : '이어서 함'; }, () => {});
`, { mode: 0o755 });
for (const [name, open] of [['Codex', openCodex], ['Antigravity', openAgy]]) for (const perm of ['edit', 'full']) test(`${name} ${perm}: 직접 푸시는 묻지 않고 거절하고, 다른 명령은 전과 같다`, async t => {
  writeFileSync(LOG, ''); const asks = [], s = open({ bin, cwd: tmp, perm, guard: { repo: R, tree: tmp, into: () => 'main' }, onAsk: q => { asks.push(q.input.command); s.answer(q.id, true); } }); t.after(() => s.kill());
  assert.notEqual((await s.turn('돌려 git push origin main', 5000)).text, '했음'); assert.deepEqual(asks, []);
  if (name === 'Antigravity') assert.match(readFileSync(LOG, 'utf8'), /\[\[merge: /, '까닭을 듣고 이어서 한다');
  assert.equal((await s.turn('돌려 git push origin v1', 5000)).text, '했음'); await s.close();
});

// 실제 Claude는 도구를 쓰기 전에 늘 훅(PreToolUse)부터 부른다. 전체 액세스여도 같다
test('Claude: 전체 액세스여도 훅에서 까닭과 함께 거절한다', async t => {
  const f = join(tmp, 'claude'); writeFileSync(f, `#!/usr/bin/env node
const out = o => console.log(JSON.stringify(o));
require('readline').createInterface({ input: process.stdin }).on('line', l => { const e = JSON.parse(l);
  if (e.type === 'control_request') return out({ type: 'control_response', response: { subtype: 'success', request_id: e.request_id } });
  if (e.type === 'user') { out({ type: 'system', subtype: 'init', session_id: 'S' }); out({ ...e, isReplay: true }); return out({ type: 'control_request', request_id: 'h', request: { subtype: 'hook_callback', callback_id: 'perm', input: { tool_name: 'Bash', cwd: ${JSON.stringify(tmp)}, tool_input: { command: e.message.content[0].text } } } }); }
  if (e.type === 'control_response') { const h = e.response.response.hookSpecificOutput; out({ type: 'result', subtype: 'success', result: h ? h.permissionDecision + ' ' + h.permissionDecisionReason : 'pass', session_id: 'S' }); } });
`, { mode: 0o755 });
  const s = openClaude({ bin: f, cwd: tmp, perm: 'full', guard: { repo: R, tree: tmp, into: () => 'main' } }); t.after(() => s.kill());
  assert.match((await s.turn('git push origin main', 5000)).text, /^deny .*\[\[merge: /); assert.equal((await s.turn('git push origin v1', 5000)).text, 'pass'); await s.close();
});
