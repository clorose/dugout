// 레포의 개발 서버 찾기: 어느 레포의 것인지, 무엇으로 켜는지, [+]에 무엇이 나오는지, 이름.   node --test
// 가짜 홈의 파일만 읽는다. 아무것도 켜지 않고, lsof는 아무것도 안 찍는 가짜를 쓴다
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, chmodSync, existsSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { ko, koRe } from './_ko.mjs';

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'dugout-detect-')));
const HOME = join(tmp, 'home'), DEV = join(HOME, 'dev'), ROOT = join(tmp, 'root'), LSOF = join(tmp, 'lsof');
const write = (dir, files) => { for (const [f, text] of Object.entries(files)) { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), typeof text === 'string' ? text : JSON.stringify(text)); } return dir; };
const app = (name, files) => write(join(DEV, name), files);
const pkg = scripts => ({ name: 'x', scripts });

// ---------- 가짜 레포들 (묶음 폴더 ~/dev 바로 아래) ----------
const nodeApp = app('node-app', { 'package.json': pkg({ start: 'node server.js', dev: 'vite' }), 'pnpm-lock.yaml': '' });
const pmField = app('pm-field', { 'package.json': { packageManager: 'yarn@4.0.0', scripts: { dev: 'vite' } }, 'pnpm-lock.yaml': '' });
const noLock = app('no-lock', { 'package.json': pkg({ serve: 'http-server', build: 'tsc' }) });
const mono = app('mono', {
  'package.json': pkg({ dev: 'pnpm -r dev' }), 'pnpm-lock.yaml': '',
  'apps/web/package.json': pkg({ dev: 'vite' }), 'apps/api/package.json': pkg({ start: 'node index.js' }),
  'node_modules/dep/package.json': pkg({ dev: 'vite' }), 'local/scratch/package.json': pkg({ dev: 'vite' }), 'shared/design/package.json': pkg({ dev: 'vite' }), '.cache/tool/package.json': pkg({ dev: 'vite' }),
});
const launcherOnly = app('launcher-only', { 'package.json': pkg({ dev: 'turbo dev' }) });
const django = app('django-site', { 'manage.py': '#!/usr/bin/env python\n', 'requirements.txt': 'django\nfastapi\n' });
const djangoVenv = app('django-venv', { 'manage.py': '#!/usr/bin/env python\n', '.venv/bin/python': '' });
const fast = app('fast', { 'requirements.txt': 'fastapi\nuvicorn\n' });
const flasky = app('flasky', { 'pyproject.toml': '[project]\ndependencies = ["Flask>=3"]\n' });
const spring = app('spring', { 'pom.xml': '<artifactId>spring-boot-starter-web</artifactId>', 'mvnw': '' });
const brokenJson = app('broken-json', { 'package.json': '{ "scripts": ' });
const docsOnly = app('docs-only', { 'README.md': '# 문서만' });
const scriptsOnly = app('scripts-only', {
  'package.json': { scripts: { build: 'tsc', lint: 'eslint .', test: 'node scripts/test.mjs', check: 'node server.mjs', worker: 'node worker.mjs', 'dev:server': 'node --watch server.mjs' }, lycao: { servers: { worker: '메일 발송기', build: 42 } } },
  'server.mjs': "import express from 'express'; const app = express(); app.listen(4100);", 'worker.mjs': 'setInterval(() => {}, 1000);', 'scripts/test.mjs': 'process.exit(0);',
});
// git 저장소와 그 워크트리 (git이 쓰는 .git 파일 꼴 그대로)
const gitRepo = write(join(DEV, 'git-repo'), { '.git/HEAD': 'ref: refs/heads/main\n', 'packages/web/src/index.js': '' });
const worktree = write(join(HOME, 'worktrees', 'fix-cart'), { '.git': `gitdir: ${gitRepo}/.git/worktrees/fix-cart\n`, 'packages/web/index.js': '' });
write(join(HOME, 'notes', 'todo'), { 'memo.md': '' });
writeFileSync(LSOF, '#!/bin/sh\nexit 0\n'); chmodSync(LSOF, 0o755);

