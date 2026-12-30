// 답 속 음성·영상: 누를 때만 불러오고, 다시 그려도 이어지고, 오래 안 보거나 많으면 내린다 (ui/app/media.js). 영상은 화면을 녹화해 만든다
import { test, expect } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launch, gotoApp, watchErrors, overflowX } from './_server.mjs';
import { keepVisuals, readyVisuals } from '../lib/visuals.mjs';
import { ko, koRe } from '../test/_ko.mjs';

// 소리는 무음(wav)이다. 시험이 스피커로 소리를 내면 안 된다. 영상은 브라우저가 canvas를 녹화해 만든다
const wav = (sec = 3) => { const n = 8000 * sec, b = Buffer.alloc(44 + n, 128); b.write('RIFF', 0); b.writeUInt32LE(36 + n, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(8000, 24); b.writeUInt32LE(8000, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34); b.write('data', 36); b.writeUInt32LE(n, 40); return b; };
const record = page => page.evaluate(() => new Promise(done => { const c = document.createElement('canvas'); c.width = 320; c.height = 180; const x = c.getContext('2d'), r = new MediaRecorder(c.captureStream(20), { mimeType: 'video/webm' }), l = []; r.ondataavailable = e => l.push(e.data); r.onstop = async () => done([...new Uint8Array(await new Blob(l).arrayBuffer())]); r.start(); let i = 0; const t = setInterval(() => { x.fillStyle = `hsl(${i * 9} 80% 50%)`; x.fillRect(0, 0, 320, 180); if (++i > 40) { clearInterval(t); r.stop(); } }, 50); }));
const LONG = Array.from({ length: 60 }, (_, i) => `줄 ${i}`).join('\n\n');

for (const width of [1440, 390]) test(`${width}px: 누를 때 불러와 재생하고, 오래 안 본 것과 상한을 넘은 것만 내리며, 보던 위치부터 이어진다`, async ({ page }) => {
  await page.goto('about:blank'); const film = Buffer.from(await record(page)), errors = watchErrors(page), app = await launch({ projects: ['alpha-web'], seed: a => {
    const cwd = a.proj('alpha-web'), room = join(a.root, 'room-med'); mkdirSync(room, { recursive: true }); const d = readyVisuals(room), ts = Date.now() - 6e4;
    writeFileSync(join(d, 'say.wav'), wav()); for (const n of [1, 2, 3]) writeFileSync(join(d, `v${n}.webm`), Buffer.concat([film, Buffer.alloc(n)])); writeFileSync(join(d, 'p.html'), '<div id="box" style="height:260px">표</div>');
    const text = `소리와 영상입니다.\n\n![안내 음성](say.wav)\n\n![첫 영상](v1.webm)\n\n![둘째](v2.webm)\n\n![셋째](v3.webm)\n\n![표](p.html)\n\n![없는 것](none.mp4)\n\n${LONG}`;
    a.seedRoom('room-med', { title: '재생', cwd, seen: Date.now(), history: [{ kind: 'user', ts, text: '들려줘' }, { kind: 'ai', id: 'claude', label: 'Claude', turn: 1, ts: ts + 1000, text, vis: keepVisuals(room, text, { cwd }) }] });
  } });
  try {
    const got = []; page.on('request', r => { if (/\/shown\/.*\.(wav|webm)/.test(r.url())) got.push(r.url()); });
    await page.setViewportSize({ width, height: 900 }); await gotoApp(page, app); await page.evaluate(() => open('room-med')); const top = () => page.evaluate(() => { $('#log').scrollTop = 0; $('#log').dispatchEvent(new Event('scroll')); });
    const meds = page.locator('#log .med'), film1 = page.locator('#log .med', { hasText: '첫 영상' }), v1 = film1.locator('video'), paused = l => l.evaluate(x => x.paused);
    await expect(meds).toHaveCount(4); await top(); await page.waitForTimeout(300); expect(got).toEqual([]); await expect(page.locator('#log .visno')).toHaveText(`없는 것 · ${ko('vis.gone')}`); await page.screenshot({ path: test.info().outputPath('before.png') });
    // 소리와 영상 재생
    await page.getByRole('button', { name: ko('vis.play', { name: '안내 음성' }) }).click(); const say = page.locator('#log audio'); await expect.poll(() => say.evaluate(x => x.currentTime)).toBeGreaterThan(0.1);
    await film1.getByRole('button', { name: ko('vis.play', { name: '첫 영상' }) }).click(); await expect.poll(() => v1.evaluate(x => x.currentTime)).toBeGreaterThan(0.2); expect(await overflowX(page)).toBe(0); await page.screenshot({ path: test.info().outputPath('play.png') });
    // 다시 그려도 같은 재생기가 이어진다: 그대로 둘 때와, 그 덩어리가 새로 그려질 때
    await v1.evaluate(x => { x.loop = true; x.mine = 1; }); await page.evaluate(() => applyView(lastView)); expect(await v1.evaluate(x => x.mine)).toBe(1);
    await page.evaluate(() => { $('#log').parts = []; drawLog(lastView); }); await expect.poll(() => v1.evaluate(x => [x.mine, x.paused])).toEqual([1, false]);
    // 재생 중이면 오래 안 봐도 두고, 멈춘 뒤에는 내린다. 높이는 그대로다
    const bottom = () => page.evaluate(() => { $('#log').scrollTop = $('#log').scrollHeight; }), idle = ms => page.evaluate(x => { MEDIA.idle = x; trim(); }, ms);
    if (width > 720) { await page.evaluate(() => document.querySelector('#log .vis iframe').scrollIntoView()); await expect(page.frameLocator('#log .vis iframe').locator('#box')).toHaveText('표'); await page.waitForTimeout(150); }
    await say.evaluate(x => x.pause()); await bottom(); await page.waitForTimeout(200); await idle(0); await expect(v1).toHaveCount(1); await expect(say).toHaveCount(0); expect(await paused(v1)).toBe(false);
    await v1.evaluate(x => { x.pause(); x.currentTime = 0.6; }); await page.waitForTimeout(150); const h = await film1.evaluate(x => x.offsetHeight), full = await page.evaluate(() => [$('#log').scrollTop, $('#log').scrollHeight]);
    await expect(page.locator('#log .visoff')).toHaveCount(width > 720 ? 1 : 0); await idle(0); await expect(v1).toHaveCount(0); expect(await film1.evaluate(x => x.offsetHeight)).toBe(h); expect(await page.evaluate(() => [$('#log').scrollTop, $('#log').scrollHeight])).toEqual(full);
    // 다시 보면 HTML은 저절로, 영상은 누르면 보던 위치부터
    await idle(18e5); await top(); if (width > 720) { await page.evaluate(() => document.querySelector('.visoff')?.scrollIntoView()); await expect(page.frameLocator('#log .vis iframe').locator('#box')).toHaveText('표'); await expect(page.locator('#log .visoff')).toHaveCount(0); }
    await film1.locator('[data-medplay]').click(); await v1.evaluate(x => { x.loop = true; }); await expect.poll(() => v1.evaluate(x => x.currentTime)).toBeGreaterThan(0.59); await v1.evaluate(x => x.pause());
    // 상한: 화면 밖의 가장 오래된 것부터
    await page.evaluate(() => { MEDIA.video = 2; }); for (const n of ['둘째', '셋째']) { await page.locator('#log .med', { hasText: n }).locator('[data-medplay]').click(); await page.waitForTimeout(150); await page.locator('#log .med', { hasText: n }).locator('video').evaluate(x => x.pause()); }
    await bottom(); await expect(page.locator('#log video')).toHaveCount(2); await expect(v1).toHaveCount(0);
    // 다른 채팅으로 가면 내린다
    await page.evaluate(() => { $('#log').parts = []; $('#log').replaceChildren(); }); await expect.poll(() => page.evaluate(() => LOADED.size)).toBe(0);
    expect(errors.filter(e => !/404/.test(e))).toEqual([]);
  } finally { await app.stop(); }
});

for (const width of [1440, 390]) test(`${width}px: 재생을 모르던 버전이 적은 답도 파일이 남아 있으면 재생하고 그림을 띄운다`, async ({ page }) => {
  const errors = watchErrors(page), app = await launch({ projects: ['alpha-web'], seed: a => {
    const cwd = a.proj('alpha-web'), room = join(a.root, 'room-old'); mkdirSync(room, { recursive: true }); const d = readyVisuals(room), ts = Date.now() - 6e4;
    writeFileSync(join(d, 'gun.wav'), wav()); writeFileSync(join(d, 'p.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="40"><rect width="80" height="40"/></svg>');
    a.seedRoom('room-old', { title: '예전 답', cwd, seen: Date.now(), history: [{ kind: 'user', ts, text: '들려줘' }, { kind: 'ai', id: 'claude', label: 'Claude', turn: 1, ts: ts + 1000, text: '소리입니다.\n\n![권총 (세 발)](gun.wav)\n\n![그림](p.svg)', vis: keepVisuals(room, '![그림](p.svg)', { cwd }) }] });
  } });
  try {
    await page.setViewportSize({ width, height: 900 }); await gotoApp(page, app); await page.evaluate(() => open('room-old')); const log = page.locator('#log');
    await page.getByRole('button', { name: ko('vis.play', { name: '권총 (세 발)' }) }).click(); await expect.poll(() => log.locator('audio').evaluate(x => x.currentTime)).toBeGreaterThan(0.1);
    await expect(log).not.toContainText('gun.wav'); expect(await overflowX(page)).toBe(0); await page.screenshot({ path: test.info().outputPath('old.png') }); expect(errors).toEqual([]);
  } finally { await app.stop(); }
});
