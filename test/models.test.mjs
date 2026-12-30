// 내 모델 등록과 기능별 모델(lib/models.mjs).   node --test
// 근거: shared/design/settings (승인된 시안), ARCHITECTURE.md `lib/models.mjs`
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ko, koRe } from './_ko.mjs';

const tmp = mkdtempSync(join(tmpdir(), 'lycao-models-')), ROOT = join(tmp, 'root');
Object.assign(process.env, { LYCAO_ROOT: ROOT, DUGOUT_CLAUDE_DIR: join(tmp, 'claude'), DUGOUT_CODEX_DIR: join(tmp, 'codex'), DUGOUT_ORCA: '/nonexistent', DUGOUT_TMUX: '/nonexistent' });
const { modelSettings, editModels, modelFor, parseModel, nameOf, isRegistered, FUNCTIONS } = await import('../lib/models.mjs');
const { adapters } = await import('../adapters/index.mjs');
const { briefing } = await import('../lib/briefing.mjs');
const { plan } = await import('../lib/dispatch.mjs');
const { planRoles } = await import('../lib/roles.mjs');
const { think } = await import('../lib/commander.mjs');
test.after(() => rmSync(tmp, { recursive: true, force: true }));

let seq = 0;
const fresh = (files = {}) => { const root = join(tmp, `r${++seq}`); mkdirSync(root, { recursive: true }); for (const [n, v] of Object.entries(files)) writeFileSync(join(root, n), typeof v === 'string' ? v : JSON.stringify(v)); return root; };
const file = root => join(root, 'models.json');
const uses = root => FUNCTIONS.filter(f => f !== 'coach').map(f => modelFor(f, root));
const add = (root, ...ids) => ids.forEach(id => editModels({ op: 'add', id }, root));
const OLD = ['claude:haiku', 'claude:haiku', 'claude:sonnet', 'claude:sonnet'];

test('설정을 고치기 전에는 전에 쓰던 모델 그대로이고, 읽기만 해서는 파일을 만들지 않는다', () => {
  const root = fresh();
  assert.deepEqual(FUNCTIONS, ['briefing', 'split', 'roles', 'manager', 'coach']);
  assert.deepEqual(uses(root), OLD); assert.equal(modelFor('coach', root), 'claude:sonnet');
  assert.equal(modelSettings(root).configured, false);
  assert.ok(!existsSync(file(root)));
});

test('쓰던 사람이 모델 하나를 추가해도 고치지 않은 기능의 모델은 바뀌지 않는다', () => {
  for (const [by, manager] of [['opus', 'claude:opus'], ['codex', 'codex:'], ['sonnet', 'claude:sonnet']]) {
    const root = fresh({ 'manager.json': { mode: 'semi', by } }), before = uses(root);
    assert.deepEqual(before, [...OLD.slice(0, 3), manager]);
    add(root, 'glm:zai-coding-plan/glm-5.4');
    assert.deepEqual(uses(root), before, by);
    assert.ok(isRegistered(manager, root) && isRegistered('claude:haiku', root), '쓰던 모델도 목록에 보인다');
  }
});

test('처음 켠 사람은 빈 목록에서 시작하고, 처음 등록한 모델이 모든 기능의 기본 모델이 된다', () => {
  const root = fresh();
  assert.deepEqual(modelSettings(root).models, []);
  add(root, 'codex:gpt-6-luna', 'claude:sonnet');
  assert.deepEqual(uses(root), Array(4).fill('codex:gpt-6-luna'), 'Claude가 없어도 돈다');
  assert.equal(statSync(file(root)).mode & 0o777, 0o600);
});

test('첫 실행 안내는 처음 켠 사람에게만 보이고, 건너뛰면 방이 생긴 뒤에도 고르지 않은 모델이 끼어들지 않는다', () => {
  assert.equal(modelSettings(fresh({ 'manager.json': { mode: 'off' } })).fresh, false); // 쓰던 사람
  const root = fresh();
  assert.equal(modelSettings(root).fresh, true);
  assert.equal(editModels({ op: 'start' }, root).fresh, false);
  mkdirSync(join(root, 'room-a')); writeFileSync(join(root, 'room-a', 'state.json'), '{}');
  const s = modelSettings(root);
  assert.deepEqual([s.fresh, s.models, s.base], [false, [], null]);
  assert.equal(modelFor('briefing', root), null);
});
test('기능에 따로 정한 모델이 기본 모델보다 먼저이고, 비우면 기본 모델을 따른다', () => {
  const root = fresh(); add(root, 'claude:sonnet', 'codex:gpt-6-luna');
  editModels({ op: 'fn', fn: 'briefing', id: 'codex:gpt-6-luna' }, root);
  assert.deepEqual(uses(root), ['codex:gpt-6-luna', 'claude:sonnet', 'claude:sonnet', 'claude:sonnet']);
  editModels({ op: 'base', id: 'codex:gpt-6-luna' }, root); editModels({ op: 'fn', fn: 'briefing', id: 'claude:sonnet' }, root);
  assert.deepEqual(uses(root), ['claude:sonnet', ...Array(3).fill('codex:gpt-6-luna')]);
  editModels({ op: 'fn', fn: 'briefing', id: null }, root);
  assert.deepEqual(modelSettings(root).fns, {});
});

