// 웹 서버 API의 라우트 계층: 입력 검증, 상태 코드, 경로 탈출, 응답과 남는 파일.   node --test
// (방 라우트는 test/server-rooms.test.mjs, 다른 웹페이지 차단은 test/server-guard.test.mjs)
// 근거: README "웹 UI"(휴지통, 그림 붙여넣기, 태그, 작업 폴더, 지난 대화 저장, 자율 감독), ARCHITECTURE 모듈 설명·공통 설계 규칙
// AI·터미널·Orca를 부르는 성공 경로는 보지 않는다 (입력 검증에서 거절되는 것만). 실제 CLI가 불리지 않게 PATH도 좁힌다
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, statSync, rmSync, existsSync, symlinkSync } from 'node:fs';
import { join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ko, koRe } from './_ko.mjs';

const UI = fileURLToPath(new URL('../ui/server.mjs', import.meta.url));
const freePort = async () => { for (;;) { const p = await new Promise(r => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)); }); }); if (p !== 4747 && p !== 4790) return p; } };
const noSqlite = await import('node:sqlite').then(() => false, () => '이 Node에는 SQLite가 없다');
const TEN_MB = 10 * 1024 * 1024; // README: 10MB까지
const SAVED = 1001; // 미리 저장해 둘 지난 대화 수 (목록 상한을 넘겨 보려고)
let home, root, outside, port, server;

before(async () => {
  home = mkdtempSync(join(tmpdir(), 'lycao-srvapi-')); root = join(home, 'root'); outside = mkdtempSync(join(tmpdir(), 'lycao-srvapi-out-')); port = await freePort();
  mkdirSync(root); mkdirSync(join(home, 'bin'));
  // 작업 폴더로 고를 것들: 하위 폴더가 있는 프로젝트, git 저장소, 홈 밖을 가리키는 링크
  for (const d of ['2nd', 'sub1', '가나', 'node_modules', '.hidden']) mkdirSync(join(home, 'proj-a', d), { recursive: true });
  mkdirSync(join(home, 'git-app')); mkdirSync(join(outside, 'private-notes'));
  execFileSync('git', ['init', '-q'], { cwd: join(home, 'git-app'), stdio: 'pipe', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } });
  writeFileSync(join(home, 'git-app', 'a.txt'), 'a'); writeFileSync(join(home, 'git-app', 'b.txt'), 'b');
  symlinkSync(outside, join(home, 'link-out'));
  writeFileSync(join(home, 'secret.png'), '홈에 있는 다른 파일');
  // 지난 대화를 미리 저장해 둔다 (서버는 Claude 기록을 못 보게 띄우므로, 저장 모듈을 이 프로세스에서 직접 돌린다). 저장은 끈 채로 넘긴다
  if (!noSqlite) {
    const claude = join(home, 'claude-fixture'), dir = join(claude, 'projects', '-p-app'); mkdirSync(dir, { recursive: true });
    for (let i = 0; i < SAVED; i++) writeFileSync(join(dir, `s${i}.jsonl`), JSON.stringify({ type: 'user', uuid: `u${i}`, timestamp: new Date(1.7e12 + i * 1000).toISOString(), cwd: '/p/app', entrypoint: 'cli', message: { role: 'user', content: `${i}번째 대화의 첫마디` } }) + '\n');
    Object.assign(process.env, { LYCAO_ROOT: root, DUGOUT_ROOT: root, DUGOUT_CLAUDE_DIR: claude, DUGOUT_CODEX_DIR: join(home, 'codex-fixture'), DUGOUT_AGY_DIR: join(home, 'agy-fixture') });
    const A = await import('../lib/archive.mjs');
    await A.setArchive({ on: true }); assert.equal(await A.syncArchive(), SAVED); await A.setArchive({ on: false }); await A.closeArchive();
  }
  // 실제 AI CLI·Orca·tmux·Claude/Codex 기록·lsof에 닿지 않게 한다. LYCAO_ROOT가 먼저라 둘 다 넣는다
  const env = { PATH: `${join(home, 'bin')}:/usr/bin:/bin`, HOME: home, LYCAO_ROOT: root, DUGOUT_ROOT: root, DUGOUT_ORCA: '/nonexistent', DUGOUT_TMUX: '/nonexistent', DUGOUT_CLAUDE_DIR: '/nonexistent', DUGOUT_CODEX_DIR: '/nonexistent', DUGOUT_LSOF: '/nonexistent' };
  server = spawn(process.execPath, [UI, '--port', String(port)], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((r, no) => { server.stdout.once('data', r); server.once('exit', () => no(new Error('서버가 꺼짐'))); });
});
after(async () => {
  if (server && server.exitCode === null && server.signalCode === null) { const gone = new Promise(r => server.once('exit', r)); server.kill(); await gone; }
  if (server) assert.throws(() => process.kill(server.pid, 0)); // 이 테스트가 띄운 서버가 남지 않았다
  rmSync(home, { recursive: true, force: true }); rmSync(outside, { recursive: true, force: true });
});

