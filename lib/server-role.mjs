// 이 명령이 무엇을 켜는가: 화면 · 백엔드 · 백엔드 + 화면. 스크립트 이름(host, dev:server)은 레포마다 달라서 보지 않고, 명령과 그 명령이 켜는 파일을 읽어 정한다.
// 정해 둔 규칙만 쓴다 (AI를 부르지 않는다). 모르면 null이고, 화면에는 원래 이름이 나온다
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, resolve, dirname, basename } from 'node:path';

const has = (a, ...xs) => a.some(x => xs.includes(x) || xs.some(y => x.startsWith(`${y}=`)));
// 따옴표 밖의 && || ; 에서 나눈다. 한꺼번에 여럿을 켜는 &는 한 가지로 부를 수 없어 null
function split(line) {
  const out = []; let cur = '', quote = '';
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) { if (c === quote) quote = ''; cur += c; continue; }
    if (c === '"' || c === "'") { quote = c; cur += c; continue; }
    if (c === ';' || line.startsWith('&&', i) || line.startsWith('||', i)) { out.push(cur); cur = ''; if (c !== ';') i++; continue; }
    if (c === '&' && line[i - 1] !== '>' && line[i + 1] !== '>') return null;
    cur += c;
  }
  return [...out, cur].map(s => s.trim()).filter(Boolean);
}
const words = s => (s.match(/(?:[^\s"']|"[^"]*"|'[^']*')+/g) ?? []).map(w => w.replace(/^(["'])(.*)\1$/, '$2'));

// 화면을 띄우는 도구 → 기본 포트. 하위 명령이 없으면 ''
const SCREEN = {
  vite: { '': 5173, dev: 5173, serve: 5173, preview: 4173 }, next: { dev: 3000, start: 3000 }, nuxt: { dev: 3000, preview: 3000 }, nuxi: { dev: 3000, preview: 3000 }, astro: { dev: 4321, preview: 4321 },
  'react-scripts': { start: 3000 }, ng: { serve: 4200 }, webpack: { serve: 8080 }, 'webpack-dev-server': { '': 8080 }, parcel: { '': 1234, serve: 1234 }, 'vue-cli-service': { serve: 8080 },
  'react-router': { dev: 5173 }, 'react-router-serve': { '': 3000 }, remix: { 'vite:dev': 5173, dev: 3000 }, storybook: { dev: 6006 }, serve: { '': 3000 }, 'http-server': { '': 8080 },
};
// 돌리면 끝나는 도구. true면 무엇을 시키든, 목록이면 그 하위 명령만
const ONCE = {
  eslint: true, prettier: true, stylelint: true, biome: true, oxlint: true, knip: true, tsup: true, rollup: true, esbuild: true, tsc: true, 'vue-tsc': true, 'svelte-check': true, jest: true, vitest: true, mocha: true, ava: true, c8: true,
  rm: true, rimraf: true, cp: true, mv: true, mkdir: true, echo: true, husky: true, 'gh-pages': true, changeset: true, 'lint-staged': true, 'size-limit': true,
  vite: ['build', 'optimize'], next: ['build', 'lint', 'export', 'typegen'], nuxt: ['build', 'generate', 'prepare'], nuxi: ['build', 'generate', 'prepare'], astro: ['build', 'check', 'sync'], 'react-scripts': ['build', 'test'], ng: ['build', 'test', 'lint'],
  webpack: ['', 'build'], parcel: ['build'], 'vue-cli-service': ['build', 'lint'], 'react-router': ['build', 'typegen'], remix: ['build', 'vite:build'], storybook: ['build'], playwright: ['test', 'install'], cypress: ['run'], prisma: ['generate', 'migrate', 'db', 'format'], 'drizzle-kit': ['generate', 'migrate', 'push'],
};
const PM = /^(pnpm|npm|yarn|bun)$/, RUNTIME = /^(node|tsx|ts-node|nodemon|bun|deno)$/;

