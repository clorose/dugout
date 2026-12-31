// 태그와 보관: 입력 대기는 읽음이 아니라 대화 상태로, 2일 지나면 저절로 보관, 회색은 뗄 때까지.   node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ko, koRe } from './_ko.mjs';

const tmp = mkdtempSync(join(tmpdir(), 'dugout-tags-'));
process.env.LYCAO_ROOT = process.env.DUGOUT_ROOT = join(tmp, 'root'); mkdirSync(join(tmp, 'root', '.index'), { recursive: true });
process.env.DUGOUT_CLAUDE_DIR = join(tmp, 'claude'); // 실제 ~/.claude의 열린 세션을 읽지 않게
const { setTag, setTagName, loadTags, markArchive, markSessions, sessionWait, setTimes, timesOf, TIMES, COLORS, ARCHIVE, TAG_NAME_MAX, setMoved, setIgnored, isIgnored } = await import('../lib/tags.mjs');
const { createRoom, appendHistory, markSeen, ROOT } = await import('../lib/room.mjs');
const { roomInfo, dashboard } = await import('../lib/dashboard.mjs');
test.after(() => rmSync(tmp, { recursive: true, force: true }));
const DAY = 864e5, now = Date.UTC(2026, 11, 20, 3, 0, 0); // 고정한 지금
const FILE = join(ROOT, 'tags.json');
const onDisk = () => JSON.parse(readFileSync(FILE, 'utf8'));
// 테스트마다 빈 태그 파일에서 시작한다
test.beforeEach(() => rmSync(FILE, { force: true }));
const none = () => ({ tags: {}, kept: {}, names: {} });
const waiting = (id, ago, t = none(), at = now) => markArchive({ id }, { wait: true, at: at - ago }, t, at).archived;

// ---------- 정해 둔 값 ----------
test('색 점은 일곱 개고 회색이 보관이며 2일 뒤에 저절로 보관한다', () => {
  // [L1·EP] README: 색 점 일곱 개(빨강·주황·노랑·초록·파랑·보라 + 회색), 회색은 보관, 입력 대기로 2일
  assert.deepEqual(COLORS, ['red', 'orange', 'yellow', 'green', 'blue', 'purple', 'gray']);
  assert.equal(ARCHIVE, 'gray');
  assert.deepEqual(TIMES, { read: 30, stale: 24, auto: 2, clock: 0, compact: 1, compactCodex: 1, compactAgy: 1, rest: 0, pull: 2, test: 0, git: 1, tree: 1, updClaude: 0, updCodex: 0, updAgy: 0, updOpencode: 0 });
  assert.equal(TAG_NAME_MAX, 20);
});

// ---------- 저절로 보관 ----------
// [L2·BV] README: 입력 대기로 2일 넘게 두면 저절로 보관된다 → 정확히 2일은 아직, 1ms라도 넘으면 보관
for (const [name, ago, want] of [
  ['1분', 60_000, null],
  ['1일', DAY, null],
  ['정확히 2일', 2 * DAY, null],
  ['2일 + 1ms', 2 * DAY + 1, 'auto'],
  ['2.1일', 2.1 * DAY, 'auto'],
  ['9일', 9 * DAY, 'auto'],
]) test(`입력 대기로 ${name} 둔 대화는 ${want ? '저절로 보관된다' : '아직 보관하지 않는다'}`, () => assert.equal(waiting('a', ago), want));

test('AI가 새로 답하면 저절로 보관된 것이 풀린다', () => {
  // [ST] 보관(auto) → 새 답(마지막 답 시각이 바뀜) → 입력 대기
  assert.equal(waiting('a', (TIMES.auto + 0.1) * DAY), 'auto');
  assert.equal(waiting('a', 60_000), null, '새 답이 오면 시각이 바뀌어 풀린다');
});
test('입력 대기가 아니면 오래돼도 저절로 보관하지 않는다', () => {
  // [L3·Neg]
  assert.equal(markArchive({ id: 'a' }, { wait: false, at: now - 9 * DAY }, none(), now).archived, null, '입력 대기가 아니면 저절로 보관하지 않는다');
});
test('마지막 답 시각을 모르는 대화는 저절로 보관하지 않는다', () => {
  // [L2·EP] [Assumption] 2일을 셀 기준이 없으면 세지 않는다 (허락을 기다리는데 답이 아직 없는 세션)
  assert.equal(markArchive({ id: 'a' }, { wait: true, at: null }, none(), now).archived, null);
  assert.equal(markArchive({ id: 'a' }, { wait: true, at: undefined }, none(), now).archived, null);
});