// 요청마다 새 연결을 쓴다. body: 객체면 JSON, Buffer·글자면 그대로
const ask = (method, path, { headers = {}, body } = {}) => new Promise((r, no) => {
  const q = http.request({ host: '127.0.0.1', port, method, path, agent: false, headers: { host: `localhost:${port}`, connection: 'close', ...headers } }, res => {
    const chunks = []; res.on('data', d => chunks.push(d));
    res.on('end', () => { const buf = Buffer.concat(chunks); let json = null; try { json = JSON.parse(buf.toString('utf8')); } catch {} r({ status: res.statusCode, headers: res.headers, buf, json }); });
  });
  q.on('error', no); q.end(body === undefined || typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
});
const get = path => ask('GET', path), post = (path, body = {}) => ask('POST', path, { body });
const readJson = f => JSON.parse(readFileSync(join(root, f), 'utf8'));
const fileOr = (f, alt = null) => existsSync(join(root, f)) ? readFileSync(join(root, f), 'utf8') : alt;
const q = s => encodeURIComponent(s);
// 방 하나를 파일로 만든다 (AI를 부르지 않게 대기 중인 말 없이)
let seq = 0;
function mkRoom(title) {
  const id = `api-room-${++seq}`, dir = join(root, id);
  mkdirSync(dir, { recursive: true }); mkdirSync(join(root, '.index'), { recursive: true });
  writeFileSync(join(dir, 'state.json'), JSON.stringify({ version: 2, mode: 'debate', title, cwd: dir, status: 'idle', members: [{ id: 'claude', cli: 'claude', label: 'Claude' }, { id: 'codex', cli: 'codex', label: 'Codex' }] }));
  writeFileSync(join(dir, 'history.jsonl'), JSON.stringify({ ts: 1, kind: 'user', text: `${title} 첫 메시지` }) + '\n');
  writeFileSync(join(root, '.index', id), '');
  return id;
}
const trashedIds = () => existsSync(join(root, '.trash')) ? readdirSync(join(root, '.trash')).sort() : [];

// ---------- 휴지통 ----------
// [Seq] README: 삭제한 방은 휴지통으로 옮겨지고, 휴지통에서 확인하고 복구할 수 있다
test('방을 지우면 휴지통 목록에 나오고, 복구하면 다시 방으로 돌아온다', { timeout: 15000 }, async () => {
  const id = mkRoom('세션 저장소 고르기');
  assert.equal((await post(`/api/rooms/${id}/delete`)).status, 200);
  assert.equal(existsSync(join(root, id)), false); assert.ok(trashedIds().includes(id));
  const item = (await get('/api/trash')).json.items.find(x => x.id === id);
  assert.equal(item.title, '세션 저장소 고르기'); assert.equal(item.daysLeft, 30);
  assert.equal((await post(`/api/rooms/${id}/seen`, { at: 1 })).status, 404); // 지운 방은 방으로 열리지 않는다
  const back = await post(`/api/trash/${id}/restore`);
  assert.equal(back.status, 200); assert.deepEqual(back.json, { ok: true, id });
  assert.equal(readFileSync(join(root, id, 'history.jsonl'), 'utf8'), JSON.stringify({ ts: 1, kind: 'user', text: '세션 저장소 고르기 첫 메시지' }) + '\n');
  assert.equal((await post(`/api/rooms/${id}/seen`, { at: 1 })).status, 200);
  assert.ok(!(await get('/api/trash')).json.items.some(x => x.id === id));
});
// [L1·EP] 영구 삭제는 고른 것만
test('휴지통에서 하나를 영구 삭제하면 그것만 사라진다', { timeout: 15000 }, async () => {
  const a = mkRoom('지울 토론'), b = mkRoom('남길 토론');
  await post(`/api/rooms/${a}/delete`); await post(`/api/rooms/${b}/delete`);
  const res = await ask('DELETE', `/api/trash/${a}`);
  assert.equal(res.status, 200); assert.deepEqual(res.json, { ok: true, id: a });
  assert.ok(!trashedIds().includes(a)); assert.ok(trashedIds().includes(b));
  assert.equal(existsSync(join(root, a)), false);
});
// [L1·EP] 비우기: 휴지통에 든 것만 지우고 쓰는 방은 그대로다
test('휴지통 비우기는 휴지통에 든 것을 모두 지우고 쓰는 방은 건드리지 않는다', { timeout: 15000 }, async () => {
  const gone = [mkRoom('지난 토론 1'), mkRoom('지난 토론 2')], live = mkRoom('쓰는 방');
  for (const id of gone) await post(`/api/rooms/${id}/delete`);
  const n = trashedIds().length;
  const res = await ask('DELETE', '/api/trash');
  assert.equal(res.status, 200); assert.deepEqual(res.json, { ok: true, removed: n });
  assert.deepEqual(trashedIds(), []); assert.deepEqual((await get('/api/trash')).json.items, []);
  assert.equal(existsSync(join(root, live, 'state.json')), true);
});
// [L2·EP·invalid][L3·Neg] 없는 항목, 경로를 벗어나는 이름. 거절한 뒤 휴지통과 쓰는 방이 그대로인지 본다
test('휴지통의 없는 항목이나 경로를 벗어나는 이름은 거절하고 아무것도 건드리지 않는다', { timeout: 15000 }, async t => {
  const live = mkRoom('쓰는 방'), kept = mkRoom('휴지통에 둘 방');
  await post(`/api/rooms/${kept}/delete`);
  const rows = [
    ['POST', '/api/trash/no-such-room/restore', 400, koRe('err.notInTrash')], ['DELETE', '/api/trash/no-such-room', 400, koRe('err.notInTrash')],
    ['POST', `/api/trash/..%2F${live}/restore`, 400, koRe('err.badTrashId')], ['DELETE', `/api/trash/..%2F${live}`, 400, koRe('err.badTrashId')],
    ['DELETE', `/api/trash/${kept}%2F..`, 400, koRe('err.badTrashId')], ['DELETE', '/api/trash/%2E%2E', 404, null], ['POST', '/api/trash/%2E/restore', 404, null],
    ['DELETE', `/api/trash/${live}`, 400, koRe('err.notInTrash')], // 휴지통에 없는, 쓰는 방의 이름
  ];
  for (const [method, path, status, why] of rows) await t.test(`${method} ${path}`, async () => {
    const res = await ask(method, path);
    assert.equal(res.status, status); if (why) assert.match(res.json.error, why);
    assert.equal(existsSync(join(root, live, 'state.json')), true); assert.ok(trashedIds().includes(kept));
  });
});

// ---------- 그림 붙여넣기 ----------
const uploads = () => existsSync(join(root, 'uploads')) ? readdirSync(join(root, 'uploads')).sort() : [];
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 1, 2, 3, 254, 255]);
// [L1·EP] README: ~/.lycao/uploads/에 저장되고(나만 읽게) 경로를 돌려준다. 화면에는 그 그림을 다시 보여 준다
test('붙여넣은 그림은 uploads에 나만 읽게 저장되고, 같은 내용으로 다시 받을 수 있다', { timeout: 15000 }, async () => {
  const res = await ask('POST', '/api/upload', { headers: { 'content-type': 'image/png' }, body: PNG });
  assert.equal(res.status, 200);
  const f = res.json.path;
  assert.equal(f, join(root, 'uploads', basename(f))); assert.match(basename(f), /^\d{8}-\d{6}-[0-9a-f]{8}\.png$/);
  assert.deepEqual(readFileSync(f), PNG);
  assert.equal(statSync(f).mode & 0o777, 0o600); assert.equal(statSync(join(root, 'uploads')).mode & 0o777, 0o700);
  const back = await get(`/api/upload/${basename(f)}`);
  assert.equal(back.status, 200); assert.deepEqual(back.buf, PNG);
  assert.equal(back.headers['content-type'], 'image/png'); assert.equal(back.headers['x-content-type-options'], 'nosniff');
});
// [L1·EP] jpg, gif, webp
test('jpg·gif·webp도 받고, 다시 줄 때 그 종류로 알려 준다', { timeout: 15000 }, async t => {
  for (const [type, ext] of [['image/jpeg', 'jpg'], ['image/gif', 'gif'], ['image/webp', 'webp']]) await t.test(type, async () => {
    const res = await ask('POST', '/api/upload', { headers: { 'content-type': type }, body: Buffer.from(`그림 ${ext}`) });
    assert.equal(res.status, 200); assert.ok(res.json.path.endsWith(`.${ext}`));
    const back = await get(`/api/upload/${basename(res.json.path)}`);
    assert.equal(back.headers['content-type'], type); assert.equal(back.buf.toString('utf8'), `그림 ${ext}`);
  });
});
// [L3·Neg] 그림만. 거절한 뒤 uploads에 파일이 늘지 않는다
test('그림이 아닌 종류와 빈 본문은 400으로 거절하고 파일을 남기지 않는다', { timeout: 15000 }, async t => {
  const rows = [['image/svg+xml', '<svg onload="alert(1)"/>', koRe('err.uploadType')], ['text/html', '<script>alert(1)</script>', koRe('err.uploadType')], ['application/octet-stream', 'MZ', koRe('err.uploadType')], ['application/json', '{"a":1}', koRe('err.uploadType')], [null, 'no type', koRe('err.uploadType')], ['image/png', '', koRe('err.emptyFile')]];
  for (const [type, body, why] of rows) await t.test(`${type ?? '(종류 없음)'}${body ? '' : ' 빈 본문'}`, async () => {
    const before = uploads();
    const res = await ask('POST', '/api/upload', { headers: type ? { 'content-type': type } : {}, body: Buffer.from(body) });
    assert.equal(res.status, 400); assert.match(res.json.error, why);
    assert.deepEqual(uploads(), before);
  });
});
// [L2·BV] 10MB 경계
test('정확히 10MB인 그림은 받는다', { timeout: 20000 }, async () => {
  const res = await ask('POST', '/api/upload', { headers: { 'content-type': 'image/png' }, body: Buffer.alloc(TEN_MB, 7) });
  assert.equal(res.status, 200); assert.equal(statSync(res.json.path).size, TEN_MB);
});
test('10MB보다 1바이트 큰 그림은 413으로 거절하고 파일을 남기지 않는다', { timeout: 20000 }, async () => {
  const before = uploads();
  const res = await ask('POST', '/api/upload', { headers: { 'content-type': 'image/png' }, body: Buffer.alloc(TEN_MB + 1, 7) });
  assert.equal(res.status, 413); assert.match(res.json.error, /10MB/);
  assert.deepEqual(uploads(), before);
});
// [L3·Neg] 다시 보여 줄 때: uploads 안의, 이름 모양이 맞는 그림만. 다른 파일을 꺼내 가지 못한다
test('그림 주소로 uploads 밖의 파일이나 그림이 아닌 파일은 받을 수 없다', { timeout: 15000 }, async t => {
  await ask('POST', '/api/upload', { headers: { 'content-type': 'image/png' }, body: PNG }); // uploads 폴더가 있게
  writeFileSync(join(root, 'uploads', 'notes.txt'), '그림 아님'); writeFileSync(join(root, 'secret.png'), 'ROOT에 있는 다른 파일');
  for (const name of ['20261215-090507-0a1b2c3d.png', 'notes.txt', '..%2Fsecret.png', '..%2F..%2Fsecret.png', '%2E%2E%2Ftags.json', '..%2Farchive.json', '..%2Farchive.db', `${q(join(home, 'secret.png'))}`, '']) await t.test(`/api/upload/${name}`, async () => {
    const res = await get(`/api/upload/${name}`);
    assert.equal(res.status, 404); assert.ok(!res.buf.toString('utf8').includes('다른 파일'));
  });
});