process.env.HOME = HOME; process.env.LYCAO_ROOT = process.env.DUGOUT_ROOT = ROOT; process.env.DUGOUT_PROJECTS = DEV; process.env.DUGOUT_LSOF = LSOF;
const m = await import('../lib/servers.mjs');
test.after(() => rmSync(tmp, { recursive: true, force: true }));
const NAMES = join(ROOT, '.servers', 'names.json');
test.beforeEach(() => rmSync(join(ROOT, '.servers'), { recursive: true, force: true }));
const found = repo => m.startable(repo).map(c => [c.name, c.kind, c.cmd]);

// ---------- 어느 레포의 것인가 ----------
// [DT] ARCHITECTURE: 포트를 연 프로세스의 작업 폴더를 보고 레포에 묶는다 (워크트리는 원래 레포로)
for (const [name, cwd, want] of [
  ['git 저장소 루트', gitRepo, { path: gitRepo, worktree: null }],
  ['git 저장소의 하위 폴더', join(gitRepo, 'packages', 'web', 'src'), { path: gitRepo, worktree: null }],
  ['워크트리는 원래 레포에 묶고 워크트리 이름을 단다', worktree, { path: gitRepo, worktree: 'fix-cart', root: worktree }],
  ['워크트리의 하위 폴더', join(worktree, 'packages', 'web'), { path: gitRepo, worktree: 'fix-cart', root: worktree }],
  ['git이 아니면 묶음 폴더 바로 아래 폴더가 레포', mono, { path: mono, worktree: null }],
  ['git이 아닌 레포의 하위 폴더', join(mono, 'apps', 'web'), { path: mono, worktree: null }],
]) test(`레포 찾기: ${name}`, () => assert.deepEqual(m.repoOf(cwd), want));
// [L3·Neg] 레포가 아닌 곳
for (const [name, cwd] of [['홈 밖', '/usr/local'], ['홈 자체', HOME], ['묶음 폴더 자체', DEV], ['묶음 밖의 git 아닌 폴더', join(HOME, 'notes', 'todo')]])
  test(`레포 찾기: ${name}는 레포가 아니다`, () => assert.equal(m.repoOf(cwd), null));

// [L1·EP] [L2·EP·invalid] 화면이 프로젝트를 이름으로 묶어서 이름으로 레포를 찾는다
for (const [name, key, want] of [['있는 레포 이름', 'node-app', nodeApp], ['없는 이름', 'no-such-repo', null], ['경로를 빠져나가려는 이름', '../../etc', null], ['묶음 폴더 이름', 'dev', null]])
  test(`이름으로 레포 찾기: ${name}`, async () => assert.equal(await m.repoByName(key), want));