// [DT] 태그 × 입력 대기 × 지난 시간 → [archived, tag]. 색 태그는 표시용이라 보관에 영향이 없고, 회색은 언제나 보관이다
for (const [name, tag, wait, ago, archived] of [
  ['태그 없음 · 입력 대기 · 3일', null, true, 3 * DAY, 'auto'],
  ['파랑 · 입력 대기 · 3일', 'blue', true, 3 * DAY, 'auto'],
  ['파랑 · 입력 대기 · 1일', 'blue', true, DAY, null],
  ['파랑 · 입력 대기 아님 · 3일', 'blue', false, 3 * DAY, null],
  ['회색 · 입력 대기 · 방금', 'gray', true, 0, 'tag'],
  ['회색 · 입력 대기 아님 · 방금', 'gray', false, 0, 'tag'],
  ['회색 · 입력 대기 · 3일 (저절로 보관보다 회색이 먼저)', 'gray', true, 3 * DAY, 'tag'],
]) test(`보관 판정: ${name} → ${archived ?? '보관 아님'}`, () => {
  const x = markArchive({ id: 'c' }, { wait, at: now - ago }, { tags: tag ? { c: tag } : {}, kept: {}, names: {} }, now);
  assert.deepEqual([x.archived, x.tag, x.wait], [archived, tag, wait]);
});

// [Prio] 2일은 마지막 답과 보관을 푼 시각 중 늦은 쪽부터 센다
for (const [name, at, kept, want] of [
  ['5일 전 답 · 1일 전에 보관을 풂', 5 * DAY, DAY, null],
  ['5일 전에 보관을 풂 · 1일 전에 새 답', DAY, 5 * DAY, null],
  ['5일 전 답 · 3일 전에 보관을 풂', 5 * DAY, 3 * DAY, 'auto'],
  ['5일 전 답 · 정확히 2일 전에 보관을 풂', 5 * DAY, 2 * DAY, null],
  ['5일 전 답 · 2일 + 1ms 전에 보관을 풂', 5 * DAY, 2 * DAY + 1, 'auto'],
]) test(`2일을 세는 기준: ${name} → ${want ?? '보관 아님'}`, () => {
  assert.equal(markArchive({ id: 'k' }, { wait: true, at: now - at }, { tags: {}, kept: { k: now - kept }, names: {} }, now).archived, want);
});