// ---------- 지난 대화 저장 ----------
// [ST] README: 기본은 꺼짐, [저장 켜기]를 눌러야 켜진다. 켜는 것은 on: true일 때뿐이다
test('지난 대화는 on: true를 보낼 때만 켜지고, 잘못된 DB 주소로는 설정이 바뀌지 않는다', { skip: noSqlite, timeout: 20000 }, async t => {
  t.after(() => post('/api/archive', { on: false }));
  await post('/api/archive', { on: false });
  await t.test('참처럼 보이는 값으로는 안 켜진다', async () => {
    for (const on of ['true', 1, 'on', {}]) {
      const res = await post('/api/archive', { on });
      assert.equal(res.status, 200); assert.equal(res.json.on, false, JSON.stringify(on));
      assert.equal(readJson('archive.json').on, false, JSON.stringify(on));
    }
  });
  await t.test('본문이 깨져도 켜지지 않는다', async () => {
    assert.equal((await ask('POST', '/api/archive', { body: '{"on": true' })).json.on, false);
    assert.equal(readJson('archive.json').on, false);
  });
  await t.test('on: true면 켜지고 설정은 나만 읽는다', async () => {
    const res = await post('/api/archive', { on: true });
    assert.equal(res.status, 200); assert.equal(res.json.on, true); assert.equal(res.json.kind, 'sqlite');
    assert.equal(readJson('archive.json').on, true);
    assert.equal(statSync(join(root, 'archive.json')).mode & 0o777, 0o600); // [Assumption] 설정 파일 권한은 문서에 없다
  });
  await t.test('포스트그레가 아닌 주소는 400이고 설정이 그대로다', async () => {
    const before = fileOr('archive.json');
    const res = await post('/api/archive', { on: true, db: 'mysql://reports:pw@db.example/archive' });
    assert.equal(res.status, 400); assert.match(res.json.error, /postgres/);
    assert.equal(fileOr('archive.json'), before);
  });
  await t.test('끄면 꺼진다', async () => {
    assert.equal((await post('/api/archive', { on: false })).json.on, false);
    assert.equal(readJson('archive.json').on, false);
  });
});
// [L2·BV] ARCHITECTURE 공통 설계 규칙: 목록은 항목 수에 상한이 없다고 보고 만든다 → 한 번에 주는 수에 상한이 있다
test('지난 대화 목록은 달라는 만큼만 주고, 많이 달라고 해도 상한까지만 준다', { skip: noSqlite, timeout: 20000 }, async () => {
  const n = async qs => { const res = await get('/api/archive' + qs); assert.equal(res.status, 200, qs); return res.json; };
  assert.ok((await n('')).total > 1000); // 상한보다 많이 저장돼 있다
  assert.equal((await n('?limit=1')).sessions.length, 1);
  assert.equal((await n('?limit=1000')).sessions.length, 1000);
  const capped = (await n('?limit=5000')).sessions.length;
  assert.ok(capped < (await n('')).total, `상한 없이 ${capped}개를 다 줬다`);
  assert.equal((await n('?limit=1001')).sessions.length, capped);
  for (const qs of ['', '?limit=0', '?limit=abc', '?limit=']) assert.ok((await n(qs)).sessions.length <= capped, qs);
  // 프로젝트로 거른다
  assert.ok((await n('?project=app&limit=5')).sessions.every(s => s.project === 'app'));
  assert.deepEqual([(await n('?project=no-such-project')).sessions, (await n('?project=no-such-project')).total], [[], 0]);
});
test('지난 대화 목록에 음수 limit을 줘도 상한을 넘겨 주지 않는다', { skip: noSqlite, timeout: 20000 }, async () => {
  const capped = (await get('/api/archive?limit=5000')).json.sessions.length;
  for (const qs of ['?limit=-1', '?limit=-1000']) assert.ok((await get('/api/archive' + qs)).json.sessions.length <= capped, qs);
});
// [L1·EP][L2·EP·invalid] 대화 한 쪽 보기와 지우기 (README: 말 하나, 대화 하나, 프로젝트 전체. 되돌릴 수 없다)
test('저장한 대화를 보고 지울 수 있고, 없는 것을 가리키면 거절한다', { skip: noSqlite, timeout: 20000 }, async t => {
  await t.test('대화 한 쪽 보기', async () => {
    const res = await get('/api/archive/turns?id=s7');
    assert.equal(res.status, 200); assert.deepEqual(res.json.items.map(x => [x.role, x.text]), [['user', '7번째 대화의 첫마디']]);
  });
  await t.test('없는 대화 보기는 404', async () => { for (const qs of ['?id=no-such-session', '', '?id=']) assert.equal((await get('/api/archive/turns' + qs)).status, 404, qs); });
  await t.test('대화 하나 지우기', async () => {
    const res = await post('/api/archive/delete', { kind: 'session', id: 's8' });
    assert.equal(res.status, 200); assert.deepEqual(res.json, { sessions: 1, turns: 1 });
    assert.equal((await get('/api/archive/turns?id=s8')).status, 404);
    const read = () => readdirSync(root).filter(f => f.startsWith('archive.db')).map(f => readFileSync(join(root, f), 'utf8')).join(''), left = db => /(?<!\d)8번째 대화의 첫마디/.test(db);
    let db = read(); for (let i = 0; i < 100 && left(db); i++) { await new Promise(r => setTimeout(r, 100)); db = read(); } // 파일에서 지우는 일은 몇 초 뒤에 모아서 한다
    assert.ok(db.includes('18번째 대화의 첫마디')); // 다른 대화는 남아 있고
    assert.ok(!left(db)); // 지운 대화의 글자는 DB 파일에 없다
  });
  for (const [name, body, why = 'err.archNoChatGone'] of [['모르는 종류', { kind: 'everything', id: 's9' }, 'err.archNoChat'], ['종류 없음', { id: 's9' }, 'err.archNoChat'], ['ID 없음', { kind: 'session' }, 'err.archNoChat'], ['없는 대화', { kind: 'session', id: 'no-such-session' }], ['없는 말', { kind: 'turn', id: 'no-such-uuid' }, 'err.archNoTurn'], ['없는 프로젝트', { kind: 'project', id: 'no-such-project' }]])
    await t.test(`지우기 거절: ${name}`, async () => {
      const res = await post('/api/archive/delete', body);
      assert.equal(res.status, 400); assert.match(res.json.error, koRe(why));
      assert.equal((await get('/api/archive/turns?id=s9')).status, 200); // 다른 대화는 그대로
    });
});

