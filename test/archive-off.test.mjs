// 지난 대화 저장은 기본이 꺼짐이고, 꺼져 있으면 대화 기록을 읽지 않는다.   node --test
// 근거: README "지난 대화 저장 (기본은 꺼짐)", AGENTS 품질·안전 체크리스트("기본이 꺼짐이고, 꺼져 있으면 기록을 읽지 않는다"),
//       전역 규칙(설정이 없거나 못 읽으면 꺼짐으로 동작한다)
// 읽었는지는 직접 볼 수 없어서, 읽으면 반드시 오류가 나는 기록(권한 000)을 두고 본다.
//   꺼짐: 오류도 저장 시각도 생기지 않는다. 켬: 같은 기록에서 오류가 난다(이 방법이 읽기를 잡아낸다는 대조).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync, readdirSync, statSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tmp = mkdtempSync(join(tmpdir(), 'dugout-aroff-')), root = join(tmp, 'root'), CONF = join(root, 'archive.json');
process.env.LYCAO_ROOT = root; process.env.DUGOUT_ROOT = root; process.env.DUGOUT_CODEX_DIR = join(tmp, 'codex'); process.env.DUGOUT_AGY_DIR = join(tmp, 'agy'); process.env.DUGOUT_CLAUDE_DIR = join(tmp, 'claude');
const { syncArchive, setArchive, listArchive, archiveConfig, closeArchive } = await import('../lib/archive.mjs');
test.after(async () => { await closeArchive(); rmSync(tmp, { recursive: true, force: true }); });
const noSqlite = await import('node:sqlite').then(() => false, () => '이 Node에는 SQLite가 없다');
const skip = noSqlite || (process.getuid?.() === 0 && 'root는 권한 000인 파일도 읽는다');

let dir, round = 0, n = 0;
async function fresh() {
  await closeArchive();
  rmSync(root, { recursive: true, force: true }); rmSync(join(tmp, 'claude'), { recursive: true, force: true });
  dir = join(tmp, 'claude', 'projects', `-p-app-${++round}`); mkdirSync(dir, { recursive: true });
}
const line = text => JSON.stringify({ type: 'user', uuid: `u${++n}`, timestamp: new Date(1.7e12 + n * 1000).toISOString(), cwd: '/p/app', entrypoint: 'cli', message: { role: 'user', content: text } }) + '\n';
// 읽으려 하면 오류가 나는 기록
const locked = id => { const f = join(dir, `${id}.jsonl`); writeFileSync(f, line('읽으면 안 되는 말')); chmodSync(f, 0o000); return f; };
const dbFiles = () => existsSync(root) ? readdirSync(root).filter(f => f.startsWith('archive.db')) : [];
// 이번 기록 폴더를 읽다 난 오류가 없다. (앞 테스트에서 난 오류 글은 모듈에 남아 있을 수 있어서, 이번 폴더 경로가 든 오류만 본다)
const noReadError = l => assert.ok(!String(l.error ?? '').includes(dir), `이번 기록을 읽다 난 오류: ${l.error}`);

// [L3·Neg] 꺼짐이면 기록을 열지 않는다. 대조: 켜면 같은 기록에서 오류가 난다
test('꺼져 있으면 읽지 못할 기록이 있어도 오류가 없고, 켜면 같은 기록에서 오류가 난다', { skip }, async () => {
  await fresh();
  locked('secret');
  const before = await listArchive();
  assert.equal(archiveConfig().on, false);
  assert.equal(await syncArchive(), 0);
  const off = await listArchive();
  assert.equal(off.on, false); noReadError(off); assert.equal(off.error, before.error); assert.equal(off.at, before.at); // 저장을 돌린 흔적이 없다
  assert.deepEqual(dbFiles(), []); assert.equal(existsSync(CONF), false); // DB도 설정도 만들지 않는다
  // 대조
  await setArchive({ on: true });
  assert.equal(await syncArchive(), 0);
  const on = await listArchive();
  assert.match(on.error ?? '', /EACCES|permission denied/i); assert.ok(on.error.includes(dir));
});

// [DT] 설정 파일이 없거나, 깨졌거나, on이 정확히 true가 아니면 꺼짐이다
test('설정의 on이 true가 아니면 꺼짐이고 기록을 읽지 않는다', { skip }, async t => {
  const variants = [['파일 없음', null], ['깨진 JSON', '{깨짐'], ['빈 파일', ''], ['빈 객체', '{}'], ['on이 글자 "true"', '{"on":"true"}'], ['on이 1', '{"on":1}'], ['on이 false', '{"on":false}'], ['on이 null', '{"on":null}'], ['배열', '[true]'], ['글자 true', 'true'], ['On(대문자 키)', '{"On":true}']];
  for (const [name, conf] of variants) await t.test(name, async () => {
    await fresh();
    locked('secret');
    if (conf !== null) { mkdirSync(root, { recursive: true }); writeFileSync(CONF, conf); }
    assert.equal(archiveConfig().on, false);
    assert.equal(await syncArchive(), 0);
    const l = await listArchive();
    assert.equal(l.on, false); noReadError(l); assert.deepEqual(l.sessions, []);
    assert.deepEqual(dbFiles(), []);
  });
});

// [L3·Neg] 켜는 것은 on: true일 때뿐이다. 참처럼 보이는 다른 값으로는 켜지지 않는다
test('setArchive는 on이 정확히 true일 때만 켠다', { skip }, async t => {
  for (const on of [1, 'true', 'on', {}, [], null, undefined]) await t.test(`on: ${JSON.stringify(on) ?? 'undefined'}`, async () => {
    await fresh();
    locked('secret');
    assert.equal(await setArchive({ on }), false);
    assert.equal(archiveConfig().on, false);
    assert.equal(await syncArchive(), 0);
    noReadError(await listArchive()); assert.deepEqual(dbFiles(), []);
  });
  await t.test('on: true', async () => {
    await fresh();
    assert.equal(await setArchive({ on: true }), true);
    assert.deepEqual(archiveConfig(), { on: true, db: null });
    assert.equal(statSync(CONF).mode & 0o777, 0o600); // [Assumption] 설정 파일 권한은 문서에 없다. 다른 설정 파일(0600)과 같다
  });
});

// [ST] 켬 → 끔: 끈 뒤에 생긴 기록은 읽지 않는다. 설정 파일은 꺼짐으로 남는다
test('켰다가 끄면 그 뒤에 생긴 기록은 읽지 않는다', { skip }, async () => {
  await fresh();
  writeFileSync(join(dir, 'open.jsonl'), line('켜져 있을 때 한 말'));
  await setArchive({ on: true });
  assert.equal(await syncArchive(), 1); assert.equal((await listArchive()).error, null);
  assert.equal(await setArchive({ on: false }), false);
  locked('after-off');
  assert.equal(await syncArchive(), 0);
  const l = await listArchive();
  assert.equal(l.on, false); noReadError(l);
  assert.deepEqual(l.sessions.map(s => s.id), ['open']);
});