// ---------- 무엇으로 켜는가 ----------
test('package.json에 dev가 있으면 dev로 켜고, lock 파일로 패키지 매니저를 고른다', () => {
  // [L1·EP] [Prio] dev > start. 레포 루트의 서버 이름은 "서버"
  assert.deepEqual(found(nodeApp), [['서버', 'node', 'pnpm run dev']]);
  assert.equal(m.startable(nodeApp)[0].script, 'dev');
});
test('package.json의 packageManager가 lock 파일보다 먼저다', () => {
  // [Prio] [Assumption]
  assert.deepEqual(found(pmField), [['서버', 'node', 'yarn run dev']]);
});
test('dev도 start도 없으면 serve로 켜고, 아무 단서가 없으면 npm으로 켠다', () => {
  // [L2·BV] [Assumption] dev > start > serve, 기본 패키지 매니저
  assert.deepEqual(found(noLock), [['서버', 'node', 'npm run serve']]);
});
test('다른 패키지를 켜 주기만 하는 루트 스크립트는 빼고 하위 패키지의 서버를 폴더 이름으로 보여 준다', () => {
  // [L1·EP] [L3·Neg] README: 기본은 하위 폴더·스크립트 이름. node_modules·local·shared·숨김 폴더 안은 보지 않는다
  assert.deepEqual(found(mono).sort(), [['api', 'node', 'pnpm run start'], ['web', 'node', 'pnpm run dev']]);
  assert.deepEqual(m.startable(mono).map(c => c.dir).sort(), [join(mono, 'apps', 'api'), join(mono, 'apps', 'web')]);
});
test('켜 주기만 하는 스크립트밖에 없으면 그것이라도 보여 준다', () => {
  // [L2·BV] [Assumption]
  assert.deepEqual(found(launcherOnly), [['서버', 'launcher', 'npm run dev']]);
});
// [DT] [Assumption] 파이썬·자바 서버 틀의 대표 칸 (Streamlit·Gradio·Gradle·uv는 넣지 않았다)
for (const [name, repo, want] of [
  ['Django는 manage.py로 켜고 같은 폴더의 requirements.txt는 따로 세지 않는다', django, [['서버', 'Django', 'python3 manage.py runserver']]],
  ['가상 환경이 있으면 그 안의 python으로 켠다', djangoVenv, [['서버', 'Django', '.venv/bin/python manage.py runserver']]],
  ['FastAPI', fast, [['서버', 'FastAPI', 'fastapi dev']]],
  ['Flask (대소문자 무시)', flasky, [['서버', 'Flask', 'flask run']]],
  ['Spring Boot는 mvnw가 있으면 그것으로', spring, [['서버', 'Spring Boot', './mvnw spring-boot:run']]],
]) test(`켜는 명령: ${name}`, () => assert.deepEqual(found(repo), want));
// [L3·Neg] 켤 서버가 없는 레포
for (const [name, repo] of [['깨진 package.json', brokenJson], ['표시 파일이 없는 레포', docsOnly], ['dev·start·serve가 없는 package.json', scriptsOnly]])
  test(`켜는 명령: ${name}에서는 아무것도 찾지 않는다`, () => assert.deepEqual(m.startable(repo), []));
test('같은 서버는 볼 때마다 같은 key를 받고 서버마다 key가 다르다', () => {
  // [Inv] 화면은 명령이 아니라 key로만 서버를 가리킨다
  const a = m.startable(mono).map(c => c.key), b = m.startable(mono).map(c => c.key);
  assert.deepEqual(a, b);
  assert.equal(new Set([...a, ...m.startable(nodeApp).map(c => c.key)]).size, 3);
  for (const k of a) assert.match(k, /^[0-9a-f]{12}$/);
});

test('켤 수 있는 서버가 있는 레포 이름을 이름 순으로 준다', async () => {
  // [L1·EP] [L3·Neg] 묶음 폴더 자체와 서버가 없는 레포(broken-json, docs-only, scripts-only, git-repo)는 빠진다
  assert.deepEqual(await m.reposWithServers(), ['django-site', 'django-venv', 'fast', 'flasky', 'launcher-only', 'mono', 'no-lock', 'node-app', 'pm-field', 'spring']);
});

// ---------- [+]에 나오는 스크립트 ----------
test('[+]에는 돌리면 끝나는 스크립트가 나오지 않고 켜 두는 스크립트만 나온다', async () => {
  // [L1·EP] [L3·Neg] README: build, lint, test처럼 돌리면 끝나는 명령은 나오지 않는다
  const list = await m.scriptsOf('scripts-only');
  assert.deepEqual(list.map(c => c.script), ['check', 'worker', 'dev:server']);
  for (const gone of ['build', 'lint', 'test']) assert.ok(!list.some(c => c.script === gone), gone);
});
test('이름은 check여도 서버를 여는 스크립트는 [+]에 나오고 역할과 포트가 붙는다', async () => {
  // [DT] 이름이 끝나는 뜻 × 명령이 서버를 엶 → 나온다
  const by = Object.fromEntries((await m.scriptsOf('scripts-only')).map(c => [c.script, c]));
  assert.deepEqual([by.check.role, by.check.tag, by.check.port], ['백엔드', '', 4100]);
  assert.deepEqual([by['dev:server'].role, by['dev:server'].tag], ['백엔드', '개발용']);
  assert.deepEqual([by.worker.role, by.worker.port], [null, null], '모르는 것은 지어내지 않는다');
  assert.deepEqual([by.check.body, by.check.dir], ['node server.mjs', '']);
});
test('package.json의 lycao.servers에 적은 이름이 [+]에 같이 나온다', async () => {
  // [L1·EP] README: "lycao": { "servers": { "dev": "어드민 화면" } }
  const by = Object.fromEntries((await m.scriptsOf('scripts-only')).map(c => [c.script, c.label]));
  assert.deepEqual(by, { check: null, worker: '메일 발송기', 'dev:server': null });
});
test('이미 목록에 있는 서버는 [+]에 다시 나오지 않는다', async () => {
  // [L3·Neg] node-app의 dev는 자동으로 찾은 서버다
  assert.deepEqual((await m.scriptsOf('node-app')).map(c => c.script), ['start']);
});
test('모르는 레포의 [+]는 비어 있다', async () => {
  // [L2·EP·invalid]
  assert.deepEqual(await m.scriptsOf('no-such-repo'), []);
});