// ---------- 태그 달기 ----------
test('태그를 달면 tags.json에 남고, 떼면 지워진다', () => {
  // [L1·EP] [Inv] README: 태그와 보관은 ~/.lycao/tags.json에 둔다
  setTag('room-1', 'blue', now);
  assert.equal(loadTags().tags['room-1'], 'blue');
  assert.equal(onDisk().tags['room-1'], 'blue');
  setTag('room-1', null, now);
  assert.equal(loadTags().tags['room-1'], undefined);
  assert.ok(!('room-1' in onDisk().tags));
  assert.deepEqual(readdirSync(ROOT).filter(n => n.startsWith('tags.json')), ['tags.json'], '쓰다 만 임시 파일이 남지 않는다');
});
for (const color of ['red', 'orange', 'yellow', 'green', 'blue', 'purple', 'gray']) test(`${color} 태그를 달 수 있다`, () => {
  // [L1·EP] 일곱 색 모두
  setTag('any', color, now);
  assert.equal(markArchive({ id: 'any' }, { wait: false, at: now }, loadTags(), now).tag, color);
});
test('모르는 색은 받지 않고 태그 파일도 그대로다', () => {
  // [L2·EP·invalid] [L3·Neg]
  setTag('r1', 'blue', now);
  const before = readFileSync(FILE, 'utf8');
  assert.throws(() => setTag('r1', 'pink'), koRe('err.unknownTag'));
  assert.equal(readFileSync(FILE, 'utf8'), before);
});
test('대화 id가 없으면 받지 않는다', () => {
  // [L2·EP·invalid]
  assert.throws(() => setTag('', 'blue'), koRe('err.unknownTag'));
  assert.throws(() => setTag(null, 'blue'), koRe('err.unknownTag'));
  assert.deepEqual(loadTags().tags, {});
});
test('한 대화의 태그를 바꿔도 다른 대화의 태그와 태그 이름은 남는다', () => {
  // [Inv]
  setTag('keep', 'green', now); setTagName('red', '급한 것');
  setTag('other', 'gray', now); setTag('other', null, now); setTag('other', 'purple', now);
  assert.equal(loadTags().tags.keep, 'green');
  assert.equal(loadTags().names.red, '급한 것');
});
test('회색은 시간과 상관없이 보관이다', () => {
  // [L1·EP] README: 회색은 보관이다
  setTag('r1', 'gray', now);
  assert.equal(markArchive({ id: 'r1' }, { wait: true, at: now }, loadTags(), now).archived, 'tag');
});
test('회색을 떼면 그때부터 다시 2일을 센다', () => {
  // [Seq] [L2·BV] README: [보관 풀기]로도 푼다(그때부터 2일을 다시 센다)
  setTag('r1', 'gray', now);
  setTag('r1', null, now);
  assert.equal(markArchive({ id: 'r1' }, { wait: true, at: now - 5 * DAY }, loadTags(), now).archived, null, '저절로 보관된 것을 풀면 바로 다시 보관하지 않는다');
  assert.equal(markArchive({ id: 'r1' }, { wait: true, at: now - 5 * DAY }, loadTags(), now + 2 * DAY).archived, null, '푼 지 정확히 2일');
  assert.equal(markArchive({ id: 'r1' }, { wait: true, at: now - 5 * DAY }, loadTags(), now + 2 * DAY + 1).archived, 'auto', '푼 지 2일 + 1ms');
  assert.equal(markArchive({ id: 'r1' }, { wait: true, at: now - 5 * DAY }, loadTags(), now + 3 * DAY).archived, 'auto');
});
test('저절로 보관된 대화를 [보관 풀기]로 풀면 그때부터 2일을 다시 센다', () => {
  // [ST] 화면의 [보관 풀기]는 태그 없이(null) 보낸다. 보관(auto) → 풀기 → 입력 대기 → 2일 뒤 다시 보관
  assert.equal(markArchive({ id: 'old' }, { wait: true, at: now - 5 * DAY }, loadTags(), now).archived, 'auto');
  setTag('old', null, now);
  assert.equal(markArchive({ id: 'old' }, { wait: true, at: now - 5 * DAY }, loadTags(), now + DAY).archived, null);
  assert.equal(markArchive({ id: 'old' }, { wait: true, at: now - 5 * DAY }, loadTags(), now + 2 * DAY + 1).archived, 'auto');
});
test('색 태그를 다는 것은 표시일 뿐이라 저절로 보관된 대화를 풀지 않는다', () => {
  // [L3·Neg] README: 빨강·주황·노랑·초록·파랑·보라는 표시용
  setTag('old', 'blue', now);
  const x = markArchive({ id: 'old' }, { wait: true, at: now - 5 * DAY }, loadTags(), now);
  assert.deepEqual([x.tag, x.archived], ['blue', 'auto']);
});
test('회색을 다른 색으로 바꿔 보관을 풀어도 그때부터 2일을 다시 센다', () => {
  // [Seq] README: 직접 단 회색은 뗄 때까지 남는다 / 보관을 풀면 그때부터 2일을 다시 센다
  setTag('r2', 'gray', now);
  setTag('r2', 'blue', now);
  const x = markArchive({ id: 'r2' }, { wait: true, at: now - 5 * DAY }, loadTags(), now);
  assert.deepEqual([x.tag, x.archived], ['blue', null]);
});
test('태그 파일이 없거나 깨져 있어도 빈 태그로 읽는다', () => {
  // [L2·EP·invalid] [Assumption] 화면이 태그 파일 때문에 멈추지 않는다
  assert.deepEqual(loadTags(), { tags: {}, kept: {}, names: {}, times: {}, moved: {}, ignored: { chats: {}, projects: [] } });
  writeFileSync(FILE, '{"tags": {"a": "bl');
  assert.deepEqual(loadTags(), { tags: {}, kept: {}, names: {}, times: {}, moved: {}, ignored: { chats: {}, projects: [] } });
});