// 명령 한 토막 → { once } | { screen, dev, preview, port } | { file, dev, port } | { line: 다른 스크립트 } | null
//   ctx: { dir, pkg: scripts, all: () => 레포의 [{ dir, name, scripts }] }
function one(seg, ctx) {
  const { pkg } = ctx;
  let w = words(seg), port = null;
  for (;;) {
    const env = w[0]?.match(/^(\w+)=(.*)$/);
    if (env) { if (env[1] === 'PORT') port = Number(env[2]) || null; w = w.slice(1); }
    else if (['cross-env', 'npx', 'bunx', 'exec', 'env'].includes(w[0])) w = w.slice(1);
    else if (PM.test(w[0]) && ['exec', 'dlx', 'x'].includes(w[1])) w = w.slice(w[2] === '--' ? 3 : 2);
    else break;
  }
  if (!w.length) return null;
  let tool = basename(w[0]), a = w.slice(1);
  if (tool === 'next-server') return { screen: true, port };
  // 떠 있는 프로세스는 node …/node_modules/vite/bin/vite.js 로 보인다
  if (RUNTIME.test(tool)) {
    const i = a.findIndex(x => !x.startsWith('-')), m = a[i]?.match(/(?:^|.*\/)node_modules\/(?:\.bin\/([^/]+)|((?:@[^/]+\/)?[^/]+))/);
    if (m) { tool = (m[1] ?? m[2]).replace(/\.[cm]?js$/, ''); a = a.slice(i + 1); }
  }
  const p = a.join(' ').match(/(?:^|\s)(?:--port|-p)(?:=|\s+)(\d+)/); if (p) port = Number(p[1]);
  if (PM.test(tool) && !(tool === 'bun' && /\.[cm]?[jt]sx?$/.test(a.find(x => !x.startsWith('-') && x !== 'run') ?? ''))) {
    if (a[0]?.startsWith('-')) return others(a, ctx);
    const name = a[0] === 'run' ? a[1] : a[0];
    if (typeof pkg[name] === 'string') return { to: [{ line: pkg[name], ctx }], port };
    return ['install', 'i', 'ci', 'test', 'audit'].includes(name) ? { once: true } : null;
  }
  if (['run-p', 'run-s', 'npm-run-all'].includes(tool)) { const to = a.filter(x => !x.startsWith('-')).map(x => pkg[x.split(' ')[0]]); return to.length && to.every(x => typeof x === 'string') ? { to: to.map(line => ({ line, ctx })), port } : null; }
  const sub = a[0] && !a[0].startsWith('-') ? a[0] : '', scr = SCREEN[tool], watch = has(a, '--watch', '-w');
  // vite ./web 처럼 하위 명령이 아니라 폴더를 준 것은 하위 명령이 없는 것으로 본다
  const key = scr && (sub in scr ? sub : '' in scr && !(Array.isArray(ONCE[tool]) && ONCE[tool].includes(sub)) ? '' : null);
  if (scr && key != null) return { screen: true, tool, dev: !['preview', 'start'].includes(key) && !['serve', 'http-server', 'react-router-serve'].includes(tool), preview: key === 'preview', port: port ?? null, base: scr[key] };
  if (tool === 'react-scripts' && sub === 'start') return { screen: true, tool, dev: true, port, base: 3000 };
  const once = ONCE[tool]; if (once && (once === true || once.includes(sub))) return watch || has(a, '--serve', '--servedir', '--ui') ? null : { once: true };
  if (!RUNTIME.test(tool)) return null;
  if (a.includes('--test')) return { once: true };
  return { files: a.filter(x => !x.startsWith('-')), dev: tool === 'nodemon' || a.includes('watch') || a.some(x => /^--(watch|hot)/.test(x)), port };
}
// 다른 패키지의 스크립트: pnpm -C apps/web dev, pnpm --filter web dev, pnpm -r build
function others(a, ctx) {
  let to = null, name = null; const want = [];
  for (let i = 0; i < a.length; i++) {
    const m = a[i].match(/^(-C|--dir|--prefix|--cwd|--filter|-F|--workspace|-w)(?:=(.+))?$/);
    if (m) { const v = m[2] ?? a[++i]; if (/^(-C|--dir|--prefix|--cwd)$/.test(m[1])) to = ctx.all().filter(p => p.dir === resolve(ctx.dir, v ?? '')); else want.push(v); }
    else if (!a[i].startsWith('-') && a[i] !== 'run') { name = a[i]; break; }
  }
  to ??= ctx.all().filter(p => want.length ? want.includes(p.name) : a.some(x => /^(-r|--recursive|--workspaces)$/.test(x)));
  to = to.filter(p => typeof p.scripts[name] === 'string' && !(p.dir === ctx.dir && p.scripts === ctx.pkg));
  return to.length ? { to: to.map(p => ({ line: p.scripts[name], ctx: { ...ctx, dir: p.dir, pkg: p.scripts } })) } : null;
}
function parts(line, ctx, depth = 0) {
  const segs = split(line); if (!segs) return [null];
  return segs.flatMap(s => {
    const r = one(s, ctx); if (!r?.to) return [r && { ...r, dir: ctx.dir }]; if (depth > 4) return [null];
    const v = r.to.map(t => parts(t.line, t.ctx, depth + 1));
    if (v.length > 1) return [v.every(ends) ? { once: true } : null]; // 여럿을 한꺼번에 켜면 한 가지로 부를 수 없다
    return v[0].map(x => x && r.port ? { ...x, port: r.port } : x);
  });
}
const ends = v => !!v.at(-1)?.once && !v.some(x => x?.screen);
const ctxOf = (dir, pkg, all) => ({ dir, pkg, all });
// 돌리면 끝나는 명령인가 (build, lint …). 마지막이 끝나는 명령이면 앞의 것도 끝나야 거기까지 온다. 켜는 파일은 읽지 않는다
export const runsOnce = (line, dir, pkg = {}, all = () => []) => ends(parts(line, ctxOf(dir, pkg, all)));

