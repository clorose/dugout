// AI CLI 업데이트: 깐 방법을 알아보고, 켜 둔 AI만, 답하는 중이 아닐 때만 업데이트하는지 (lib/ai-update.mjs). 가짜 실행 파일만 쓰고 밖에 묻지 않는다
import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'lycao-aiupd-'))), bin = join(tmp, 'bin'), log = join(tmp, 'log'), latest = join(tmp, 'latest.json'); mkdirSync(bin);
process.env.LYCAO_ROOT = join(tmp, 'root'); process.env.LYCAO_AI_LATEST = latest; process.env.PATH = `${bin}:/usr/bin:/bin`;
const sh = (f, body) => { mkdirSync(join(f, '..'), { recursive: true }); writeFileSync(f, `#!/bin/sh\n${body}\n`); chmodSync(f, 0o755); };
// 버전은 <이름>.v 파일에 있고, update를 부르면 next로 바뀐다
const cli = (f, name, next, up = 'update') => { writeFileSync(join(tmp, `${name}.v`), '1.0.0'); sh(f, `[ "$1" = "--version" ] && { echo "v$(cat ${tmp}/${name}.v) (x)"; exit; }\n[ "$1" = "${up}" ] && { echo "${name} $*" >> ${log}; ${next ? `echo ${next} > ${tmp}/${name}.v` : 'echo 막힘 >&2; exit 1'}; }`); };
const ran = () => existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [];
cli(join(bin, 'claude'), 'claude', '1.0.10'); cli(join(bin, 'agy'), 'agy', null);
const brewed = join(tmp, 'opt/Caskroom/codex/1.0.0/bin/codex'); cli(brewed, 'codex', '9.9.9'); symlinkSync(brewed, join(bin, 'codex'));
sh(join(tmp, 'opt/bin/brew'), `echo "brew $*" >> ${log}; echo 1.2.0 > ${tmp}/codex.v`);
writeFileSync(latest, JSON.stringify({ claude: '1.0.10', codex: '1.2.0', agy: '1.0.1' }));
const { aiVersions, autoUpdateAi, installOf, updateAi } = await import('../lib/ai-update.mjs'), { setTimes } = await import('../lib/tags.mjs');
test.after(() => rmSync(tmp, { recursive: true, force: true }));
const see = async o => Object.fromEntries((await aiVersions(o)).map(x => [x.id, x]));

test('깐 방법과 새 버전을 알아본다. 밖에 묻지 말라고 하면 지금 버전만, 깔리지 않은 AI는 뺀다', async () => {
  assert.deepEqual(installOf('codex'), { how: 'brew', brew: join(tmp, 'opt/bin/brew'), name: 'codex', cask: true }); assert.equal(installOf('claude').how, 'self'); assert.equal(installOf('opencode'), null);
  const l = await see(); assert.deepEqual(Object.keys(l).sort(), ['agy', 'claude', 'codex']); assert.equal(l.claude.version, '1.0.0'); assert.equal(l.claude.latest, '1.0.10');
  assert.equal((await see({ look: false })).claude.latest, undefined);
});
test('자동 업데이트는 켠 AI만, 답하는 중이면 끝난 뒤에 한다. Homebrew로 깐 것은 brew로 한다', async () => {
  assert.deepEqual(await autoUpdateAi({ wait: 5 }), []); assert.deepEqual(ran(), []); // 기본은 꺼짐
  setTimes({ updCodex: 1 }); let busy = 3; assert.deepEqual(await autoUpdateAi({ wait: 5, working: () => { if (busy) assert.deepEqual(ran(), []); return busy-- > 0; } }), ['codex']);
  assert.deepEqual(ran(), ['brew upgrade --cask codex']); const l = await see(); assert.equal(l.codex.version, '1.2.0'); assert.equal(l.codex.latest, undefined); assert.equal(l.codex.job, null);
});
test('누르면 그 AI의 명령으로 업데이트하고, 두 번 눌러도 한 번만 하고, 안 되면 까닭을 남긴다', async () => {
  const p = updateAi('claude', { working: () => false }); assert.equal(updateAi('claude'), null); await p; assert.deepEqual(ran().slice(1), ['claude update']); assert.equal((await see()).claude.version, '1.0.10');
  await updateAi('agy', { working: () => false }); const a = (await see()).agy; assert.equal(a.job.state, 'failed'); assert.match(a.job.error, /막힘/); assert.equal(a.version, '1.0.0'); assert.throws(() => updateAi('opencode')); assert.throws(() => updateAi('rm'));
});
