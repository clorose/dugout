// 원래 폴더의 커밋 안 한 파일 정리 (lib/home-files.mjs, lib/tidy.mjs, lib/marks.mjs, ui/server.mjs /api/projects/files). 임시 저장소만 쓰고 AI는 부르지 않는다.   node --test
// 근거: 요구사항 1~7 (각 시험의 [R번호]). [Assumption]은 요구사항에 글자로 없는 것
import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import http from 'node:http';
import net from 'node:net';
import { ko, koRe } from './_ko.mjs';

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'lycao-files-'))), ROOT = join(tmp, 'root'), BIN = join(tmp, 'bin');
for (const d of [ROOT, BIN, join(tmp, 'home')]) mkdirSync(d, { recursive: true });
for (const k of Object.keys(process.env)) if (/^(GIT_|DUGGLE_|AI_DEBATE_|LYCAO_|DUGOUT_)/.test(k)) delete process.env[k];
Object.assign(process.env, { HOME: join(tmp, 'home'), LYCAO_ROOT: ROOT, DUGOUT_ROOT: ROOT, LYCAO_LANG: 'ko', DUGOUT_CLAUDE_DIR: '/nonexistent', DUGOUT_CODEX_DIR: '/nonexistent', DUGOUT_ORCA: '/nonexistent', DUGOUT_TMUX: '/nonexistent', DUGOUT_LSOF: '/nonexistent',
  GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' });
test.after(() => rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

const { homeFiles, pickFiles, keepFiles, dropFiles, showFile } = await import('../lib/home-files.mjs');
const { restoreTrash, listTrash, purgeTrash, trashRoom, viewTrash, readTrash } = await import('../lib/trash.mjs');
const { takeMarks } = await import('../lib/marks.mjs');
const { postRelay, runRelays, hasRelays } = await import('../lib/relay.mjs');
const C = await import('../lib/coach.mjs'), R = await import('../lib/room.mjs');

const git = (cwd, ...a) => execFileSync('git', ['-C', cwd, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).replace(/\n$/, '');
const tryGit = (cwd, ...a) => spawnSync('git', ['-C', cwd, ...a], { encoding: 'utf8' });
const put = (d, f, text) => { mkdirSync(dirname(join(d, f)), { recursive: true }); writeFileSync(join(d, f), text); };
const read = (d, f) => readFileSync(join(d, f), 'utf8');
const del = (d, f) => rmSync(join(d, f), { recursive: true });
const commit = (d, msg = 'c') => { git(d, 'add', '-A'); git(d, 'commit', '-qm', msg); };
let n = 0;
function repo(files = { 'app.js': '1\n' }) {
  const d = join(tmp, `shop-${++n}`); mkdirSync(d); git(d, 'init', '-q', '-b', 'main');
  for (const [f, t] of Object.entries(files)) put(d, f, t);
  commit(d, '처음'); return d;
}
// 폴더에 지금 있는 파일 전부 (.git 제외): 내용, 실행 권한, 링크
function walk(top, at = '', out = {}) {
  for (const name of readdirSync(join(top, at)).sort()) {
    if (name === '.git') continue;
    const f = at ? `${at}/${name}` : name, s = lstatSync(join(top, f));
    if (s.isDirectory()) walk(top, f, out);
    else out[f] = s.isSymbolicLink() ? `-> ${readlinkSync(join(top, f))}` : `${s.mode & 0o111 ? 'x ' : ''}${readFileSync(join(top, f), 'utf8')}`;
  }
  return out;
}
const status = d => git(d, 'status', '--porcelain', '-z', '-uall', '--no-renames');
const snap = d => ({ head: git(d, 'rev-parse', 'HEAD'), status: status(d), index: git(d, 'ls-files', '-s'), files: walk(d) });
const all = d => homeFiles(d);
const pick = (d, ...names) => { const { picks, unknown } = pickFiles(all(d), names); assert.deepEqual(unknown, []); return picks; };
const changed = d => git(d, 'show', '--name-status', '--no-renames', '--format=', '-z', 'HEAD').split('\0').filter(Boolean).reduce((o, x, i, l) => (i % 2 ? o : { ...o, [l[i + 1]]: x }), {});
const trashIds = () => existsSync(join(ROOT, '.trash')) ? readdirSync(join(ROOT, '.trash')).sort() : [];

// ---------- [R1] 목록 ----------
const LONG = 'rename me please\n'.repeat(5);
test('[R1] 파일마다 한 줄: 새/고침/지움/이름 바꿈과 크기·시각. 무시한 파일, 안에 든 저장소, 하위 모듈은 없다. 특수한 이름은 그대로', () => {
  const sub = repo({ 'lib.js': '1\n' }), d = repo({ '.gitignore': 'ignored/\n*.log\n', 'mod.js': '1\n', 'del.js': 'd\n', 'old name.js': LONG, 'same.js': 's\n' });
  git(d, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', sub, 'deps/sub'); commit(d, '하위 모듈');
  put(d, 'deps/sub/lib.js', 'dirty\n'); put(d, 'deps/sub/new.js', 'n\n');
  put(d, 'mod.js', '22\n'); del(d, 'del.js'); git(d, 'mv', 'old name.js', '새 이름.js');
  const fresh = ['new/deep/a.js', 'new/deep/b.js', '한글 파일.txt', 'app/[id]/page.tsx', 'a*b.txt', '*', ' 앞 공백', '-dash', ':colon', 'say "hi".js'];
  for (const f of fresh) put(d, f, 'abc');
  put(d, 'ignored/x.js', 'x'); put(d, 'run.log', 'x');
  const inner = join(d, 'vendor/inner'); mkdirSync(inner, { recursive: true }); git(inner, 'init', '-q'); put(inner, 'i.js', '1');
  const list = all(d), by = Object.fromEntries(list.map(x => [x.file, x]));
  assert.deepEqual(Object.fromEntries(list.map(x => [x.file, x.status])), { ...Object.fromEntries(fresh.map(f => [f, 'A'])), 'mod.js': 'M', 'del.js': 'D', '새 이름.js': 'R' });
  assert.equal(list.length, fresh.length + 3);
  assert.equal(by['새 이름.js'].was, 'old name.js');
  assert.deepEqual([by['mod.js'].size, by['a*b.txt'].size], [3, 3]);
  assert.ok(Math.abs(by['mod.js'].at - lstatSync(join(d, 'mod.js')).mtimeMs) < 2);
});
test('[R1] 지운 하위 모듈은 파일 목록에 나오지 않는다', () => {
  const sub = repo({ 'lib.js': '1\n' }), d = repo();
  git(d, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', sub, 'deps/sub'); commit(d, '하위 모듈'); del(d, 'deps/sub');
  assert.deepEqual(all(d).map(x => x.file), []);
});

// ---------- [R2] 고르기 ----------
test('[R2] 이름이나 폴더로 고른다. glob 문자는 글자 그대로이고, 없는 이름은 따로 알린다', () => {
  const list = ['src/a.js', 'src/x/b.js', 'src-old/c.js', 'app/[id]/p.tsx', 'app/i/p.tsx', '*', 'readme.md'].map(file => ({ file }));
  const rows = [
    [['src'], ['src/a.js', 'src/x/b.js'], []], [['src/'], ['src/a.js', 'src/x/b.js'], []], [['./src/x'], ['src/x/b.js'], []], [['`readme.md`'], ['readme.md'], []],
    [['app/[id]'], ['app/[id]/p.tsx'], []], [['*'], ['*'], []], [['src/*'], [], ['src/*']], [['sr', 'readme', 'none.js'], [], ['sr', 'readme', 'none.js']],
    [['src', 'src/a.js'], ['src/a.js', 'src/x/b.js'], []], [['', '  '], [], []],
  ];
  for (const [names, files, unknown] of rows) { const r = pickFiles(list, names); assert.deepEqual([r.picks.map(x => x.file).sort(), r.unknown], [files.sort(), unknown], JSON.stringify(names)); }
});

// ---------- [R3]·[R4] 상태마다 커밋하고, 버리고 되살린다 ----------
const BASE = { 'm.js': 'm1\n', 'g.js': 'g1\n', 'old.js': LONG, 'run.sh': 'echo\n', 'app/[id]/p.tsx': 'p1\n', 'app/i/p.tsx': 'i1\n', 'deep/only/o.js': 'o1\n', 'ln': 'plain\n' };
// [이름, 바꾸기, 고를 이름(없으면 전부)]
const STATES = [
  ['고침(스테이지 안 함)', d => put(d, 'm.js', 'm2\n')],
  ['고침(스테이지)', d => { put(d, 'm.js', 'm2\n'); git(d, 'add', 'm.js'); }],
  ['일부만 스테이지', d => { put(d, 'm.js', 'm2\n'); git(d, 'add', 'm.js'); put(d, 'm.js', 'm3\n'); }],
  ['새 파일', d => put(d, 'new/sub/n.js', 'n\n')],
  ['올린 새 파일', d => { put(d, 'n.js', 'n\n'); git(d, 'add', 'n.js'); }],
  ['올린 뒤 또 고친 새 파일', d => { put(d, 'n.js', 'n\n'); git(d, 'add', 'n.js'); put(d, 'n.js', 'n2\n'); }],
  ['git add -N', d => { put(d, 'n.js', 'n\n'); git(d, 'add', '-N', 'n.js'); }],
  ['지움(폴더째)', d => del(d, 'deep')],
  ['git rm으로 지움', d => git(d, 'rm', '-q', 'g.js')],
  ['git mv', d => { mkdirSync(join(d, 'moved')); git(d, 'mv', 'old.js', 'moved/new.js'); }],
  ['git mv 뒤 고침', d => { git(d, 'mv', 'old.js', 'new.js'); put(d, 'new.js', LONG + 'more\n'); }],
  ['glob 문자 이름', d => { put(d, 'app/[id]/p.tsx', 'p2\n'); put(d, 'app/i/p.tsx', 'i2\n'); }, ['app/[id]/p.tsx']],
  ['실행 권한만', d => chmodSync(join(d, 'run.sh'), 0o755)],
  ['실행 권한 있는 새 파일', d => { put(d, 'x.sh', 'x\n'); chmodSync(join(d, 'x.sh'), 0o755); }],
  ['새 심볼릭 링크(깨진 것, 폴더를 가리키는 것)', d => { symlinkSync('no/where', join(d, 'broken')); symlinkSync('app', join(d, 'dirlink')); }],
  ['파일이 링크로 바뀜', d => { del(d, 'ln'); symlinkSync('m.js', join(d, 'ln')); }],
  ['파일이 깨진 링크로 바뀜', d => { del(d, 'ln'); symlinkSync('no/where', join(d, 'ln')); }],
  ['한글·공백·별표 이름', d => { put(d, '한글 폴더/새 파일 *.txt', 'k\n'); put(d, '*', 's\n'); }],
];
for (const [name, change, names] of STATES) {
  test(`[R3] 커밋: ${name}`, async () => {
    const d = repo(BASE); change(d);
    put(d, 'keep-out.js', 'staged\n'); git(d, 'add', 'keep-out.js'); put(d, 'keep-out.js', 'worktree\n'); put(d, 'loose.js', 'l\n');
    const picks = pickFiles(all(d), names ?? all(d).map(x => x.file).filter(f => !['keep-out.js', 'loose.js'].includes(f))).picks;
    const mine = new Set(picks.flatMap(x => [x.file, x.was].filter(Boolean)));
    const rest = () => ({ status: status(d).split('\0').filter(l => l && !mine.has(l.slice(3))).sort(), index: git(d, 'ls-files', '-s', '-z').split('\0').filter(l => l && !mine.has(l.split('\t')[1])), files: walk(d) });
    const was = rest(), r = await keepFiles(d, '골라 넣기', picks);
    assert.deepEqual(rest(), was, '고르지 않은 것과 폴더 내용은 그대로');
    assert.deepEqual([r.n, r.into, git(d, 'log', '-1', '--format=%s'), r.secret], [picks.length, 'main', '골라 넣기', []]);
    assert.deepEqual(Object.keys(changed(d)).filter(f => !mine.has(f)), [], '고르지 않은 것은 커밋에 없다');
    assert.equal(git(d, 'status', '--porcelain', '--', ...[...mine].map(f => `:(literal)${f}`)), '', '고른 것은 남지 않는다');
  });
  test(`[R4] 버리고 되살리기: ${name}`, () => {
    const d = repo(BASE); change(d); put(d, 'loose.js', 'l\n'); put(d, 'other.js', 'staged\n'); git(d, 'add', 'other.js');
    const picks = pickFiles(all(d), names ?? all(d).map(x => x.file).filter(f => !['loose.js', 'other.js'].includes(f))).picks;
    const mine = new Set(picks.flatMap(x => [x.file, x.was].filter(Boolean))), was = walk(d);
    const others = () => status(d).split('\0').filter(l => l && !mine.has(l.slice(3))).sort(), rest = others();
    const r = dropFiles(d, picks), now = walk(d);
    assert.equal(r.n, picks.length);
    assert.deepEqual(others(), rest, '고르지 않은 것은 그대로');
    assert.equal(git(d, 'status', '--porcelain', '--', ...[...mine].map(f => `:(literal)${f}`)), '', '고른 것은 마지막 커밋 상태');
    for (const f of ['loose.js', 'other.js']) assert.equal(now[f], was[f]);
    if (picks.every(x => x.status === 'D')) return; // 되살리기는 아래 따로
    assert.ok(r.id); const back = restoreTrash(r.id);
    assert.equal(back.ok, true); assert.deepEqual(walk(d), was); assert.ok(!trashIds().includes(r.id));
  });
}
test('[R3] 올렸다가 작업 파일만 지운 새 파일(AD): 커밋 대상이면 실패 없이 처리되고 다른 파일은 그대로', async () => {
  const d = repo(); put(d, 'gone.js', 'x\n'); git(d, 'add', 'gone.js'); del(d, 'gone.js'); put(d, 'app.js', '2\n');
  await keepFiles(d, '전부', all(d)); // 목록에 보인 것을 전부 고른다
  assert.deepEqual(changed(d), { 'app.js': 'M' }); assert.equal(status(d), '');
});
for (const [name, change] of [['지움만', d => del(d, 'g.js')], ['고침과 함께 지움', d => { put(d, 'm.js', 'm2\n'); del(d, 'g.js'); }]]) {
  test(`[R4] 지운 파일을 버린 것도 되살리면 버리기 전(지워진 상태)과 같다: ${name}`, () => {
    const d = repo(BASE); change(d); const was = walk(d), r = dropFiles(d, all(d));
    assert.equal(read(d, 'g.js'), 'g1\n');
    assert.ok(r.id, '휴지통 항목이 있어야 되살린다'); restoreTrash(r.id); assert.deepEqual(walk(d), was);
  });
}

// ---------- [R4] 되살릴 자리가 달라졌으면 아무것도 하지 않는다 ----------
const CONFLICTS = [
  ['고친 파일을 또 고침', d => put(d, 'm.js', 'm2\n'), d => put(d, 'm.js', 'later\n')],
  ['고친 파일이 지워짐', d => put(d, 'm.js', 'm2\n'), d => del(d, 'm.js')],
  ['그사이 새 커밋', d => put(d, 'm.js', 'm2\n'), d => { put(d, 'm.js', 'later\n'); commit(d); }],
  ['권한이 바뀜', d => put(d, 'm.js', 'm2\n'), d => chmodSync(join(d, 'm.js'), 0o755)],
  ['새 파일 자리에 다른 파일', d => { put(d, 'm.js', 'm2\n'); put(d, 'n.js', 'n\n'); }, d => put(d, 'n.js', 'other\n')],
  ['이름 바꾼 새 자리에 다른 파일', d => git(d, 'mv', 'old.js', 'new.js'), d => put(d, 'new.js', 'other\n')],
  ['이름 바꾸기 전 파일을 그 뒤에 고침', d => git(d, 'mv', 'old.js', 'new.js'), d => put(d, 'old.js', '되살리기 전에 쓴 글\n')],
  ['새 파일의 폴더 자리가 파일이 됨', d => { put(d, 'a.txt', 'a\n'); put(d, 'zz/b.txt', 'b\n'); }, d => put(d, 'zz', 'i am a file\n')],
];
for (const [name, change, after] of CONFLICTS) {
  test(`[R4] 되살리기 거절: ${name}`, () => {
    const d = repo(BASE); change(d); const r = dropFiles(d, all(d)); after(d); const was = snap(d);
    let err; try { restoreTrash(r.id); } catch (e) { err = e; }
    assert.ok(err, '거절해야 하는데 덮어썼다');
    assert.deepEqual(snap(d), was, '아무것도 바꾸지 않는다'); assert.ok(trashIds().includes(r.id), '휴지통에 남는다');
  });
}
test('[R4] 새 파일 폴더 자리가 저장소 밖을 가리키는 링크가 되었으면 밖에 쓰지 않는다 [Assumption]', () => {
  const d = repo(), out = mkdtempSync(join(tmp, 'outside-')); put(d, 'pkg/n.js', 'n\n'); const r = dropFiles(d, all(d));
  symlinkSync(out, join(d, 'pkg'));
  try { restoreTrash(r.id); } catch {}
  assert.deepEqual(readdirSync(out), []);
});

// ---------- [R4] 파일과 폴더가 서로 바뀐 경우: 고르지 않은 것은 남는다 ----------
test('[R4] 파일이 폴더가 된 뒤 지운 파일만 버려도 고르지 않은 새 파일은 남는다', () => {
  const d = repo({ conf: 'old\n' }); del(d, 'conf'); put(d, 'conf/new.json', '고르지 않은 새 글\n');
  try { dropFiles(d, pick(d, 'conf').filter(x => x.file === 'conf')); } catch {}
  assert.equal(existsSync(join(d, 'conf/new.json')) && read(d, 'conf/new.json'), '고르지 않은 새 글\n');
});
test('[R4] 폴더가 파일이 된 뒤 지운 파일만 버려도 고르지 않은 새 파일은 남는다', () => {
  const d = repo({ 'conf/a.json': 'old\n' }); del(d, 'conf'); put(d, 'conf', '고르지 않은 새 글\n');
  try { dropFiles(d, pick(d, 'conf/a.json')); } catch {}
  assert.equal(lstatSync(join(d, 'conf')).isFile() && read(d, 'conf'), '고르지 않은 새 글\n');
});

// ---------- [R4] 버리다 실패 ----------
test('[R4] 새 파일을 옮기다 실패하면 모든 파일이 제자리에 있고 휴지통 항목이 남지 않는다', { skip: process.getuid?.() === 0 }, () => {
  const d = repo(); put(d, 'app.js', '2\n'); put(d, 'a.js', 'a\n'); put(d, 'locked/b.js', 'b\n'); const was = walk(d), ids = trashIds();
  chmodSync(join(d, 'locked'), 0o555);
  try { assert.throws(() => dropFiles(d, all(d))); } finally { chmodSync(join(d, 'locked'), 0o755); }
  assert.deepEqual(walk(d), was); assert.deepEqual(trashIds(), ids);
});
test('[R4] git 되돌리기가 실패해도 버리려던 내용은 제자리에 있거나 휴지통에서 되살릴 수 있다', () => {
  const d = repo({ 'a.dat': 'a1\n', '.gitattributes': '*.dat filter=bad\n' }); put(d, 'a.dat', '잃으면 안 되는 글\n'); put(d, 'n.js', 'n\n');
  git(d, 'config', 'filter.bad.clean', 'cat'); git(d, 'config', 'filter.bad.smudge', 'false'); git(d, 'config', 'filter.bad.required', 'true');
  const was = walk(d), ids = trashIds(); assert.throws(() => dropFiles(d, all(d)));
  git(d, 'config', 'filter.bad.smudge', 'cat');
  for (const id of trashIds().filter(i => !ids.includes(i))) try { restoreTrash(id); } catch {}
  assert.deepEqual(walk(d), was);
});

// ---------- [R4] 휴지통 ----------
test('[R4] 휴지통 목록에 보이고 30일까지 있다가 지워진다. 삭제한 방 휴지통은 그대로', async () => {
  const d = repo(); put(d, 'n.js', 'n\n'); const { id } = dropFiles(d, all(d));
  const item = listTrash().find(x => x.id === id); assert.deepEqual([item.title, item.files, item.cwd, item.daysLeft], ['n.js', 1, d, 30]);
  purgeTrash(ROOT, item.deletedAt + 29 * 864e5); assert.ok(trashIds().includes(id));
  purgeTrash(ROOT, item.deletedAt + 31 * 864e5); assert.ok(!trashIds().includes(id));
  R.createRoom(join(ROOT, 'old-room'), { title: '옛 방', cwd: tmp, mode: 'solo', with: 'claude' });
  const t = await trashRoom('old-room'); assert.deepEqual(restoreTrash(t.id), { ok: true, id: 'old-room' }); assert.ok(R.isRoom(join(ROOT, 'old-room'))); del(ROOT, 'old-room');
});

// ---------- [R3] 비밀 파일, 실패, 거절 ----------
const SECRETS = ['.env', '.env.local', 'config/.env', 'id_rsa', 'deploy/server.pem', 'tls.key', '.npmrc', 'credentials.json', '.ssh/config'];
test('[R3][R5] 비밀 파일은 골라도 커밋하지 않고 알리며, 스테이지는 그대로고 내용은 보이지 않는다', async () => {
  const d = repo(); for (const f of SECRETS) put(d, f, `TOPSECRET ${f}\n`); put(d, '.env.example', 'KEY=\n'); put(d, 'app.js', '2\n'); git(d, 'add', '-f', '.env');
  for (const f of SECRETS) assert.doesNotMatch(JSON.stringify(showFile(d, f)), /TOPSECRET/, f);
  assert.ok(showFile(d, '.env').note);
  const staged = git(d, 'ls-files', '-s', '--', '.env'), r = await keepFiles(d, '전부', all(d));
  assert.deepEqual(r.secret.sort(), [...SECRETS].sort()); assert.deepEqual(changed(d), { 'app.js': 'M', '.env.example': 'A' });
  assert.equal(git(d, 'ls-files', '-s', '--', '.env'), staged); assert.deepEqual(all(d).map(x => x.file).sort(), [...SECRETS].sort());
  const head = git(d, 'rev-parse', 'HEAD'), only = await keepFiles(d, '비밀만', all(d)); assert.deepEqual([only.n, git(d, 'rev-parse', 'HEAD')], [0, head]);
});
const PAD = Array.from({ length: 20 }, (_, i) => `K${i}=TOPSECRET${i}`).join('\n') + '\n';
test('[R5] 비밀 파일의 이름을 바꾼 것을 봐도 비밀 내용은 나오지 않는다', () => {
  const d = repo({ '.env': PAD }); git(d, 'mv', '.env', 'notes.txt'); put(d, 'notes.txt', PAD + 'x=1\n');
  assert.doesNotMatch(JSON.stringify(showFile(d, 'notes.txt')), /TOPSECRET/);
});
test('[R5] 비밀 파일을 가리키는 링크를 봐도 내용은 나오지 않는다', () => {
  const d = repo({ 'x.txt': 'x\n' }), out = mkdtempSync(join(tmp, 'outside-')); put(out, 'key', 'TOPSECRET\n'); put(d, '.env', 'TOPSECRET\n');
  symlinkSync('.env', join(d, 'see')); symlinkSync(join(out, 'key'), join(d, 'far')); del(d, 'x.txt'); symlinkSync('.env', join(d, 'x.txt'));
  for (const f of ['see', 'far', 'x.txt']) assert.doesNotMatch(JSON.stringify(showFile(d, f)), /TOPSECRET/, f);
});
test('[R3] 훅이 거부하면 스테이지와 파일이 커밋 전과 같고 임시 파일이 남지 않는다', async () => {
  const d = repo(BASE); put(d, 'm.js', 'm2\n'); git(d, 'add', 'm.js'); put(d, 'm.js', 'm3\n'); put(d, 'n.js', 'n\n'); git(d, 'mv', 'old.js', 'new.js'); put(d, 'g.js', 'g2\n'); git(d, 'add', 'g.js'); del(d, 'deep');
  put(d, 'loose.js', 'l\n'); put(d, '.git/hooks/pre-commit', '#!/bin/sh\necho 거부 >&2\nexit 1\n'); chmodSync(join(d, '.git/hooks/pre-commit'), 0o755);
  const was = snap(d), list = all(d).filter(x => ['m.js', 'n.js', 'loose.js'].includes(x.file));
  await assert.rejects(keepFiles(d, '거부될 것', list), /거부/); assert.deepEqual(snap(d), was);
  assert.deepEqual(readdirSync(join(d, '.git')).filter(f => f.includes('lycao')), []);
});
const HALTS = {
  '머지 도중': d => { git(d, 'switch', '-qc', 'b'); put(d, 'app.js', 'b\n'); commit(d); git(d, 'switch', '-q', 'main'); put(d, 'app.js', 'm\n'); commit(d); assert.notEqual(tryGit(d, 'merge', 'b').status, 0); },
  '충돌 없이 멈춘 머지': d => { git(d, 'switch', '-qc', 'b'); put(d, 'b.js', 'b\n'); commit(d); git(d, 'switch', '-q', 'main'); git(d, 'merge', '-q', '--no-ff', '--no-commit', 'b'); },
  '리베이스 도중': d => { git(d, 'switch', '-qc', 'b'); put(d, 'app.js', 'b\n'); commit(d); git(d, 'switch', '-q', 'main'); put(d, 'app.js', 'm\n'); commit(d); git(d, 'switch', '-q', 'b'); assert.notEqual(tryGit(d, 'rebase', 'main').status, 0); },
  'detached HEAD': d => git(d, 'switch', '-q', '--detach'),
};
for (const [name, halt] of Object.entries(HALTS)) {
  test(`[R3] 거절: ${name}`, async () => {
    const d = repo(); halt(d); put(d, 'n.js', 'n\n'); const was = snap(d);
    await assert.rejects(keepFiles(d, '넣기', all(d).filter(x => x.file === 'n.js'))); assert.deepEqual(snap(d), was);
  });
}

// ---------- [R5] 하나 보기 ----------
test('[R5] 글은 diff, 그림은 그림, 바이너리와 큰 파일은 안내, 목록에 없는 것은 거절', () => {
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), d = repo({ 'app.js': '1\n', 'same.js': 's\n', 'gone.js': '지울 줄\n', 'mv.js': LONG, '.gitignore': 'ig.txt\n' });
  put(d, 'app.js', '2\n'); put(d, 'new [1].js', '새 줄\n'); del(d, 'gone.js'); git(d, 'mv', 'mv.js', 'mv2.js'); put(d, 'p.png', png); put(d, 'b.bin', Buffer.from([1, 0, 2])); put(d, 'big.txt', 'a'.repeat((4 << 20) + 1)); put(d, 'ig.txt', 'i'); put(d, '../outside.txt', 'OUT');
  for (const [f, re] of [['app.js', /^-1\n\+2$/m], ['new [1].js', /^\+새 줄$/m], ['gone.js', /^-지울 줄$/m]]) assert.match(showFile(d, f).diff, re, f);
  assert.equal(typeof showFile(d, 'mv2.js').diff, 'string');
  assert.equal(showFile(d, 'p.png').image, `data:image/png;base64,${png.toString('base64')}`);
  for (const f of ['b.bin', 'big.txt']) assert.deepEqual(Object.keys(showFile(d, f)), ['note'], f);
  for (const f of ['same.js', 'ig.txt', '../outside.txt', join(tmp, 'outside.txt'), '.git/config', 'none', '', './app.js']) assert.throws(() => showFile(d, f), koRe('tidy.gone'), f);
});

// ---------- [R6] 코치 ----------
test('[R6] 답 끝의 keep·drop은 적은 순서대로 떼어지고, 코치가 아니면 건드리지 않는다', () => {
  const raw = '정리할게요.\n\n[[keep: 로그인 고침 | src | app/[id]/p.tsx]]\n[[drop: tmp/ | *.bak]]';
  const got = takeMarks(raw, { coach: true });
  assert.equal(got.text, '정리할게요.');
  assert.deepEqual(got.relays, [{ op: 'keep', to: '로그인 고침', text: 'src\napp/[id]/p.tsx' }, { op: 'drop', to: '', text: 'tmp/\n*.bak' }]);
  assert.deepEqual(takeMarks(raw), { text: raw });
  assert.equal(takeMarks('형식은 [[drop: a]] 입니다.\n끝', { coach: true }).relays, undefined);
  for (const bad of ['[[keep: 제목만]]', '[[drop: ]]']) assert.equal(takeMarks(`답\n${bad}`, { coach: true }).relays, undefined, bad);
});
let k = 0;
function coachOf(d) {
  const dir = join(ROOT, C.openCoach(`proj-${++k}`, d));
  const say = text => R.appendHistory(dir, R.loadHistory(dir), { kind: 'user', text }); say('파일 정리해 줘');
  const run = async answer => {
    for (const x of takeMarks(answer, { coach: true }).relays ?? []) postRelay(dir.split('/').pop(), x);
    const had = R.loadHistory(dir).length; await runRelays({ talks: async () => [], back: async () => assert.fail('AI를 부르지 않는다'), say: async () => assert.fail('AI를 부르지 않는다') });
    assert.equal(hasRelays(), false); return R.loadHistory(dir).slice(had);
  };
  return { dir, say, run };
}
test('[R6] 순서대로 커밋하고 버리고, 뺀 비밀 파일과 없는 이름을 코치 방 시스템 줄로 적는다', async () => {
  const d = repo(); put(d, 'src/a.js', 'a\n'); put(d, '.env', 'K\n'); put(d, 'tmp/x.log', 'x\n');
  const { run } = coachOf(d), got = await run('할게요\n[[keep: 기능 추가 | src | .env | 없는것.js]]\n[[drop: tmp]]');
  assert.deepEqual(got.map(e => [e.kind, e.event]), [['system', 'tidied'], ['system', 'tidied']]);
  for (const re of [/기능 추가/, koRe('tidy.secret', { files: '.env' }), /없는것\.js/, /main/]) assert.match(got[0].text, re);
  assert.match(got[1].text, koRe('tidy.dropped', { n: 1, files: 'tmp/x.log' }));
  assert.deepEqual(changed(d), { 'src/a.js': 'A' }); assert.equal(existsSync(join(d, 'tmp')), false); assert.equal(read(d, '.env'), 'K\n');
});
test('[R6] drop을 먼저 적으면 버린 파일은 뒤의 keep에 없다', async () => {
  const d = repo(); put(d, 'x.js', 'x\n'); const head = git(d, 'rev-parse', 'HEAD'), got = await coachOf(d).run('[[drop: x.js]]\n[[keep: 넣기 | x.js]]');
  assert.match(got[0].text, koRe('tidy.dropped')); assert.match(got[1].text, koRe('tidy.gone', { files: 'x.js' })); assert.deepEqual([got[1].ok, git(d, 'rev-parse', 'HEAD')], [false, head]);
});
test('[R6] 커밋 실패는 까닭을 적고 아무것도 바꾸지 않는다', async () => {
  const d = repo(); git(d, 'switch', '-q', '--detach'); put(d, 'x.js', 'x\n'); const was = snap(d), [e] = await coachOf(d).run('[[keep: 넣기 | x.js]]');
  assert.deepEqual([e.ok, snap(d)], [false, was]); assert.match(e.text, koRe('tidy.keepFailed'));
});
test('[R6] lycao 알림에 답한 것이면 하지 않고 까닭을 적는다', async () => {
  const d = repo(); put(d, 'x.js', 'x\n'); const was = snap(d);
  for (const head of ['[lycao]', '[duggle]']) { const c = coachOf(d); c.say(`${head} 맡긴 일이 끝났습니다`); const [e] = await c.run('[[drop: x.js]]'); assert.deepEqual([e.ok, snap(d)], [false, was]); assert.match(e.text, koRe('tidy.notAsked')); }
});
test('[R6] 원래 폴더에서 일하거나 답을 기다리는 채팅이 있으면 하지 않는다. 다른 폴더의 채팅은 상관없다', async () => {
  const d = repo(); put(d, 'x.js', 'x\n'); const was = snap(d), { run } = coachOf(d), room = join(ROOT, 'busy-room');
  R.createRoom(room, { title: '결제 작업', cwd: d, mode: 'solo', with: 'claude' }); assert.ok(R.acquireLock(room) !== false);
  for (const extra of [{}, { asking: [{ id: 'q1', kind: 'q' }] }]) {
    R.saveState(room, { ...R.loadState(room), status: 'running', ...extra }); R.touchRoom(room);
    const [e] = await run('[[drop: x.js]]'); assert.deepEqual([e.ok, snap(d)], [false, was]); assert.match(e.text, /결제 작업/);
  }
  R.saveState(room, { ...R.loadState(room), cwd: repo() }); R.touchRoom(room);
  const [e] = await run('[[drop: x.js]]'); assert.equal(e.ok, true); assert.equal(existsSync(join(d, 'x.js')), false); del(ROOT, 'busy-room');
});
test('[R6] 코치가 아닌 채팅이 맡긴 keep·drop은 아무 일도 하지 않는다', async () => {
  const d = repo(); put(d, 'x.js', 'x\n'); const was = snap(d), room = join(ROOT, 'plain-room');
  R.createRoom(room, { title: '보통', cwd: d, mode: 'solo', with: 'claude' }); R.appendHistory(room, [], { kind: 'user', text: '지워' });
  postRelay('plain-room', { op: 'drop', to: '', text: 'x.js' }); postRelay('plain-room', { op: 'keep', to: '넣기', text: 'x.js' });
  await runRelays({ talks: async () => [], back: async () => {}, say: async () => {} });
  assert.deepEqual([snap(d), R.loadHistory(room).length, hasRelays()], [was, 1, false]); del(ROOT, 'plain-room');
});
test('[R6] 코치가 꺼내 보는 files: 파일마다 적고, 많으면 폴더로 묶었다가 폴더를 대면 그 안을 보인다', async () => {
  const d = repo(), { dir } = coachOf(d), look = id => C.coachLook(dir, [{ what: 'files', id }]);
  assert.match(await look(''), koRe('tidy.none'));
  put(d, 'app.js', '2\n'); put(d, 'n.js', 'n\n'); const a = await look(''); assert.match(a, /~ app\.js \|/); assert.match(a, /\+ n\.js \|/);
  for (let i = 0; i < 201; i++) put(d, `gen/f${i}.txt`, 'g');
  const all_ = await look(''); assert.match(all_, /^gen\/ \| /m); assert.doesNotMatch(all_, /f7\.txt/); assert.match(await look('gen'), /gen\/f7\.txt/);
});

// ---------- [R7] 서버 ----------
test('[R7] /api/projects/files: 목록·하나 보기·keep·drop, 사라진 파일이 섞이거나 제목이 없으면 전체 거절', { timeout: 40000 }, async t => {
  const d = repo(), name = d.split('/').pop(), room = join(ROOT, 'srv-room'), gitAt = execFileSync('/usr/bin/which', ['git'], { encoding: 'utf8' }).trim();
  symlinkSync(gitAt, join(BIN, 'git'));
  R.createRoom(room, { title: '서버 시험', cwd: d, mode: 'solo', with: 'claude' }); R.touchRoom(room);
  put(d, 'app.js', '2\n'); put(d, 'n.js', 'n\n'); put(d, '.env', 'TOPSECRET\n'); put(d, 'z.js', 'z\n');
  const port = await new Promise(r => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)); }); });
  assert.ok(![4747, 4790].includes(port));
  const server = spawn(process.execPath, [fileURLToPath(new URL('../ui/server.mjs', import.meta.url)), '--port', String(port)], { env: { ...process.env, PATH: `${BIN}:/usr/bin:/bin` }, stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(async () => { if (server.exitCode === null) { const gone = new Promise(r => server.once('exit', r)); server.kill(); await gone; } });
  await new Promise((r, no) => { server.stdout.once('data', r); server.once('exit', () => no(new Error('서버가 꺼짐'))); });
  const ask = (method, query = '', body) => new Promise((r, no) => {
    const q = http.request({ host: '127.0.0.1', port, method, path: `/api/projects/files${query}`, agent: false, headers: { host: `localhost:${port}`, 'content-type': 'application/json', connection: 'close' } }, res => { let b = ''; res.on('data', x => b += x); res.on('end', () => r({ status: res.statusCode, ...JSON.parse(b) })); });
    q.on('error', no); q.end(body && JSON.stringify(body));
  });
  const get = f => ask('GET', `?name=${name}${f ? `&file=${encodeURIComponent(f)}` : ''}`), post = body => ask('POST', '', { name, ...body });
  const list = await get(); assert.deepEqual([list.status, list.branch, list.files.map(x => x.file).sort()], [200, 'main', ['.env', 'app.js', 'n.js', 'z.js']]);
  assert.match((await get('app.js')).diff, /\+2/);
  const env = await get('.env'); assert.ok(env.note); assert.doesNotMatch(JSON.stringify(env), /TOPSECRET/);
  for (const f of ['../root/srv-room/state.json', '/etc/hosts']) assert.equal((await get(f)).status, 400, f);
  const was = snap(d);
  for (const body of [{ do: 'drop', files: ['n.js', 'vanished.js'] }, { do: 'keep', files: ['n.js', 'vanished.js'], title: '넣기' }, { do: 'keep', files: ['n.js'] }, { do: 'keep', files: ['n.js'], title: '  \n둘째 줄' }, { do: 'wipe', files: ['n.js'] }, { do: 'drop', files: 'n.js' }, { name: 'no-such', do: 'drop', files: ['n.js'] }]) {
    const r = await post(body); assert.deepEqual([r.status, typeof r.error], [400, 'string'], JSON.stringify(body));
  }
  assert.deepEqual(snap(d), was);
  const kept = await post({ do: 'keep', files: ['app.js', '.env'], title: '서버에서 넣기' }); assert.deepEqual([kept.status, kept.n, kept.secret], [200, 1, ['.env']]); assert.match(kept.note, /\.env/);
  assert.deepEqual(changed(d), { 'app.js': 'M' });
  const dropped = await post({ do: 'drop', files: ['n.js'] }); assert.deepEqual([dropped.status, dropped.n], [200, 1]); assert.equal(existsSync(join(d, 'n.js')), false); assert.equal(read(d, 'z.js'), 'z\n');
  assert.equal(existsSync(join(ROOT, '.trash', dropped.id, 'files', 'n.js')), true);
});

// ---------- 추가 1: git에서 뺀 자리에 파일이 남았거나 다시 생긴 경우 ----------
const AGAIN = {
  'rm --cached (내용 그대로)': d => git(d, 'rm', '-q', '--cached', 'g.js'),
  'rm --cached 뒤 고침': d => { git(d, 'rm', '-q', '--cached', 'g.js'); put(d, 'g.js', 'g2\n'); },
  'rm --cached 뒤 .gitignore에 넣음': d => { git(d, 'rm', '-q', '--cached', 'g.js'); put(d, '.gitignore', 'g.js\n'); },
  'git mv 뒤 옛 이름으로 다시 씀': d => { git(d, 'mv', 'old.js', 'new.js'); put(d, 'old.js', '옛 이름에 새로 쓴 글\n'); },
  'git mv 뒤 둘 다 고침': d => { git(d, 'mv', 'old.js', 'new.js'); put(d, 'new.js', LONG + 'more\n'); put(d, 'old.js', '옛 이름에 새로 쓴 글\n'); },
};
for (const [name, change] of Object.entries(AGAIN)) {
  const setup = () => { const d = repo(BASE); change(d); put(d, 'loose.js', 'l\n'); return d; };
  const targets = all(setup()).map(x => x.file).filter(f => f !== 'loose.js'); // 케이스 이름을 만들 목록
  const picksOf = [['전부', targets], ...(targets.length > 1 ? targets.map(f => [f, [f]]) : [])];
  test(`[추가1] 목록에 같은 파일이 두 번 없다: ${name}`, () => { const files = all(setup()).map(x => x.file); assert.deepEqual(files, [...new Set(files)]); });
  for (const [label, names] of picksOf) {
    test(`[추가1] 버리고 되살리기: ${name} / ${label}`, () => {
      const d = setup(), was = walk(d), picks = all(d).filter(x => names.includes(x.file));
      const r = dropFiles(d, picks), now = walk(d);
      for (const f of names) assert.equal(git(d, 'status', '--porcelain', '--no-renames', '--', f), git(d, 'ls-tree', 'HEAD', '--', f) || f === '.gitignore' ? '' : now[f] === undefined ? '' : `?? ${f}`, `${f}는 마지막 커밋 상태`);
      for (const f of names) if (git(d, 'ls-tree', 'HEAD', '--', f)) assert.equal(now[f], git(d, 'show', `HEAD:${f}`) + '\n', f); else assert.equal(now[f], undefined, f);
      for (const f of Object.keys(was)) if (!names.includes(f)) assert.equal(now[f], was[f], `고르지 않은 ${f}`);
      restoreTrash(r.id); assert.deepEqual(walk(d), was);
    });
    test(`[추가1] 커밋: ${name} / ${label}`, async () => {
      const d = setup(), was = walk(d);
      await keepFiles(d, '넣기', all(d).filter(x => names.includes(x.file)));
      assert.deepEqual(walk(d), was, '폴더 내용은 그대로');
      assert.deepEqual(Object.keys(changed(d)).filter(f => !names.includes(f) && git(d, 'log', '-1', '--format=%s') === '넣기'), [], '고르지 않은 것은 커밋에 없다');
    });
  }
}

// ---------- 추가 2: 비밀 파일의 이름을 바꾼 것 ----------
for (const [name, extra] of [['그대로', ''], ['고침', 'x=1\n']]) {
  test(`[추가2] .env → notes.txt(${name})는 골라도 커밋하지 않고 알린다`, async () => {
    const d = repo({ '.env': PAD, 'app.js': '1\n' }); git(d, 'mv', '.env', 'notes.txt'); if (extra) put(d, 'notes.txt', PAD + extra); put(d, 'app.js', '2\n');
    const was = walk(d), head = git(d, 'rev-parse', 'HEAD'), only = await keepFiles(d, '비밀만', pick(d, 'notes.txt'));
    assert.deepEqual([only.n, only.secret, git(d, 'rev-parse', 'HEAD')], [0, ['notes.txt'], head]);
    const r = await keepFiles(d, '넣기', all(d));
    assert.deepEqual([r.n, r.secret, changed(d), walk(d)], [1, ['notes.txt'], { 'app.js': 'M' }, was]);
  });
}

// ---------- 추가 3: 적은 때의 말로 판단한다 ----------
const later_ = () => new Promise(r => setTimeout(r, 15));
for (const [name, first, after, runs] of [['알림에 답하며 적음 → 뒤에 사용자 말', '[lycao] 맡긴 일이 끝났습니다', '이제 뭐 해?', false], ['사용자 말에 답하며 적음 → 뒤에 알림', '지워 줘', '[lycao] 맡긴 일이 끝났습니다', true]]) {
  test(`[추가3] ${name}`, async () => {
    const d = repo(); put(d, 'x.js', 'x\n'); const c = coachOf(d); await later_(); c.say(first); await later_();
    postRelay(c.dir.split('/').pop(), { op: 'drop', to: '', text: 'x.js' }); await later_(); c.say(after);
    await runRelays({ talks: async () => [], back: async () => assert.fail('AI를 부르지 않는다'), say: async () => assert.fail('AI를 부르지 않는다') });
    const e = R.loadHistory(c.dir).at(-1);
    assert.deepEqual([e.event, e.ok, existsSync(join(d, 'x.js'))], ['tidied', runs, !runs]);
  });
}

// ---------- 추가 4: 임시 파일이 남지 않는다 ----------
const temps = (d, at = '') => readdirSync(join(d, at), { withFileTypes: true }).flatMap(e => { const f = at ? `${at}/${e.name}` : e.name; return [...(e.name.includes('.lycao-') ? [f] : []), ...(e.isDirectory() ? temps(d, f) : [])]; });
const dirty = () => { const d = repo(BASE); put(d, 'm.js', 'm2\n'); git(d, 'add', 'm.js'); git(d, 'mv', 'old.js', 'new.js'); put(d, 'deep/only/o.js', 'o2\n'); put(d, 'n/x.js', 'x\n'); del(d, 'g.js'); return d; };
test('[추가4] 버리기와 되살리기가 끝난 뒤', () => {
  const d = dirty(), { id } = dropFiles(d, all(d)); assert.deepEqual(temps(d), []);
  restoreTrash(id); assert.deepEqual(temps(d), []);
});
test('[추가4] 되살리기가 거절된 뒤', () => {
  const d = dirty(), { id } = dropFiles(d, all(d)); put(d, 'm.js', 'later\n');
  assert.throws(() => restoreTrash(id)); assert.deepEqual(temps(d), []);
});
test('[추가4] 되살리다 쓰기에 실패한 뒤', { skip: process.getuid?.() === 0 }, () => {
  const d = dirty(), { id } = dropFiles(d, all(d)), was = snap(d); chmodSync(join(d, 'deep/only'), 0o555);
  try { assert.throws(() => restoreTrash(id)); } finally { chmodSync(join(d, 'deep/only'), 0o755); }
  assert.deepEqual([temps(d), snap(d), trashIds().includes(id)], [[], was, true]);
});
test('[추가4] 버리다 실패한 뒤', () => {
  const d = repo({ 'a.dat': 'a1\n', '.gitattributes': '*.dat filter=bad\n' }); put(d, 'a.dat', 'a2\n'); put(d, 'n.js', 'n\n');
  git(d, 'config', 'filter.bad.clean', 'cat'); git(d, 'config', 'filter.bad.smudge', 'false'); git(d, 'config', 'filter.bad.required', 'true');
  assert.throws(() => dropFiles(d, all(d))); assert.deepEqual(temps(d), []);
});

// ---------- 휴지통에서 눌러 보기 ----------
test('휴지통: 버린 파일의 목록을 쪽으로 나눠 주고 내용을 보여 준다. 지운 파일은 지우기 전 내용이고, 휴지통 밖의 파일은 열지 않는다', () => {
  const d = repo({ 'app.js': '1\n', 'old/gone.txt': '지우기 전\n' });
  put(d, 'app.js', '2\n'); del(d, 'old/gone.txt'); put(d, '.env', 'KEY=fake\n'); for (let i = 0; i < 120; i++) put(d, `many/f${i}.txt`, `${i}`);
  const { id } = dropFiles(d, homeFiles(d)), dir = join(ROOT, '.trash', id), all = viewTrash(id);
  assert.deepEqual([all.n, all.page, all.pages, all.files.length], [123, 1, 2, 100]);
  assert.equal(new Set([...all.files, ...viewTrash(id, { page: 2 }).files].map(f => f.file)).size, 123);
  assert.equal(viewTrash(id, { page: 99 }).page, 2);
  assert.deepEqual(viewTrash(id, { q: 'GONE' }).files, [{ file: 'old/gone.txt', status: 'D' }]);
  const text = f => readTrash(id, f).text;
  assert.deepEqual([text('app.js'), text('old/gone.txt'), text('.env'), text('many/f7.txt')], ['2\n', '지우기 전\n', 'KEY=fake\n', '7']);
  assert.equal(text(join(dir, 'files', 'old/gone.txt')), '지우기 전\n');
  symlinkSync(join(d, 'app.js'), join(dir, 'files', 'link.js'));
  for (const f of ['../files.json', join(d, 'app.js'), 'link.js', '', 'none.txt']) assert.ok(readTrash(id, f).no, f);
  for (const bad of ['..', '../root', 'none']) { assert.throws(() => viewTrash(bad)); assert.throws(() => readTrash(bad, 'app.js')); }
});
