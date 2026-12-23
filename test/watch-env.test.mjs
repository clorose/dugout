// node --watch의 표시가 duggle이 띄우는 AI와 그 명령까지 넘어가지 않는지 (lib/watch-env.mjs).   node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const url = p => new URL(`../${p}`, import.meta.url);

test('node --watch로 켜도 자식 프로세스는 그 표시를 물려받지 않고, 파일이 바뀌면 다시 켜지는 것은 그대로다', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'duggle-watch-')), dep = join(dir, 'dep.mjs'), main = join(dir, 'main.mjs');
  writeFileSync(dep, 'export const v = "하나";');
  writeFileSync(main, `import ${JSON.stringify(url('lib/watch-env.mjs').href)};\nimport { v } from './dep.mjs';\nimport { execFileSync } from 'node:child_process';\nconsole.log(v, execFileSync(process.execPath, ['-p', 'process.env.WATCH_REPORT_DEPENDENCIES ?? "없음"'], { encoding: 'utf8' }).trim());\nsetInterval(() => {}, 1e6);`);
  const p = spawn(process.execPath, ['--watch', main], { stdio: ['ignore', 'pipe', 'inherit'] }); let out = '';
  p.stdout.on('data', d => { out += d; });
  const until = async (word, ms = 15_000) => { for (const end = Date.now() + ms; !out.includes(word);) { if (Date.now() > end) assert.fail(`${word}이(가) 나오지 않음:\n${out}`); await new Promise(r => setTimeout(r, 50)); } };
  try {
    await until('하나 없음');
    await new Promise(r => setTimeout(r, 300));
    writeFileSync(dep, 'export const v = "둘";');
    await until('둘 없음');
  } finally { p.kill(); }
});

test('웹 서버, Discord 봇, 채널 프로세스가 가장 먼저 불러온다', () => {
  for (const f of ['ui/server.mjs', 'discord/bot.mjs', 'debate.mjs']) assert.match(readFileSync(url(f), 'utf8').match(/^import .*$/m)[0], /watch-env\.mjs'/, f);
});