// ---------- 태그 ----------
// [L1·EP][L2·EP·invalid] README: 태그와 보관은 tags.json에 둔다
test('태그를 달고 떼면 tags.json에 남고, 모르는 색이나 빈 대상은 거절한다', { timeout: 15000 }, async t => {
  await t.test('달기와 떼기', async () => {
    assert.deepEqual((await post('/api/tag', { id: 'room-tagged', color: 'red' })).json, { ok: true });
    assert.equal(readJson('tags.json').tags['room-tagged'], 'red');
    assert.equal((await post('/api/tag', { id: 'room-tagged', color: null })).status, 200);
    assert.equal(readJson('tags.json').tags['room-tagged'], undefined);
  });
  for (const [name, body] of [['모르는 색', { id: 'room-x', color: 'pink' }], ['대상 없음', { color: 'red' }], ['빈 대상', { id: '', color: 'red' }]]) await t.test(`거절: ${name}`, async () => {
    const before = fileOr('tags.json');
    const res = await post('/api/tag', body);
    assert.equal(res.status, 400); assert.equal(typeof res.json.error, 'string');
    assert.equal(fileOr('tags.json'), before);
  });
});
// [L2·BV] README: 태그 이름은 최대 20자, 비우면 색 이름으로 돌아온다, 회색은 늘 보관이라 바꿀 수 없다
test('태그 이름은 20자까지 남고, 비우면 지워지고, 회색과 모르는 색은 거절한다', { timeout: 15000 }, async t => {
  const names = async () => (await get('/api/dashboard')).json.tagNames;
  await t.test('20자는 그대로', async () => { const n = '급'.repeat(20); assert.equal((await post('/api/tag-name', { color: 'blue', name: n })).status, 200); assert.equal((await names()).blue, n); });
  await t.test('21자는 20자까지만', async () => { await post('/api/tag-name', { color: 'blue', name: '가'.repeat(21) }); assert.equal((await names()).blue, '가'.repeat(20)); });
  await t.test('비우면 지워진다', async () => { await post('/api/tag-name', { color: 'blue', name: '급한 일' }); assert.equal((await names()).blue, '급한 일'); await post('/api/tag-name', { color: 'blue', name: '' }); assert.equal((await names()).blue, undefined); });
  for (const color of ['gray', 'pink', '']) await t.test(`거절: ${color || '(색 없음)'}`, async () => {
    const before = fileOr('tags.json');
    assert.equal((await post('/api/tag-name', { color, name: '바꾼 이름' })).status, 400);
    assert.equal(fileOr('tags.json'), before);
  });
});

