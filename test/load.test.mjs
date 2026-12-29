// AI가 돌린 것이 내는 소리와 CPU 과부하 감지 (lib/load.mjs). 진짜 프로세스와 소리는 쓰지 않는다.   node --test
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ROOT = mkdtempSync(join(tmpdir(), 'lycao-load-')); process.env.LYCAO_ROOT = ROOT; process.env.DUGOUT_ROOT = ROOT; after(() => rmSync(ROOT, { recursive: true, force: true }));
const L = await import('../lib/load.mjs');
const PW = '/Users/me/Library/Caches/ms-playwright/webkit-1', RUN = '/usr/bin/node /app/debate.mjs --room /Users/me/.lycao/방-1';
const row = (pid, ppid, cpu, args) => `${pid} ${ppid} ${cpu} ${args}`, base = [row(10, 1, 0, '/app/lycao-node /app/ui/server.mjs'), row(20, 10, 1, RUN), row(30, 20, 3, '/usr/local/bin/claude --resume x'), row(90, 1, 40, '/Applications/Music.app/Contents/MacOS/Music')];
const loud = pid => `   pid 408(coreaudiod): [0x1] 00:00:06 PreventUserIdleSystemSleep named: "com.apple.audio.X:output.context.preventuseridlesleep"  \n\tCreated for PID: ${pid}. \n\tResources: audio-out X:output \n`;
const chatOf = ({ room, pid }) => room ? { id: room, title: `제목 ${room}` } : pid === 70 ? { id: 's-7', title: '터미널' } : null;
const tick = (o, now) => L.tickLoad({ chatOf, sound: () => '', ps: () => base.join('\n'), cores: 10, now, ...o });
const wk = [row(40, 30, 0, '/bin/zsh -c node mem.mjs --token abc'), row(41, 40, 5, '/usr/bin/node mem.mjs --token abc'), row(42, 41, 0, `bash ${PW}/pw_run.sh --headless`), row(43, 42, 1, `${PW}/Playwright.app/Contents/MacOS/Playwright`), row(44, 1, 9, `${PW}/com.apple.WebKit.GPU.xpc/Contents/MacOS/GPU`)];

test('소리를 끄고 켠 브라우저는 스피커로 나지 않으므로 알리지 않는다. 명령 글에 그 말이 있는 것만으로는 빼지 않는다', async () => {
  const CR = '/Users/me/Library/Caches/ms-playwright/chromium/headless_shell', kids = off => [row(50, 30, 0, '/bin/zsh -c node shot.mjs --mute-audio x'), row(51, 50, 2, '/usr/bin/node shot.mjs'), row(52, 51, 3, `${CR} --headless${off}`), row(53, 52, 1, `${CR} --type=utility --utility-sub-type=audio.mojom.AudioService`)];
  for (const pid of [52, 53]) { await tick({ ps: () => [...base, ...kids(' --mute-audio --x')].join('\n'), sound: () => loud(pid) }, 500); assert.deepEqual(L.loadNow(500), { now: [], past: [] }); }
  await tick({ ps: () => [...base, ...kids('')].join('\n'), sound: () => loud(53) }, 600); assert.equal(L.loadNow(600).now.length, 1); await tick({}, 700); L.ackLoad();
});

test('소리: AI가 띄운 브라우저의 소리는 부모가 끊겨 있어도 그 채팅의 것으로 바로 잡고, 사용자의 음악은 잡지 않는다. 끝나면 확인할 때까지 남는다', async () => {
  const ps = () => [...base, row(42, 41, 0, `x`), ...wk].join('\n');
  await tick({ ps, sound: () => loud(90) }, 1000); assert.deepEqual(L.loadNow(1000), { now: [], past: [] });
  await tick({ ps, sound: () => loud(44) + loud(90) }, 4000); const [x, ...more] = L.loadNow(4000).now; assert.equal(more.length, 0); assert.deepEqual([x.kind, x.chat, x.title, x.from], ['sound', '방-1', '제목 방-1', 4000]); assert.ok(!JSON.stringify(x).includes('token') && !('tops' in x));
  await tick({ ps, sound: () => loud(44) }, 7000); assert.equal(L.loadNow(7000).now[0].id, x.id);
  await tick({ ps }, 10000); const d = L.loadNow(10000); assert.deepEqual([d.now.length, d.past.length, d.past[0].from, d.past[0].to], [0, 1, 4000, 7000]);
  L.ackLoad(); assert.deepEqual(L.loadNow(10000).past, []);
});
test('CPU: 한 채팅이 돌린 것을 더해 3분의 1을 넘은 채 이어질 때만 알리고, 사용자가 켠 것과 잠깐 튄 것은 알리지 않는다', async () => {
  const hot = [...base, row(50, 30, 0, '/bin/zsh -c test'), row(51, 50, 200, '/usr/bin/node --test'), row(60, 30, 150, '/usr/bin/ffmpeg -i a'), row(95, 1, 900, '/Applications/Game.app/Contents/MacOS/Game')].join('\n'), full = async (ps, at) => { for (let i = 0; i < 3; i++) await tick({ ps: () => ps }, at + i); };
  const cpu = () => L.loadNow(0).now.filter(x => x.kind === 'cpu');
  await full(hot, 100); await full(base.join('\n'), 200); await full(hot, 300); await full(hot, 400); assert.deepEqual(cpu(), []);
  await full(hot, 500); assert.equal(cpu().length, 1); assert.deepEqual([cpu()[0].chat, cpu()[0].what, cpu()[0].share], ['방-1', 'node', 0.35]);
  await full(base.join('\n'), 600); assert.deepEqual(cpu(), []); L.ackLoad();
});
test('부모가 끊긴 채 남은 것은 Claude 세션 표시로 찾는다', async () => {
  const ps = () => [...base, row(70, 1, 500, '/usr/bin/node left.mjs')].join('\n'); for (let i = 0; i < 12; i++) await tick({ ps }, 700 + i);
  assert.deepEqual(L.loadNow(0).now.map(x => [x.chat, x.what]), [['s-7', 'node left.mjs']]); for (let i = 0; i < 3; i++) await tick({}, 800 + i); L.ackLoad();
});
test('끄기: AI와 채널 실행기는 두고 그 아래에서 돌린 것만 끈다. 모르는 번호와 그사이 바뀐 번호는 건드리지 않는다', async () => {
  const ps = () => [...base, ...wk].join('\n'), killed = []; await tick({ ps, sound: () => loud(44) }, 9000); const id = L.loadNow(9000).now[0].id, kill = (p, s) => killed.push(`${p} ${s}`);
  assert.equal(await L.stopLoad('없는 것', { ps, kill, wait: 0 }), false); assert.deepEqual(killed, []);
  await L.stopLoad(id, { ps: () => base.concat(row(40, 1, 0, '/bin/other')).join('\n'), kill, wait: 0 }); assert.deepEqual(killed, []);
  await L.stopLoad(id, { ps, kill, wait: 0 }); assert.deepEqual(killed.filter(x => /TERM/.test(x)).map(x => parseInt(x)).sort(), [40, 41, 42, 43, 44]);
});
