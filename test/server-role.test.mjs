// 서버를 켜는 명령이 무엇을 켜는지(화면 · 백엔드 · 백엔드 + 화면), 돌리면 끝나는 명령인지.   node --test
// 임시 폴더의 파일만 읽는다. 아무것도 실행하지 않는다
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { roleOf, runsOnce } from '../lib/server-role.mjs';

const tmp = mkdtempSync(join(tmpdir(), 'dugout-role-'));
test.after(() => rmSync(tmp, { recursive: true, force: true }));
const write = (dir, files) => { for (const [f, text] of Object.entries(files)) { mkdirSync(join(dir, f, '..'), { recursive: true }); writeFileSync(join(dir, f), text); } return dir; };

// 화면(vite)과 백엔드가 같이 있는 레포
const d = write(join(tmp, 'roles'), {
  'server/main.ts': "import { createServer } from 'node:http'; import { createReadStream } from 'node:fs';\nconst port = Number(process.env.PORT ?? 4000), distDir = join(root, 'dist');\nconst server = createServer((q, r) => createReadStream(distDir).pipe(r)); server.listen(port);",
  'server/api.js': "import express from 'express'; const app = express(); app.listen(8787);",
  'server/bot.mjs': "// createServer().listen(1)\nsetInterval(() => {}, 1000);",
  'server/pages.mjs': "import express from 'express'; const app = express();\napp.get('/', (q, r) => r.sendFile('index.html')); app.listen(3400);",
  'server/start.mjs': "import './app.js';\nconsole.log('started');",
  'server/app.js': "import Fastify from 'fastify'; const app = fastify({ logger: true }); app.listen({ port: 3003 });",
  'server/selfcheck.mjs': "import { createServer } from 'node:http';\nconst s = createServer(() => {}); s.listen(0); await fetch('http://127.0.0.1:' + s.address().port); s.close();",
  'vite.config.ts': 'export default { server: { port: 5180 } }',
});
mkdirSync(join(d, 'web'));
const s = { build: 'tsc -b && vite build', host: 'pnpm build && node server/main.ts', 'dev:server': 'node --watch server/main.ts', dev: 'vite', loop: 'pnpm loop', lint: 'eslint .' };
const all = () => [{ dir: join(d, 'web'), name: 'web', scripts: { dev: 'next dev', build: 'next build' } }];
const say = (l, others, dir = d) => { const r = roleOf(l, dir, s, others); return r && [r.role, r.tag, r.port]; };
// vite 설정이 없는 레포, 미리보기 포트만 정한 레포
const plain = write(join(tmp, 'plain'), { 'index.html': '<!doctype html>' });
const preview = write(join(tmp, 'preview'), { 'vite.config.mjs': 'export default { preview: { port: 4999 } }' });

// ---------- 무엇을 켜는가 ----------
// [DT] 명령과 켜는 파일을 읽어 정한다 → [역할, 태그, 포트]
for (const [name, line, want, others] of [
  ['빌드한 뒤 dist를 내주는 서버는 백엔드 + 화면', s.host, ['백엔드 + 화면', '', 4000]],
  ['같은 서버를 --watch로 켜면 빌드해 둔 화면은 예전 것이라 백엔드', s['dev:server'], ['백엔드', '개발용', 4000]],
  ['PORT= 로 준 포트가 파일에 적힌 포트보다 먼저', 'PORT=9000 node server/api.js', ['백엔드', '', 9000]],
  ['vite는 화면이고 포트는 vite 설정에서', 'vite', ['화면', '개발용', 5180]],
  ['vite preview는 빌드 미리보기', 'vite preview', ['화면', '빌드 미리보기', 4173]],
  ['떠 있는 프로세스로 보이는 vite(node …/vite.js --port)', '/usr/bin/node /x/node_modules/vite/bin/vite.js --port 5200', ['화면', '개발용', 5200]],
  ['node로 직접 켠 vite', 'node node_modules/vite/bin/vite.js', ['화면', '개발용', 5180]],
  ['다른 패키지의 스크립트를 켜 주는 명령은 그 스크립트를 따라간다', 'pnpm --filter web dev', ['화면', '개발용', 3000], all],
]) test(`역할: ${name}`, () => assert.deepEqual(say(line, others), want));

// [L3·Neg] 모르면 지어내지 않는다 (null이면 화면에는 원래 이름이 나온다)
for (const [name, line] of [
  ['서버를 열지 않는 프로그램 (주석 속 코드는 코드가 아니다)', 'node server/bot.mjs'],
  ['없는 파일', 'node 없는파일.js'],
  ['&로 여럿을 한꺼번에 켜는 명령', 'vite & node server/main.ts'],
  ['빈 명령', ''],
]) test(`역할을 모르는 것: ${name}`, () => assert.equal(say(line), null, line));