// ---------- 프로젝트 · 별칭 · 작업 폴더 ----------
// [L3·Neg] README: 서버는 홈 안의 실제로 있는 폴더만 받는다
const BAD_DIRS = [['홈 밖', '/etc', koRe('err.folderOutsideHome')], ['홈을 벗어나는 ..', '~/../..', koRe('err.folderOutsideHome')], ['홈 밖을 가리키는 ..', '~/proj-a/../../..', koRe('err.folderOutsideHome')], ['없는 폴더', '~/no-such-folder', koRe('err.folderMissing')], ['빈 값', '', koRe('err.folderOutsideHome')]];
test('홈 밖이거나 없는 폴더는 작업 폴더로 받지 않고 아무것도 저장하지 않는다', { timeout: 20000 }, async t => {
  for (const [name, dir, why] of BAD_DIRS) await t.test(name, async () => {
    const files = ['project-order.json', 'aliases.json'].map(f => fileOr(f)), rooms = readdirSync(root).sort();
    const tries = [
      ['프로젝트 추가', await post('/api/projects/add', { cwd: dir })],
      ['하위 폴더 보기', await get(`/api/folders/children?path=${q(dir)}`)],
      ['변경 수 보기', await get(`/api/folders/status?path=${q(dir)}`)],
      ['터미널 세션 띄우기', await post('/api/sessions', { cli: 'claude', cwd: dir, text: '시작' })],
      // 아래 셋은 폴더를 비우면 "폴더 없음"으로 받는 라우트라, 값이 있을 때만 본다
      ...(dir ? [['토론 역할 정하기', await post('/api/debate/plan', { text: '캐시를 어디에 둘까', seats: [{ label: 'Claude' }, { label: 'Codex' }], cwd: dir })],
        ['별칭 저장', await post('/api/aliases', { alias: '뷰티 블로그', path: dir })], ['새 방', await post('/api/rooms', { title: '폴더 시험', cwd: dir })]] : []),
    ];
    for (const [what, res] of tries) { assert.equal(res.status, 400, what); assert.match(res.json.error, why, what); }
    assert.deepEqual(['project-order.json', 'aliases.json'].map(f => fileOr(f)), files);
    assert.deepEqual(readdirSync(root).sort(), rooms); // 방도 생기지 않았다
  });
});
// [L3·Neg] ARCHITECTURE 공통 설계 규칙: 경로는 realpath로 비교한다. 홈 안의 링크가 홈 밖을 가리키면 홈 밖이다
test('홈 안에 있어도 홈 밖을 가리키는 링크는 작업 폴더로 받지 않는다', { timeout: 15000 }, async () => {
  const res = await get(`/api/folders/children?path=${q('~/link-out')}`);
  assert.equal(res.status, 400);
  assert.ok(!JSON.stringify(res.json).includes('private-notes'));
});
// [L1·EP] README: 하위 폴더를 숫자 → 영어 → 한글 순으로, node_modules 같은 빌드·패키지 폴더와 숨김 폴더는 뺀다
test('하위 폴더는 숫자·영어·한글 순으로 주고 node_modules와 숨김 폴더는 뺀다', { timeout: 15000 }, async () => {
  const res = await get(`/api/folders/children?path=${q('~/proj-a')}`);
  assert.equal(res.status, 200);
  assert.deepEqual(res.json.map(x => [x.name, x.path]), [['2nd', '~/proj-a/2nd'], ['sub1', '~/proj-a/sub1'], ['가나', '~/proj-a/가나']]);
});
// [L1·EP] README: 커밋 안 한 변경 수는 뒤따라 채운다
test('git 저장소는 커밋 안 한 변경 수를, git이 아닌 폴더는 null을 준다', { timeout: 15000 }, async () => {
  assert.deepEqual((await get(`/api/folders/status?path=${q('~/git-app')}`)).json, { dirty: 2 });
  assert.deepEqual((await get(`/api/folders/status?path=${q('~/proj-a')}`)).json, { dirty: null });
});
// [L1·EP] README: 즐겨찾기·숨김은 folders.json에 저장된다
test('즐겨찾기·숨김은 글자로 된 경로만 겹치지 않게 folders.json에 저장한다', { timeout: 15000 }, async () => {
  const res = await post('/api/folders/prefs', { favorites: ['~/proj-a', '~/proj-a', 3, null], hidden: ['~/git-app'], hiddenRoots: 'not-a-list' });
  assert.equal(res.status, 200);
  assert.deepEqual(res.json, { favorites: ['~/proj-a'], hidden: ['~/git-app'], hiddenRoots: [] });
  assert.deepEqual(readJson('folders.json'), res.json);
  const list = (await get('/api/folders')).json;
  assert.deepEqual(list.favorites.map(f => f.path), ['~/proj-a']); assert.deepEqual(list.hidden, ['~/git-app']);
});
// [L1·EP][L2·EP·invalid] README: [+]로 고른 폴더만 프로젝트로 추가한다. 순서는 project-order.json
test('고른 폴더를 프로젝트로 추가하면 경로를 기억하고, 모르는 프로젝트는 옮기거나 지울 수 없다', { timeout: 15000 }, async t => {
  await t.test('추가', async () => {
    const res = await post('/api/projects/add', { cwd: '~/proj-a' });
    assert.equal(res.status, 200); assert.equal(res.json.name, 'proj-a'); assert.equal(res.json.path, '~/proj-a');
    assert.deepEqual((await get('/api/projects/path?name=proj-a')).json, { path: '~/proj-a' });
    assert.ok(fileOr('project-order.json').includes('proj-a'));
  });
  await t.test('이름 없이 경로를 물으면 null', async () => assert.deepEqual((await get('/api/projects/path')).json, { path: null }));
  for (const [name, path, body] of [['모르는 프로젝트 옮기기', '/api/projects/move', { name: 'no-such-project' }], ['이름 없이 옮기기', '/api/projects/move', {}], ['이름 없이 삭제', '/api/projects/remove', {}], ['이름이 글자가 아닌 삭제', '/api/projects/remove', { name: 42 }]]) await t.test(`거절: ${name}`, async () => {
    const before = fileOr('project-order.json');
    const res = await post(path, body);
    assert.equal(res.status, 400); assert.equal(typeof res.json.error, 'string');
    assert.equal(fileOr('project-order.json'), before);
  });
});
// [L1·EP][L2·EP·invalid] README: 별칭은 aliases.json에 저장된다. path 없이 보내면 지운다
test('별칭은 홈 안의 폴더에만 붙고, 경로 없이 보내면 지워진다', { timeout: 15000 }, async t => {
  await t.test('저장하면 ~ 꼴 경로로 남는다', async () => {
    assert.equal((await post('/api/aliases', { alias: '뷰티 블로그', path: join(home, 'proj-a') })).status, 200);
    assert.equal((await get('/api/aliases')).json['뷰티 블로그'], '~/proj-a');
  });
  await t.test('빈 별칭은 거절', async () => { const before = fileOr('aliases.json'); assert.equal((await post('/api/aliases', { alias: '  ', path: '~/proj-a' })).status, 400); assert.equal(fileOr('aliases.json'), before); });
  await t.test('경로 없이 보내면 지운다', async () => {
    await post('/api/aliases', { alias: '지울 별칭', path: '~/proj-a' }); assert.equal((await get('/api/aliases')).json['지울 별칭'], '~/proj-a');
    assert.equal((await post('/api/aliases', { alias: '지울 별칭' })).status, 200);
    assert.equal((await get('/api/aliases')).json['지울 별칭'], undefined);
  });
});