// ---------- 브리핑에서 제외 ----------
test('브리핑에서 제외: 채팅과 프로젝트를 넣고 되돌린다. 태그와 시간은 그대로 남고, 같은 것을 두 번 넣어도 하나다', () => {
  // [L1·EP] [Inv]
  setTag('a', 'red'); setTimes({ rest: 1 }); setIgnored({ id: 'a', title: '제목' }); setIgnored({ project: 'app' }); setIgnored({ project: 'app' });
  assert.deepEqual(loadTags().ignored, { chats: { a: '제목' }, projects: ['app'] }); assert.equal(loadTags().tags.a, 'red'); assert.equal(timesOf().rest, 1);
  assert.deepEqual([{ id: 'a' }, { id: 'b', projectName: 'app' }, { id: 'b', projectName: 'web' }, { id: 'b' }].map(x => isIgnored(x)), [true, true, false, false]);
  setTag('a', null); assert.deepEqual(loadTags().ignored.projects, ['app'], '다른 것을 저장해도 지워지지 않는다');
  setIgnored({ id: 'a', on: false }); setIgnored({ project: 'app', on: false }); assert.deepEqual(loadTags().ignored, { chats: {}, projects: [] });
  for (const bad of [{}, { id: '' }, { project: 3 }]) assert.throws(() => setIgnored(bad)); // [L2·EP·invalid]
});
test('제외한 세션을 채널로 옮기면 새 채널도 제외된 채다', () => { setIgnored({ id: 'orca:a', title: 'A' }); setMoved('orca:a', 'room-a'); assert.ok(isIgnored({ id: 'room-a' })); });

// ---------- 태그 이름 ----------
test('태그 이름은 기본이 색 이름이라 처음에는 붙인 이름이 없다', () => {
  // [L1·EP] README: 기본은 색 이름이다
  assert.deepEqual(loadTags().names, {});
});
test('태그 이름을 바꾸면 앞뒤 공백을 떼고 가운데 공백은 하나로 줄여 저장한다', () => {
  // [L1·EP]
  setTagName('red', '  급한   것  ');
  assert.equal(loadTags().names.red, '급한 것');
  assert.equal(onDisk().names.red, '급한 것');
});
// [L2·BV] README: 이름 바꾸기(최대 20자)
for (const [n, want] of [[19, 19], [20, 20], [21, 20], [40, 20]]) test(`태그 이름 ${n}자는 ${want}자로 저장된다`, () => {
  const name = '가나다라마바사아자차카타파하'.repeat(3).slice(0, n);
  setTagName('red', name);
  assert.equal(loadTags().names.red.length, want);
  assert.equal(loadTags().names.red, name.slice(0, 20), '앞에서부터 20자');
});
// [L2·EP] README: 비우거나 [되돌리기]를 누르면 색 이름으로 돌아온다
for (const [name, value] of [['빈 글', ''], ['공백만', '   '], ['null', null]]) test(`태그 이름을 ${name}로 보내면 색 이름으로 되돌린다`, () => {
  setTagName('red', '급한 것');
  setTagName('red', value);
  assert.equal(loadTags().names.red, undefined);
  assert.ok(!('red' in onDisk().names));
});
for (const color of ['red', 'orange', 'yellow', 'green', 'blue', 'purple']) test(`${color} 태그는 이름을 바꿀 수 있다`, () => {
  // [L1·EP] 회색을 뺀 여섯 색
  setTagName(color, '내 이름');
  assert.equal(loadTags().names[color], '내 이름');
});
test('회색(보관)은 이름을 바꿀 수 없다', () => {
  // [L3·Neg] README: 회색은 늘 보관이라 바꿀 수 없다
  assert.throws(() => setTagName('gray', '버림'), koRe('err.tagNoRename'));
  assert.deepEqual(loadTags().names, {});
});
test('모르는 색의 이름은 바꿀 수 없다', () => {
  // [L2·EP·invalid]
  assert.throws(() => setTagName('pink', 'a'), koRe('err.tagNoRename'));
  assert.deepEqual(loadTags().names, {});
});
test('태그를 달아도 태그 이름은 남고, 이름을 바꿔도 달아 둔 태그와 보관을 푼 시각은 그대로다', () => {
  // [Inv]
  setTagName('red', 'x'.repeat(40));
  setTag('t-name', 'blue', now); assert.equal(loadTags().names.red.length, 20); // 태그를 달아도 이름은 남는다
  setTag('t-kept', null, now);
  setTagName('blue', '나중에');
  assert.equal(loadTags().tags['t-name'], 'blue');
  assert.equal(loadTags().kept['t-kept'], now);
});