test('기능별 모델에서 바로 고르면 내 모델에도 등록되고, 아무 기능도 쓰지 않게 되면 빠진다. 직접 등록한 것은 남는다', () => {
  const root = fresh({ 'manager.json': { mode: 'off' } }), ids = () => modelSettings(root).models.map(m => m.id); // 등록한 적 없이 쓰던 사람
  editModels({ op: 'fn', fn: 'briefing', id: 'codex:gpt-6-luna', name: 'GPT-6 Luna' }, root);
  assert.deepEqual(ids(), ['claude:sonnet', 'claude:haiku', 'codex:gpt-6-luna']);
  assert.equal(modelFor('briefing', root), 'codex:gpt-6-luna'); assert.equal(nameOf('codex:gpt-6-luna', root), 'GPT-6 Luna');
  editModels({ op: 'fn', fn: 'briefing', id: 'codex:gpt-6-luna@high' }, root); // 노력 수준을 옮겨 다녀도 쌓이지 않는다
  assert.deepEqual(ids(), ['claude:sonnet', 'claude:haiku', 'codex:gpt-6-luna@high']);
  editModels({ op: 'base', id: 'agy:gemini-helium-low' }, root); editModels({ op: 'fn', fn: 'briefing', id: null }, root);
  assert.deepEqual(ids(), ['claude:sonnet', 'claude:haiku', 'agy:gemini-helium-low']);
  add(root, 'agy:gemini-helium-low'); editModels({ op: 'base', id: 'claude:sonnet' }, root);
  assert.deepEqual(ids(), ['claude:sonnet', 'claude:haiku', 'agy:gemini-helium-low']);
  const empty = fresh(); editModels({ op: 'fn', fn: 'split', id: 'glm:glm-5.4' }, empty);
  assert.deepEqual(uses(empty), Array(4).fill('glm:glm-5.4'), '처음 고른 모델이 기본 모델이 된다');
});

test('쓰던 모델을 빼면 그 기능은 기본 모델로, 기본 모델을 빼면 남은 첫 모델로 넘어간다', () => {
  const root = fresh(); add(root, 'claude:sonnet', 'claude:haiku', 'codex:gpt-6-luna');
  editModels({ op: 'fn', fn: 'split', id: 'codex:gpt-6-luna' }, root);
  editModels({ op: 'remove', id: 'codex:gpt-6-luna' }, root);
  assert.deepEqual(uses(root), Array(4).fill('claude:sonnet'));
  assert.equal(editModels({ op: 'remove', id: 'claude:sonnet' }, root).base, 'claude:haiku');
});

test('모두 빼면 몰래 Claude를 부르지 않고, 모델을 등록하라고 알린다', async () => {
  const root = fresh(); add(root, 'codex:gpt-6-luna'); editModels({ op: 'remove', id: 'codex:gpt-6-luna' }, root);
  assert.deepEqual(uses(root), [null, null, null, null]);
  await assert.rejects(async () => think(null, 'x', tmp), koRe('err.modelNone'));
});

test('등록하지 않은 모델, 모르는 기능, 잘못된 이름은 거절하고 파일을 그대로 둔다', () => {
  const root = fresh(); add(root, 'claude:sonnet'); const before = readFileSync(file(root), 'utf8');
  const bad = [{ op: 'base', id: 'claude:--x' }, { op: 'remove', id: 'claude:opus' }, { op: 'fn', fn: 'briefing', id: 'cursor:x' }, { op: 'fn', fn: 'constructor', id: 'claude:opus' }, { op: 'fn', fn: 'constructor', id: 'claude:sonnet' }, { op: 'constructor' }, {}, null,
    ...['claude:--dangerously-skip-permissions', 'claude:-p', 'claude:a b', 'claude:a\nb', 'cursor:x', 'nope:x', 'constructor:x', 'sonnet5', '', null, 7, ['claude:opus'], `claude:${'a'.repeat(200)}`].map(id => ({ op: 'add', id }))];
  for (const b of bad) assert.throws(() => editModels(b, root), Error, JSON.stringify(b));
  assert.equal(readFileSync(file(root), 'utf8'), before);
});