// ---------- 지시 · 감독 · 토론 준비 (AI를 부르기 전의 입력 검증만) ----------
// [L2·EP·invalid]
test('빈 지시, 보낼 것 없는 전송, 주제 없는 토론은 AI를 부르기 전에 400으로 거절한다', { timeout: 15000 }, async t => {
  const two = [{ label: 'Claude' }, { label: 'Codex' }];
  const rows = [
    ['/api/plan', {}, koRe('err.needInstruction')], ['/api/plan', { text: '   \n ' }, koRe('err.needInstruction')],
    ['/api/dispatch', {}, koRe('err.nothingToSend')], ['/api/dispatch', { items: [] }, koRe('err.nothingToSend')], ['/api/dispatch', { items: 'not-a-list' }, koRe('err.nothingToSend')],
    ['/api/debate/plan', { seats: two }, koRe('err.needTopic')], ['/api/debate/plan', { text: '  ', seats: two }, koRe('err.needTopic')],
    ['/api/debate/plan', { text: '캐시를 어디에 둘까', seats: [{ label: 'Claude' }] }, koRe('err.needTwo')], // README: 토론은 둘 이상
    ['/api/debate/plan', { text: '캐시를 어디에 둘까' }, koRe('err.needTwo')], ['/api/debate/plan', { text: '캐시를 어디에 둘까', seats: 'claude,codex' }, koRe('err.needTwo')],
    ['/api/commander', { op: 'send', id: 'no-such-job' }, koRe('err.noHeldReply')],
    ['/api/sessions/no-such-session/message', { text: '  ' }, koRe('err.nothingToSay')],
  ];
  for (const [path, body, why] of rows) await t.test(`${path} ← ${JSON.stringify(body)}`, async () => {
    const res = await post(path, body);
    assert.equal(res.status, 400); assert.match(res.json.error, why);
  });
});
// [L2·EP·invalid] 없는 것을 물으면 404
test('없는 세션·참가자·그림·로그를 물으면 404다', { timeout: 15000 }, async t => {
  for (const path of ['/api/sessions/no-such-session', '/api/sessions/no-such-session/history', '/api/sessions/tmux:%0', '/api/models/no-such-cli', '/api/avatars/claude.png', '/avatars/no-such.png', '/avatars/Claude.png', '/api/repos/no-such-repo/servers/output?id=dev'])
    await t.test(path, async () => { const res = await get(path); assert.equal(res.status, 404); assert.equal(typeof res.json.error, 'string'); });
});
// [L1·EP][L3·Neg] README: 자율 감독은 기본 꺼짐, 설정은 manager.json(0600)
test('자율 감독은 기본이 꺼짐이고, 모르는 모드는 거절하며, 저장한 설정은 나만 읽는다', { timeout: 15000 }, async t => {
  t.after(() => post('/api/manager', { mode: 'off' }));
  await post('/api/manager', { mode: 'off' });
  await t.test('꺼짐', async () => { const m = (await get('/api/manager')).json; assert.equal(m.mode, 'off'); assert.equal(m.enabled, false); });
  await t.test('모르는 모드는 400이고 설정이 그대로다', async () => {
    const before = fileOr('manager.json');
    for (const mode of ['warp', 'FULL', '']) { const res = await post('/api/manager', { mode }); assert.equal(res.status, 400, mode); }
    assert.equal(fileOr('manager.json'), before); assert.equal((await get('/api/manager')).json.enabled, false);
  });
  await t.test('승인 모드로 바꾸면 켜지고 파일은 0600이다', async () => {
    const res = await post('/api/manager', { mode: 'approve' });
    assert.equal(res.status, 200); assert.equal(res.json.mode, 'approve'); assert.equal(res.json.enabled, true);
    assert.equal(statSync(join(root, 'manager.json')).mode & 0o777, 0o600);
  });
});