// ---------- 열린 세션 ----------
// [DT] 세션의 입력 대기: 쉬는 중이고 허락을 기다리거나 마지막 답이 있을 때
for (const [name, x, want] of [
  ['쉬는 중 · 마지막 답 있음', { status: 'idle', reply: { text: '다 했어' } }, true],
  ['쉬는 중 · 허락을 기다림(blocked)', { status: 'idle', state: 'blocked' }, true],
  ['쉬는 중 · 입력을 기다림(waiting)', { status: 'idle', state: 'waiting' }, true],
  ['일하는 중 · 마지막 답 있음', { status: 'working', reply: { text: '다 했어' } }, false],
  ['일하는 중 · 허락을 기다림', { status: 'working', state: 'blocked' }, false],
  ['쉬는 중 · 답 없음', { status: 'idle', reply: null }, false],
  ['쉬는 중 · 빈 답', { status: 'idle', reply: { text: '' } }, false],
]) test(`세션 입력 대기: ${name} → ${want}`, () => assert.equal(!!sessionWait(x), want));

test('세션마다 태그와 입력 대기, 보관을 붙이고 다른 값은 건드리지 않는다', () => {
  // [L1·EP] [Inv]
  const t = { tags: { s2: 'green' }, kept: {}, names: {} };
  const [a, b, c] = markSessions([
    { id: 's1', status: 'idle', projectName: 'shop', reply: { text: '다 했어', ts: now - 3 * DAY } },
    { id: 's2', status: 'idle', projectName: 'blog', reply: { text: '확인해 줘', ts: now - DAY } },
    { id: 's3', status: 'working', projectName: 'api', reply: { text: '옛 답', ts: now - 3 * DAY } },
  ], t, now);
  assert.deepEqual([a.tag, a.wait, a.archived, a.projectName], [null, true, 'auto', 'shop']);
  assert.deepEqual([b.tag, b.wait, b.archived, b.projectName], ['green', true, null, 'blog']);
  assert.deepEqual([c.tag, c.wait, c.archived, c.projectName], [null, false, null, 'api'], '일하는 중이면 오래된 답이 있어도 보관하지 않는다');
});
// [Prio] 세션의 2일은 마지막 답 시각부터, 답 시각이 없으면 쉬기 시작한 시각(since)부터 센다
for (const [name, x, want] of [
  ['답 시각 3일 전 · since 방금', { reply: { text: '끝', ts: now - 3 * DAY }, since: now }, 'auto'],
  ['답 시각 방금 · since 3일 전', { reply: { text: '끝', ts: now }, since: now - 3 * DAY }, null],
  ['답 시각 없음 · since 3일 전', { state: 'blocked', since: now - 3 * DAY }, 'auto'],
  ['답 시각 없음 · since 1일 전', { state: 'blocked', since: now - DAY }, null],
]) test(`세션 보관 기준: ${name} → ${want ?? '보관 아님'}`, () => {
  assert.equal(markSessions([{ id: 's', status: 'idle', ...x }], none(), now)[0].archived, want);
});