// ---------- 서버 목록과 이름 ----------
test('꺼진 서버는 켜는 명령과 폴더가 붙어 나온다', async () => {
  // [L1·EP]
  const list = await m.serversOf('mono');
  assert.deepEqual(list.map(s => [s.name, s.on, s.starting, s.cmd, s.dir, s.project]).sort(), [['api', false, false, 'pnpm run start', '~/dev/mono/apps/api', 'mono'], ['web', false, false, 'pnpm run dev', '~/dev/mono/apps/web', 'mono']]);
  for (const s of list) assert.equal(s.id, `key:${s.key}`);
  assert.deepEqual(list.find(s => s.name === 'web').role, '화면');
});
test('별명을 붙이면 names.json에 레포와 key로 남고, 비우면 지워진다', async () => {
  // [L1·EP] [Inv] README: 별명을 붙일 수 있고(~/.lycao/.servers/names.json)
  const [dev] = await m.serversOf('node-app');
  assert.deepEqual(await m.renameServer('node-app', dev.key, '  쇼핑몰 화면 '), { ok: true, label: '쇼핑몰 화면' });
  assert.deepEqual(JSON.parse(readFileSync(NAMES, 'utf8')), { [nodeApp]: { [dev.key]: '쇼핑몰 화면' } });
  assert.deepEqual((await m.serversOf('node-app')).map(s => [s.label, s.customLabel]), [['쇼핑몰 화면', '쇼핑몰 화면']]);
  assert.deepEqual(await m.renameServer('node-app', dev.key, '   '), { ok: true, label: null });
  assert.deepEqual(JSON.parse(readFileSync(NAMES, 'utf8')), {});
  assert.deepEqual((await m.serversOf('node-app')).map(s => [s.label, s.customLabel]), [[null, null]]);
});
test('한 서버의 별명을 바꿔도 다른 서버와 다른 레포의 별명은 그대로다', async () => {
  // [Inv]
  const [web, api] = (await m.serversOf('mono')).sort((a, b) => a.name.localeCompare(b.name)).reverse(), [dev] = await m.serversOf('node-app');
  await m.renameServer('mono', web.key, '프론트'); await m.renameServer('mono', api.key, '백'); await m.renameServer('node-app', dev.key, '몰');
  await m.renameServer('mono', web.key, '');
  assert.deepEqual(JSON.parse(readFileSync(NAMES, 'utf8')), { [mono]: { [api.key]: '백' }, [nodeApp]: { [dev.key]: '몰' } });
});
// [L2·BV] [Assumption] 별명은 40자까지
for (const [len, want] of [[40, 40], [41, 40]]) test(`별명 ${len}자는 ${want}자로 저장된다`, async () => {
  const [dev] = await m.serversOf('node-app');
  assert.equal((await m.renameServer('node-app', dev.key, '가'.repeat(len))).label, '가'.repeat(want));
});
// [L2·EP·invalid] 실패 원인마다 따로
for (const [name, repo, key] of [['모르는 레포', 'no-such-repo', 'abc'], ['빈 key', 'node-app', ''], ['문자열이 아닌 key', 'node-app', 42]]) test(`별명: ${name}면 받지 않는다`, async () => {
  await assert.rejects(m.renameServer(repo, key, ko('slash.opt.name')), koRe('err.srvRenameMissing'));
  assert.ok(!existsSync(NAMES), '별명 파일을 만들지 않는다');
});