// ---------- 정적 파일 · 목록 ----------
// [L1·EP]
test('참가자 그림과 화면 스크립트를 주고, 기본 참가자는 Claude와 Codex다', { timeout: 15000 }, async () => {
  const face = await get('/avatars/claude.png');
  assert.equal(face.status, 200); assert.equal(face.headers['content-type'], 'image/png'); assert.deepEqual(face.buf.subarray(1, 4).toString(), 'PNG');
  const js = await get('/vendor/sortable.min.js');
  assert.equal(js.status, 200); assert.match(js.headers['content-type'], /javascript/);
  const adapters = (await get('/api/adapters')).json;
  assert.deepEqual(adapters.filter(a => a.base).map(a => a.id).sort(), ['claude', 'codex']); // README: 기본 참가자는 Claude Code와 Codex
  assert.ok(['glm', 'agy', 'opencode'].every(id => adapters.some(a => a.id === id && !a.base)));
  // README: 그 CLI가 있을 때만 보인다 → 좁힌 PATH에는 AI CLI가 없다
  assert.deepEqual((await get('/api/sessions/clis')).json.clis, []);
});

test('프로젝트 폴더를 등록하면 바로 목록에 나오고, 해제하면 빠진다. 홈 밖은 400', async () => {
  // 근거: README "프로젝트 폴더 등록". 등록하지 않은 곳은 보지 않는다
  const names = l => l.groups.map(g => g.path), before = (await get('/api/folders')).json;
  assert.equal(before.locked, false); assert.deepEqual(names(before), []);
  const on = await post('/api/folders/roots', { add: '~/proj-a' });
  assert.equal(on.status, 200); assert.deepEqual(on.json.groups[0].folders.map(f => f.name), ['2nd', 'sub1', '가나']);
  assert.match(readFileSync(join(root, '.env'), 'utf8'), /^LYCAO_PROJECTS=~\/proj-a$/m);
  for (const add of ['~/link-out', '~', '~/none', '', null, 3]) assert.equal((await post('/api/folders/roots', { add })).status, 400, String(add));
  assert.deepEqual(names((await post('/api/folders/roots', { remove: '~/proj-a' })).json), []);
});