// ---------- 방 ----------
const soloRoom = (id, mode = 'solo', members = 'claude') => {
  const dir = join(ROOT, id);
  createRoom(dir, { cwd: dir, title: id, mode, with: members });
  const h = []; appendHistory(dir, h, { kind: 'user', text: '만들어 줘' }); appendHistory(dir, h, { kind: 'ai', id: 'claude', label: 'Claude', text: '다 했어' });
  return dir;
};
test('방은 읽었어도 AI가 마지막이면 입력 대기다', () => {
  // [L1·EP] README: 읽었는지와 상관없이 내가 답하거나 보관할 때까지 남는다
  const dir = soloRoom('room-read');
  markSeen(dir, Date.now() + 1000);
  const r = roomInfo('room-read');
  assert.equal(r.status, 'waiting'); assert.equal(r.unseen, false);
  assert.deepEqual(dashboard([r], []).waiting.map(x => x.id), ['room-read']);
});
test('방에 회색을 달면 손댈 것에서 빠지고 보관한 방으로 간다', () => {
  // [L3·Neg] README: 회색은 보관이다. 입력 대기·허들에서 빠지고 "보관됨"으로 간다
  soloRoom('room-a');
  setTag('room-a', 'gray');
  const d = dashboard([roomInfo('room-a')], []);
  assert.deepEqual(d.waiting, []); assert.deepEqual(d.archived.map(x => x.id), ['room-a']);
});
test('방에서 회색을 떼면 다시 입력 대기로 돌아온다', () => {
  // [ST] 입력 대기 → 보관(tag) → 입력 대기
  soloRoom('room-b');
  setTag('room-b', 'gray'); setTag('room-b', null);
  const d = dashboard([roomInfo('room-b')], []);
  assert.deepEqual(d.waiting.map(x => x.id), ['room-b']); assert.deepEqual(d.archived, []);
});
test('토론은 AI가 마지막에 말했어도 입력 대기가 아니다', () => {
  // [L3·Neg] README: 토론은 들어가지 않는다
  const id = 'debate-a', dir = join(ROOT, id);
  createRoom(dir, { cwd: dir, title: '토론', mode: 'debate', with: 'claude,codex' });
  const h = []; appendHistory(dir, h, { kind: 'user', text: '어느 쪽이 나아?' }); appendHistory(dir, h, { kind: 'ai', id: 'claude', label: 'Claude', text: 'A가 나아.' });
  const r = roomInfo(id);
  assert.equal(r.status, 'done'); assert.equal(r.wait, false);
  assert.deepEqual(dashboard([r], []).waiting, []);
});

test('안 읽은 답은 1년이 지나도 저절로 보관하지 않고, 읽으면 그때부터 2일을 센다', () => {
  const now = Date.now(), year = 365 * 864e5, t = { tags: {}, kept: {} }, mark = x => markArchive({ id: 'u', ...x }, { wait: true, at: now - year }, t, now).archived;
  assert.equal(mark({ unseen: true }), null);
  assert.equal(mark({ unseen: false, readAt: now - 864e5 }), null);
  assert.equal(mark({ unseen: false, readAt: now - 2 * 864e5 - 1 }), 'auto');
  assert.equal(markArchive({ id: 'g', unseen: true }, { wait: true, at: now }, { tags: { g: 'gray' }, kept: {} }, now).archived, 'tag', '직접 보관한 것은 그대로다');
});

test('목록을 나누는 시간을 바꾸면 자동 보관도 그 날짜를 따르고, 0이면 보관하지 않는다', () => {
  assert.deepEqual(timesOf(none()), TIMES);
  assert.equal(waiting('a', 5 * DAY, { ...none(), times: { auto: 7 } }), null); assert.equal(waiting('a', 8 * DAY, { ...none(), times: { auto: 7 } }), 'auto');
  assert.equal(waiting('a', 900 * DAY, { ...none(), times: { auto: 0 } }), null);
  assert.deepEqual(setTimes({ auto: 7 }), { read: 30, stale: 24, auto: 7, clock: 0, compact: 1, compactCodex: 1, compactAgy: 1, rest: 0, pull: 2, test: 0, git: 1, tree: 1, updClaude: 0, updCodex: 0, updAgy: 0, updOpencode: 0 }); assert.deepEqual(setTimes({ read: 0 }), { read: 0, stale: 24, auto: 7, clock: 0, compact: 1, compactCodex: 1, compactAgy: 1, rest: 0, pull: 2, test: 0, git: 1, tree: 1, updClaude: 0, updCodex: 0, updAgy: 0, updOpencode: 0 }); assert.deepEqual(timesOf(), { read: 0, stale: 24, auto: 7, clock: 0, compact: 1, compactCodex: 1, compactAgy: 1, rest: 0, pull: 2, test: 0, git: 1, tree: 1, updClaude: 0, updCodex: 0, updAgy: 0, updOpencode: 0 });
  for (const bad of [null, {}, { x: 1 }, { auto: -1 }, { auto: 1.5 }, { auto: '3' }, { stale: 1e9 }, { clock: 13 }]) assert.throws(() => setTimes(bad));
  assert.equal(setTimes({ clock: 24 }).clock, 24);
});