// ---------- 넣기 · 빼기 ----------
const jsonOf = f => JSON.parse(readFileSync(join(ROOT, '.servers', f), 'utf8'));
test('[+]로 넣은 스크립트는 added.json에 key로만 남아 목록에 나오고, 빼면 지워진다', async () => {
  // [ST] 없음 → 넣음 → 뺌. [Inv] 명령이 아니라 key만 둔다 (무엇을 켤지는 늘 그 레포의 package.json이 정한다)
  const worker = (await m.scriptsOf('scripts-only')).find(c => c.script === 'worker');
  assert.deepEqual(await m.addServer('scripts-only', worker.key), { ok: true });
  assert.deepEqual(jsonOf('added.json'), { [scriptsOnly]: [worker.key] });
  assert.deepEqual((await m.serversOf('scripts-only')).map(s => [s.name, s.script, s.on, s.label, s.cmd]), [['worker', 'worker', false, '메일 발송기', 'npm run worker']]);
  assert.ok(!(await m.scriptsOf('scripts-only')).some(c => c.key === worker.key), '넣은 것은 [+]에서 빠진다');
  assert.deepEqual(await m.removeServer('scripts-only', worker.key), { ok: true });
  assert.deepEqual(jsonOf('added.json'), {});
  assert.deepEqual(await m.serversOf('scripts-only'), []);
});
test('이미 넣은 스크립트는 또 넣을 수 없다', async () => {
  // [L2·EP·invalid] 같은 서버가 두 줄로 생기지 않는다
  const worker = (await m.scriptsOf('scripts-only')).find(c => c.script === 'worker');
  await m.addServer('scripts-only', worker.key);
  await assert.rejects(m.addServer('scripts-only', worker.key), koRe('err.srvScriptMissing'));
  assert.deepEqual(jsonOf('added.json'), { [scriptsOnly]: [worker.key] });
});
// [L3·Neg] README: 명령을 직접 입력하는 칸은 없다. [+]에 나온 key가 아니면 받지 않는다
for (const [name, repo, key] of [['명령을 key 자리에 넣은 것', 'scripts-only', 'rm -rf /'], ['끝나는 스크립트 이름', 'scripts-only', 'build'], ['모르는 레포', 'no-such-repo', 'abc']]) test(`넣기: ${name}은 받지 않는다`, async () => {
  await assert.rejects(m.addServer(repo, key), koRe('err.srvScriptMissing'));
  assert.ok(!existsSync(join(ROOT, '.servers', 'added.json')), 'added.json을 만들지 않는다');
});
for (const [name, repo, key] of [['목록에 없는 key', 'node-app', 'nope'], ['모르는 레포', 'no-such-repo', 'abc']]) test(`빼기: ${name}는 뺄 수 없다`, async () => {
  // [L2·EP·invalid]
  await assert.rejects(m.removeServer(repo, key), koRe('err.srvNotListed'));
  assert.ok(!existsSync(join(ROOT, '.servers', 'hidden.json')));
});
test('자동으로 찾은 서버를 빼면 hidden.json에 남고, [+]에서 다시 넣으면 지워진다', async () => {
  // [ST] 보임 → 뺌 → 다시 넣음. README: 꺼진 서버는 줄의 [×]로 빼고, 뺀 것은 [+]에서 다시 넣는다
  const [dev] = await m.serversOf('node-app');
  await m.removeServer('node-app', dev.key);
  assert.deepEqual(jsonOf('hidden.json'), { [nodeApp]: [dev.key] });
  assert.deepEqual(await m.serversOf('node-app'), []);
  assert.deepEqual((await m.scriptsOf('node-app')).map(c => c.script), ['dev', 'start']);
  await m.addServer('node-app', dev.key);
  assert.deepEqual(jsonOf('hidden.json'), {});
  assert.ok(!existsSync(join(ROOT, '.servers', 'added.json')), '뺐던 것을 되돌릴 때는 added.json에 넣지 않는다');
  assert.deepEqual((await m.serversOf('node-app')).map(s => s.key), [dev.key]);
});