// [DT] [Assumption] 대표 칸. 규칙의 근거는 lib/server-role.mjs의 표와 주석뿐이다
for (const [name, line, want, dir] of [
  ['next dev는 개발용 화면 3000', 'next dev', ['화면', '개발용', 3000]],
  ['next start는 태그 없는 화면', 'next start', ['화면', '', 3000]],
  ['-p 로 준 포트', 'next dev -p 3100', ['화면', '개발용', 3100]],
  ['--port= 로 준 포트', 'vite --port=5300', ['화면', '개발용', 5300]],
  ['cross-env와 환경 변수를 앞에 붙인 명령', 'cross-env NODE_ENV=development vite', ['화면', '개발용', 5180]],
  ['pnpm exec로 켠 도구', 'pnpm exec vite', ['화면', '개발용', 5180]],
  ['npx serve는 고치면서 보는 화면이 아니다', 'npx serve dist', ['화면', '', 3000]],
  ['같은 package.json의 다른 스크립트(pnpm dev)는 그 내용을 따라간다', 'pnpm dev', ['화면', '개발용', 5180]],
  ['pnpm run 으로 부른 스크립트도 따라간다', 'pnpm run host', ['백엔드 + 화면', '', 4000]],
  ['listen에 적은 포트', 'node server/api.js', ['백엔드', '', 8787]],
  ['nodemon으로 켜면 개발용', 'nodemon server/api.js', ['백엔드', '개발용', 8787]],
  ['html을 내주는 서버는 백엔드 + 화면', 'node server/pages.mjs', ['백엔드 + 화면', '', 3400]],
  ['켜는 파일이 불러오는 파일이 서버를 열어도 백엔드', 'node server/start.mjs', ['백엔드', '', 3003]],
  ['출력을 합치는 2>&1은 한꺼번에 켜는 &가 아니다', 'node server/api.js 2>&1', ['백엔드', '', 8787]],
  ['vite 설정이 없으면 기본 포트 5173', 'vite', ['화면', '개발용', 5173], plain],
  ['vite 설정의 미리보기 포트', 'vite preview', ['화면', '빌드 미리보기', 4999], preview],
]) test(`역할: ${name}`, () => assert.deepEqual(say(line, undefined, dir ?? d), want));

test('열었다가 할 일을 하고 닫는 점검용 서버는 서버로 치지 않는다', () => {
  // [L3·Neg] [Assumption]
  assert.equal(say('node server/selfcheck.mjs'), null);
});
test('화면은 포트가 차 있으면 스스로 옮기는 것으로, 백엔드는 옮기지 못하는 것으로 본다', () => {
  // [L1·EP] README: 백엔드가 쓸 포트를 다른 프로그램이 쓰고 있으면 "4000번 사용 중"이라고 나온다 → 그 표시는 백엔드에만 붙는다
  assert.equal(roleOf('vite', d, s).moves, true);
  assert.equal(roleOf('node server/api.js', d, s).moves, false);
});
test('자기 자신을 부르는 스크립트를 만나도 멈추지 않고 모르는 것으로 끝낸다', () => {
  // [L2·BV] 끝없이 따라가지 않는다 (loop: "pnpm loop")
  assert.equal(say('pnpm loop'), null);
  assert.equal(runsOnce('pnpm loop', d, s), false);
});

// ---------- 돌리면 끝나는 명령 ----------
// [L1·EP] README: build, lint, test처럼 돌리면 끝나는 명령은 [+]에 나오지 않는다
for (const [name, line, others] of [
  ['타입 검사 뒤 빌드', s.build],
  ['린트', 'eslint .'],
  ['테스트 한 번', 'vitest run'],
  ['끝나는 스크립트를 부르는 명령 (pnpm build)', 'pnpm build'],
  ['파일을 만든 뒤 빌드', 'node gen.mjs && vite build'],
  ['모든 패키지를 빌드', 'pnpm -r build', all],
]) test(`돌리면 끝나는 명령: ${name}`, () => assert.ok(runsOnce(line, d, s, others), line));

// [L3·Neg] 켜 두는 명령은 끝나는 명령이 아니다
for (const [name, line] of [
  ['빌드한 뒤 서버를 켜는 명령', s.host],
  ['화면', 'vite'],
  ['포트를 열지 않고 계속 도는 프로그램', 'node server/bot.mjs'],
  ['--watch로 켜 두는 타입 검사', 'tsc --watch'],
]) test(`끝나지 않는 명령: ${name}`, () => assert.ok(!runsOnce(line, d, s), line));

// [DT] [Assumption] 대표 칸
for (const [name, line, want] of [
  ['여러 끝나는 명령을 &&로 이은 것', 'eslint . && prettier --check .', true],
  ['node --test', 'node --test test/', true],
  ['next build', 'next build', true],
  ['따옴표 속 &&는 명령을 나누지 않는다', 'echo "lint && build 끝"', true],
  ['같은 package.json의 끝나는 스크립트(pnpm lint)', 'pnpm lint', true],
  ['마지막이 화면이면 끝나지 않는다', 'tsc -b && vite', false],
  ['빌드 뒤 미리보기를 켜는 명령', 'vite build && vite preview', false],
  ['--ui로 켜 두는 테스트', 'vitest --ui', false],
  ['--serve로 켜 두는 빌드 도구', 'esbuild src/app.ts --serve', false],
  ['화면을 켜는 스크립트를 부르는 명령 (pnpm dev)', 'pnpm dev', false],
  ['모르는 도구는 끝난다고 보지 않는다', 'my-daemon start', false],
  ['&로 여럿을 켜는 명령', 'vite & node server/main.ts', false],
]) test(`${want ? '돌리면 끝나는 명령' : '끝나지 않는 명령'}: ${name}`, () => assert.equal(runsOnce(line, d, s), want, line));