// ---------- 이전함 ----------
test('이전함: 원래 대화의 태그를 떼고 어디로 언제 옮겼는지 적는다. 다른 것을 저장해도 남는다', () => {
  // [L1·EP] [Inv] 요구사항 2: tags.json의 moved
  setTag('orca-1', 'gray', now); setTag('keep', 'green', now);
  setMoved('orca-1', 'room-new', now);
  assert.deepEqual([loadTags().tags, onDisk().moved], [{ keep: 'green' }, { 'orca-1': { to: 'room-new', at: now } }]);
  setTag('keep', null, now); setTag('other', 'red', now); setTagName('red', '급한 것'); setTimes({ auto: 7 });
  assert.deepEqual(loadTags().moved, { 'orca-1': { to: 'room-new', at: now } });
  const before = Date.now(); setMoved('orca-2', 'room-2'); const { at } = loadTags().moved['orca-2']; assert.ok(at >= before && at <= Date.now()); assert.equal(loadTags().moved['orca-1'].to, 'room-new');
});
test('이전함: 목록에 moved와 옮긴 곳을 붙이고, 일하는 중이거나 새 답이 왔거나 새 채널이 지워졌으면 보통 대화다. 나중에 단 회색이 이긴다', () => {
  // [DT] [BV] [Prio] 요구사항 2. 새 답 = 옮긴 때보다 뒤
  const to = 'moved-to', state = join(ROOT, to, 'state.json'); mkdirSync(join(ROOT, to), { recursive: true }); writeFileSync(state, '{}');
  setMoved('s', to, now);
  const mark = (o = {}) => { const [x] = markSessions([{ id: 's', status: 'idle', reply: { text: '네', ts: now - 1000 }, ...o }], loadTags(), now + 2000); return [x.archived, x.movedTo ?? null]; };
  assert.deepEqual(mark(), ['moved', to]); assert.deepEqual(mark({ reply: null }), ['moved', to]); assert.deepEqual(mark({ reply: { text: '네', ts: now } }), ['moved', to], '옮긴 때와 같은 답');
  assert.deepEqual(mark({ reply: { text: '새 답', ts: now + 1 } }), [null, null], '새 답'); assert.deepEqual(mark({ status: 'working' }), [null, null], '일하는 중');
  setTag('s', 'gray', now + 1000); assert.equal(mark()[0], 'tag'); setTag('s', null, now + 1000);
  rmSync(state); assert.deepEqual(mark(), [null, null], '새 채널이 지워짐');
});
test('이전함: 이전한 대화에는 옮긴 곳과 함께 옮긴 때(movedAt, ms)가 붙고 보통 대화에는 없다', () => {
  // [Reg] [DT] 요구사항 4
  const to = 'moved-at-to'; mkdirSync(join(ROOT, to), { recursive: true }); writeFileSync(join(ROOT, to, 'state.json'), '{}');
  setMoved('s', to, now - 5000);
  const [gone, plain, again] = markSessions([{ id: 's', status: 'idle' }, { id: 'other', status: 'idle' }, { id: 's', status: 'working' }], loadTags(), now);
  assert.deepEqual([gone.movedTo, gone.movedAt], [to, now - 5000]);
  for (const x of [plain, again]) assert.deepEqual(['movedTo' in x, 'movedAt' in x], [false, false]);
});
