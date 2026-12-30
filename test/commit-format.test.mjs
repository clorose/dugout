// 사용자가 정한 커밋 형식을 저장하고 읽는다 (lib/commit-format.mjs). AI에게 알리는 것은 test/pull-talk.test.mjs   node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'lycao-format-'))), home = join(tmp, 'home'), root = join(tmp, 'root'); mkdirSync(join(home, 'dot'), { recursive: true });
Object.assign(process.env, { HOME: home, LYCAO_ROOT: root, DUGOUT_ROOT: root, GIT_CONFIG_GLOBAL: join(home, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1' });
const { commitFormat, formatView, loadFormat, setFormat, FORMAT_MAX } = await import('../lib/commit-format.mjs');
test.after(() => rmSync(tmp, { recursive: true, force: true }));
const put = (f, s) => { writeFileSync(join(home, f), s); return `~/${f}`; };

test('정하지 않았으면 없음이고, 파일은 심링크의 원본을 쓸 때마다 읽는다', () => {
  assert.equal(commitFormat(), ''); assert.equal(formatView().mode, 'off');
  put('dot/real.txt', '# <A>: <제목>\n'); symlinkSync(join(home, 'dot/real.txt'), join(home, 'link.txt')); writeFileSync(join(home, 'gitconfig'), '[commit]\n\ttemplate = ~/link.txt\n');
  assert.deepEqual([formatView().path, formatView().mode], ['~/link.txt', 'off']); // git에 정해 둔 경로를 채워 두기만 한다
  const v = setFormat({ mode: 'file', path: '~/link.txt' }); assert.deepEqual([v.body, v.real, v.error], ['# <A>: <제목>\n', '~/dot/real.txt', '']); assert.equal(commitFormat(), '# <A>: <제목>');
  put('dot/real.txt', '# <B>\n'); assert.equal(commitFormat(), '# <B>');
  rmSync(join(home, 'dot/real.txt')); assert.equal(commitFormat(), ''); assert.ok(formatView().error); assert.equal(formatView().mode, 'file');
});

test('직접 입력과 없음을 오가도 적어 둔 것이 남는다', () => {
  setFormat({ mode: 'text', text: ' <C>: <제목> \n' }); assert.equal(commitFormat(), '<C>: <제목>');
  setFormat({ mode: 'off' }); assert.equal(commitFormat(), ''); assert.deepEqual(loadFormat(), { mode: 'off', path: '~/link.txt', text: '<C>: <제목>' });
  setFormat({ mode: 'text' }); assert.equal(commitFormat(), '<C>: <제목>');
});

test('쓸 수 없는 것은 저장하지 않고 앞의 설정을 지킨다. 저장한 뒤 비밀값이 들어온 파일도 주지 않는다', () => {
  const key = `password=${'x1'.repeat(8)}`, was = loadFormat(); mkdirSync(join(home, 'folder'));
  for (const b of [null, {}, { mode: 'x' }, { mode: 'file', path: '' }, { mode: 'file', path: 'a.txt' }, { mode: 'file', path: '~/none.txt' }, { mode: 'file', path: '~/folder' }, { mode: 'file', path: put('empty.txt', ' \n') }, { mode: 'file', path: put('bin.txt', 'a\0b') },
    { mode: 'file', path: put('long.txt', 'a'.repeat(FORMAT_MAX + 1)) }, { mode: 'file', path: put('huge.txt', 'a'.repeat(FORMAT_MAX * 5)) }, { mode: 'file', path: put('key.txt', key) }, { mode: 'text', text: key }, { mode: 'text', text: 'a'.repeat(FORMAT_MAX + 1) }]) { assert.throws(() => setFormat(b), JSON.stringify(b)?.slice(0, 60)); assert.deepEqual(loadFormat(), was); }
  setFormat({ mode: 'file', path: put('ok.txt', '<D>') }); put('ok.txt', key); assert.equal(commitFormat(), ''); assert.equal(formatView().body, '');
  assert.ok(!existsSync(join(root, 'commit-format.json.tmp')));
});
