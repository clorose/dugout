// tmux가 없는 기기 (lib/tmux.mjs). tmux가 있는지는 프로세스마다 한 번만 물어서 다른 tmux 테스트와 파일을 나눈다.   node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ko, koRe } from './_ko.mjs';

const tmp = mkdtempSync(join(tmpdir(), 'lycao-notmux-'));
process.env.LYCAO_ROOT = process.env.DUGOUT_ROOT = join(tmp, 'root');
process.env.DUGOUT_TMUX = join(tmp, '없는-tmux');
const { hasTmux, tmuxPanes, startSession, sendText } = await import('../lib/tmux.mjs');
test.after(() => rmSync(tmp, { recursive: true, force: true }));

// [L2·EP·invalid] README: tmux는 없어도 된다 → 칸 목록은 빈 목록이고 던지지 않는다
test('tmux가 없으면 칸 목록은 비어 있다', async () => {
  assert.equal(await hasTmux(), false);
  assert.deepEqual(await tmuxPanes(new Map([[100, { ppid: 1, args: 'claude' }]])), []);
});

// [L2·EP·invalid] ARCHITECTURE: 외부 도구가 필요한 기능은 무엇을 어떻게 설치하는지 알린다
test('tmux가 없으면 띄우기는 설치 방법을 알려 준다', async () => {
  await assert.rejects(startSession({ cli: 'claude', cwd: tmp, text: '안녕' }), e => koRe('err.noTmux').test(e.message) && /brew install tmux/.test(e.message));
});

// [L2·EP·invalid] 없는 tmux로 보내면 성공한 척하지 않는다
test('tmux가 없으면 보내기는 실패한다', async () => {
  await assert.rejects(sendText('%1', '커밋해'));
});
