// 스킬: 끄고 지워도 원본을 잃지 않고, 다른 AI의 스킬이 끊기지 않고, 받은 것을 확인한 그대로 까는지 (lib/skills.mjs). 임시 홈과 가짜 gh만 쓴다
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const home = realpathSync(mkdtempSync(join(tmpdir(), 'lycao-skills-'))), root = join(home, '.lycao'), at = (...p) => join(home, ...p); process.env.HOME = home; process.env.LYCAO_ROOT = root;
const put = (dir, text = '본문', head = '') => { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, 'SKILL.md'), `---\nname: x\ndescription: >-\n  첫 줄\n  둘째 줄\n${head}---\n${text}\n`); };
const ln = (to, p) => { mkdirSync(dirname(p), { recursive: true }); symlinkSync(to, p); };
const { fetchSkill, installSkill, listSkills, lookRepo, parseRepo, removeSkill, setSkill } = await import('../lib/skills.mjs');
test.after(() => rmSync(home, { recursive: true, force: true }));
const on = name => listSkills().find(s => s.name === name)?.on, body = (...p) => readFileSync(at(...p, 'SKILL.md'), 'utf8'), gone = name => readdirSync(join(root, 'skills-deleted')).filter(n => n.startsWith(`${name}-`));

test('AI마다 자기 폴더와 함께 보는 폴더를 읽고, 스킬이 아닌 폴더는 뺀다', () => {
  put(at('.claude/skills/mine')); put(at('.agents/skills/both')); mkdirSync(at('.claude/skills/synced'), { recursive: true });
  assert.deepEqual(listSkills().map(s => s.name), ['both', 'mine']); assert.equal(listSkills()[0].desc, '첫 줄 둘째 줄');
  assert.deepEqual(on('mine'), { claude: 'on', codex: 'off', agy: 'off', opencode: 'shared' }); assert.deepEqual(on('both'), { claude: 'off', codex: 'shared', agy: 'shared', opencode: 'shared' });
});
test('원본이 있는 AI에서 꺼도 다른 AI에서는 그대로 쓰고, 다 꺼도 목록에 남아 다시 켤 수 있다', () => {
  setSkill({ name: 'mine', ai: 'agy', on: true }); setSkill({ name: 'mine', ai: 'claude', on: false });
  assert.deepEqual(on('mine'), { claude: 'off', codex: 'off', agy: 'on', opencode: 'off' }); assert.match(body('.gemini/config/skills/mine'), /본문/);
  setSkill({ name: 'mine', ai: 'agy', on: false }); assert.deepEqual(on('mine'), { claude: 'off', codex: 'off', agy: 'off', opencode: 'off' });
  setSkill({ name: 'mine', ai: 'claude', on: true }); assert.match(body('.claude/skills/mine'), /본문/);
});
test('다른 곳을 가리키는 링크는 링크만 빼고, 폴더째 이어 둔 곳의 원본은 옮기지 않는다', () => {
  put(at('dot/linked')); ln(at('dot/linked'), at('.claude/skills/linked')); setSkill({ name: 'linked', ai: 'claude', on: false }); assert.equal(on('linked').claude, 'off');
  setSkill({ name: 'linked', ai: 'codex', on: true }); removeSkill('linked'); assert.equal(on('linked'), undefined); assert.match(body('dot/linked'), /본문/);
  rmSync(at('.gemini/config/skills'), { recursive: true, force: true }); put(at('dot/agy/swarm')); ln(at('dot/agy'), at('.gemini/config/skills')); setSkill({ name: 'swarm', ai: 'claude', on: true });
  assert.throws(() => setSkill({ name: 'swarm', ai: 'agy', on: false })); assert.throws(() => removeSkill('swarm')); assert.equal(on('swarm').agy, 'on'); assert.equal(on('swarm').claude, 'on'); assert.match(body('dot/agy/swarm'), /본문/);
});
test('지운 원본은 따로 남기고, 이름으로 다른 폴더를 건드리지 못한다', () => {
  removeSkill('mine'); assert.equal(on('mine'), undefined); assert.match(body('.lycao/skills-deleted', gone('mine')[0]), /본문/); assert.equal(lstatSync(at('.claude/skills/mine'), { throwIfNoEntry: false }), undefined);
  for (const name of ['../skills', '.', '..', '', null, 'a/b', '없는것']) { assert.throws(() => removeSkill(name)); assert.throws(() => setSkill({ name, ai: 'claude', on: false })); }
  assert.throws(() => setSkill({ name: 'both', ai: '__proto__', on: true }));
});
test('주소를 읽고, 저장소의 스킬 목록을 받는다', async () => {
  for (const u of ['a/b', 'https://github.com/a/b', 'github.com/a/b.git', 'https://github.com/a/b/']) assert.deepEqual(parseRepo(u), { repo: 'a/b', path: null });
  assert.deepEqual(parseRepo('https://github.com/a/b/tree/main/skills/c'), { repo: 'a/b', path: 'skills/c' });
  for (const u of ['', 'a', '--dir/x', 'https://gitlab.com/a/b', 'github.com/a', 'a/--dir']) assert.throws(() => parseRepo(u), u);
  assert.deepEqual((await lookRepo('a/b', async () => '[root] one\t하나\ntwo\t둘\n')).skills, [{ name: 'one', desc: '하나' }, { name: 'two', desc: '둘' }]);
});
const head = 'metadata:\n  github-repo: https://github.com/a/b\n  github-path: skills/new\n', gh = (text, extra = () => {}) => async args => { const d = join(args[args.indexOf('--dir') + 1], 'new'); put(d, text, head); writeFileSync(join(d, 'run.sh'), 'echo 1'); extra(d); return ''; };
test('받은 파일을 보여 준 뒤에만, 확인한 것만 깔고, 링크가 든 것과 이미 있는 이름은 막는다', async () => {
  await assert.rejects(fetchSkill({ repo: 'a/b', skill: 'new' }, gh('1', d => symlinkSync('/etc/hosts', join(d, 'x'))))); await assert.rejects(fetchSkill({ repo: 'a/b', skill: '--dir' }, gh('1'))); await assert.rejects(fetchSkill({ repo: 'a/b', skill: 'both' }, async args => { put(join(args.at(-1), 'both')); }));
  const g = await fetchSkill({ repo: 'a/b', skill: 'new' }, gh('1')); assert.deepEqual(g.files.map(f => [f.path, f.run]).sort(), [['SKILL.md', false], ['run.sh', true]]); assert.equal(on('new'), undefined);
  assert.throws(() => installSkill({ token: 'x', ais: [] })); assert.throws(() => installSkill({ token: g.token, ais: ['rm'] })); installSkill({ token: g.token, ais: ['claude', 'codex'] });
  assert.deepEqual(on('new'), { claude: 'on', codex: 'on', agy: 'off', opencode: 'shared' }); assert.throws(() => installSkill({ token: g.token, ais: [] }));
});
test('업데이트는 바뀐 것이 있을 때만 하고, 켜 둔 AI는 그대로이고, 예전 것을 남긴다', async () => {
  assert.equal((await fetchSkill({ update: 'new' }, gh('1'))).same, true); await assert.rejects(fetchSkill({ update: 'both' }, gh('1')));
  const g = await fetchSkill({ update: 'new' }, gh('2')); assert.match(body('.codex/skills/new'), /\n1\n/); installSkill({ token: g.token });
  assert.match(body('.codex/skills/new'), /\n2\n/); assert.equal(on('new').claude, 'on'); assert.match(body('.lycao/skills-deleted', gone('new')[0]), /\n1\n/); assert.ok(existsSync(at('.claude/skills/new/run.sh')));
});