// ---------- 켜는 파일 읽기 ----------
const EXT = ['', '.ts', '.mts', '.js', '.mjs', '.cjs', '.tsx', '/index.ts', '/index.js', '/index.mjs'];
const isFile = f => { try { return statSync(f).isFile(); } catch { return false; } };
const found = (dir, name) => EXT.map(e => resolve(dir, name) + e).find(f => /\.[cm]?[jt]sx?$/.test(f) && isFile(f));
const code = f => { try { return statSync(f).size > 1 << 20 ? '' : readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[\s;{}(),])\/\/.*$/gm, '$1'); } catch { return ''; } };
const OPENS = /\bcreateS(?:ecureS)?erver\s*\(|\bexpress\s*\(\s*\)|\bfastify\s*\(|\bnew\s+(?:Hono|Koa|Elysia)\b|\b(?:Bun|Deno)\.serve\s*\(/i;
const LISTENS = /\.listen\s*\(|\b(?:Bun|Deno)\.serve\s*\(|\bserve\s*\(/;
const SENDS = /\bcreateReadStream\b|\breadFile(?:Sync)?\b|\bexpress\.static\b|\bserveStatic\b|\bsirv\s*\(|\bfastifyStatic\b|\bBun\.file\b|\bsendFile\b/;
const memo = new Map();
// 켜는 파일과 거기서 바로 불러오는 파일까지만 본다
function readEntry(file) {
  const m = memo.get(file); if (m && Date.now() - m.at < 10_000) return m.v;
  const top = code(file), near = [...top.matchAll(/(?:\bfrom|\bimport|\brequire\s*\()\s*\(?\s*['"](\.{1,2}\/[^'"]+)['"]/g)].slice(0, 40).map(x => found(dirname(file), x[1])).filter(Boolean).map(code);
  // 켜는 파일이 서버를 열지 않으면, 불러오는 파일 중 서버를 여는 것을 본다
  const t = [top, ...near].find(x => OPENS.test(x) && LISTENS.test(x)) ?? (OPENS.test(near.join('\n')) && LISTENS.test(top) ? `${top}\n${near.filter(x => OPENS.test(x)).join('\n')}` : null);
  // 열었다가 할 일을 하고 닫는 것은 점검용이지 서버가 아니다
  const brief = t && !/process\.on/.test(top) && (/\.listen\s*\(\s*0\b/.test(t) && /\.close\s*\(/.test(t) || /\bawait\s+\w+\??\.close\s*\(/.test(top));
  const n = t?.match(/\bPORT\b['"\])]*\s*(?:\?\?|\|\|)\s*['"]?(\d{2,5})/) ?? t?.match(/\.listen\s*\(\s*(\d{2,5})/) ?? t?.match(/\bport\s*[:=]\s*(\d{2,5})/i);
  const v = t == null || brief ? null : { port: n ? Number(n[1]) : null, dist: SENDS.test(t) && /['"`](?:[^'"`\s]*\/)?(?:dist|build|out)(?:\/[^'"`\s]*)?['"`]/.test(t), html: SENDS.test(t) && /\.html['"`]/.test(t) };
  memo.set(file, { at: Date.now(), v }); return v;
}
function vitePort(dir, preview) {
  const f = ['ts', 'mts', 'js', 'mjs'].map(e => join(dir, `vite.config.${e}`)).find(existsSync), t = f ? code(f) : '';
  const m = t.match(new RegExp(`\\b${preview ? 'preview' : 'server'}\\s*:\\s*\\{[^{}]*?\\bport\\s*:\\s*(\\d+)`)); if (m) return Number(m[1]);
  return /\bport\b/.test(t) && !preview ? null : preview ? 4173 : 5173; // 포트를 정하긴 했는데 숫자를 못 읽으면 모르는 것으로 둔다
}

// → { role: '화면' | '백엔드' | '백엔드 + 화면', tag: '개발용' | '빌드 미리보기' | '', port, moves } | null.   moves: 포트가 차 있으면 스스로 옮긴다
export function roleOf(line, dir, pkg = {}, all = () => []) {
  for (const x of parts(String(line ?? ''), ctxOf(dir, pkg, all))) {
    if (x?.screen) return { role: '화면', tag: x.preview ? '빌드 미리보기' : x.dev ? '개발용' : '', port: x.port ?? (x.tool === 'vite' ? vitePort(x.dir, x.preview) : x.base ?? null), moves: true };
    const file = x?.files?.map(f => found(x.dir, f)).find(Boolean), e = file && readEntry(file); if (!e) continue;
    // 고치면서 켜 둘 때(--watch) 빌드해 둔 화면은 예전 것이라 화면으로 치지 않는다
    return { role: (e.dist ? !x.dev : e.html) ? '백엔드 + 화면' : '백엔드', tag: x.dev ? '개발용' : '', port: x.port ?? e.port, moves: false };
  }
  return null;
}