test('파일을 손으로 고쳐 잘못 적어도 쓸 수 있는 것만 읽는다', () => {
  const root = fresh({ 'models.json': { models: [{ id: 'claude:opus' }, { id: 'claude:--x' }, { id: 'claude:opus' }, null], base: 'claude:haiku', fns: { briefing: 'codex:x', split: 'claude:opus', other: 'claude:opus' } } });
  const s = modelSettings(root);
  assert.deepEqual([s.models.map(m => m.id), s.base, s.fns], [['claude:opus'], 'claude:opus', { split: 'claude:opus' }]);
  assert.deepEqual(uses(fresh({ 'models.json': '{"models":' })), OLD);
});

test('이름: Claude 별칭은 버전 없이, 나머지는 등록할 때의 이름, 없으면 모델 id의 끝', () => {
  const root = fresh(); editModels({ op: 'add', id: 'claude:sonnet', name: 'Sonnet 5.5' }, root); editModels({ op: 'add', id: 'codex:gpt-6-luna', name: ' GPT-6-Luna\n' }, root); add(root, 'glm:zai-coding-plan/glm-5.4');
  assert.deepEqual(modelSettings(root).models.map(m => m.name), ['Sonnet', 'GPT-6-Luna', 'glm-5.4']);
  assert.equal(nameOf('codex:', root), 'Codex');
  assert.deepEqual(parseModel('opencode:a/b:free'), { id: 'opencode:a/b:free', cli: 'opencode', model: 'a/b:free' });
});

test('네 기능이 실제로 정해 둔 CLI와 모델을 부른다', async t => {
  const calls = [];
  for (const cli of ['claude', 'codex', 'glm', 'agy']) t.mock.method(adapters[cli], 'turn', async o => { calls.push([cli, o.model]); return { text: '{"items":[],"roles":[]} []' }; });
  add(ROOT, 'codex:gpt-6-luna', 'glm:zai-coding-plan/glm-5.4', 'agy:gemini-helium-low', 'claude:opus');
  for (const [fn, id] of [['briefing', 'glm:zai-coding-plan/glm-5.4'], ['split', 'agy:gemini-helium-low'], ['roles', 'claude:opus']]) editModels({ op: 'fn', fn, id });
  await briefing({ rooms: [], sessions: [{ id: 's1', title: 't', projectName: 'shop', wait: true, canReply: true, reply: { ts: Date.now(), text: '커밋할까요?' }, status: 'waiting' }] }).catch(() => {});
  await plan('테스트 돌려', { sessions: [] }).catch(() => {});
  await planRoles({ text: '주제', seats: [{ label: 'Claude' }, { label: 'Codex' }] });
  await think(modelFor('manager'), 'x', tmp);
  assert.deepEqual(calls, [['glm', 'zai-coding-plan/glm-5.4'], ['agy', 'gemini-helium-low'], ['claude', 'opus'], ['codex', 'gpt-6-luna']]);
});

test('노력 수준을 바꾸면 그 모델을 쓰던 기능이 그대로 따라가고, 같은 것이 이미 있으면 하나로 합친다', () => {
  const root = fresh(); add(root, 'claude:opus', 'codex:gpt-6-sol');
  editModels({ op: 'fn', fn: 'briefing', id: 'codex:gpt-6-sol' }, root);
  editModels({ op: 'effort', id: 'claude:opus', effort: 'high' }, root);
  const s = editModels({ op: 'effort', id: 'codex:gpt-6-sol', effort: 'low' }, root);
  assert.deepEqual([s.models.map(m => [m.id, m.model, m.name, m.effort]), s.base, s.fns], [[['claude:opus@high', 'opus@high', 'Opus', 'high'], ['codex:gpt-6-sol@low', 'gpt-6-sol@low', 'gpt-6-sol', 'low']], 'claude:opus@high', { briefing: 'codex:gpt-6-sol@low' }]);
  assert.equal(nameOf('claude:opus@high', root), `Opus · ${ko('effort.high')}`);
  assert.equal(nameOf('codex:@low', root), `Codex · ${ko('effort.low')}`);
  add(root, 'claude:opus');
  const m = editModels({ op: 'effort', id: 'claude:opus@high', effort: null }, root);
  assert.deepEqual([m.models.map(x => x.id), m.base], [['codex:gpt-6-sol@low', 'claude:opus'], 'claude:opus']);
  assert.throws(() => editModels({ op: 'effort', id: 'claude:opus', effort: 'x --y' }, root));
  assert.throws(() => editModels({ op: 'effort', id: 'claude:haiku', effort: 'low' }, root), koRe('err.modelNotMine'));
});
