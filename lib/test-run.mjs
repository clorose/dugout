// 테스트를 lycao가 돌린다. AI는 무엇을 돌릴지만 맡기고(<방>/lycao-test '명령'), 돌릴지 정하고 실행하고 결과를 추리는 것은 여기서 한다
//   설정(lib/tags.mjs의 TIMES.test)을 켰을 때만 AI에게 이렇게 하라고 알린다 (locales/prompts의 test.md). AI가 직접 돌리는 명령을 가로채지는 않는다
//   돌리지 않는 것: mix = 파일을 고치는 등 다른 일에 붙인 것, full = 파일이나 테스트 이름 없이 전체, same = 통과한 뒤 바뀐 것이 없거나 문서·CSS·이미지뿐인 것
//   사용자가 시켰으면 그 말을 옮겨 적어(--said) 한 번 돌린다. 정말 한 말인지는 대화 기록에서 확인한다
//   AI가 있는 샌드박스 안에서 그대로 돈다. 밖에서 대신 돌리면 AI가 쓴 코드가 샌드박스를 벗어난다. 그래서 기록도 AI가 쓸 수 있는 <방>/visuals/에 둔다
// 파일을 골라 돌린 것이 정말 필요했는지, 여러 겹으로 감싼 스크립트가 무엇을 하는지는 모른다. 헷갈리면 돌린다
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, lstatSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { commands, unwrap, SHELLS } from './wide-search.mjs';
import { flat, own, YES } from './push.mjs';
import { ours } from './marks.mjs';
import { prompt } from './prompts.mjs';
import { tt } from './i18n.mjs';

const read = (f, max = 262_144) => { try { const s = statSync(f); return s.isFile() && s.size <= max ? readFileSync(f, 'utf8') : null; } catch { return null; } };

// ---------- 테스트 명령 알아보기 ----------
const NAMED = /^(?:-t|-g|-k|-m|-run|--run|--grep|--filter|--lf|--last-failed|--only-failures|--onlyFailures|--onlyChanged|--only-changed|--changed|--findRelatedTests|--test|--lib|--bin|--doc|--tests|--only-testing.*|-only-testing.*|--test-name-pattern|--testNamePattern|--testPathPattern|--testPathPatterns|--spec)(?:=|$)/; // 일부만 고르는 옵션
const VALUED = /^(?:-t|-g|-k|-m|-r|-c|-j|-n|-p|-run|--grep|--filter|--config|--project|--reporter|--workers|--retries|--timeout|--root|--dir|--import|--require|--loader|--test-reporter|--test-reporter-destination|--test-concurrency|--test-timeout|--test-name-pattern|--testNamePattern|--test-shard|--env-file|--output|--maxWorkers|--pool|--environment|--test|--bin|--spec)$/; // 다음 낱말을 값으로 받는 옵션
const NOT_RUN = /^(?:--version|-V|--help|-h|--list|--listTests|--collect-only|--co|--no-run|--init|--clearCache)$/;
const TESTFILE = /(?:[._-](?:test|spec)\.[cm]?[jt]sx?|(?:^|\/)test_[^/]*\.py|_test\.(?:py|go))$/;
const ALL = /^(?:\.|\.\/?|\.\/\.\.\.|\*\*?|.*\/\*\*?(?:\/.*)?|(?:.*\/)?\*[^/]*|(?:.*\/)?(?:tests?|e2e|specs?|__tests__|src)\/?)$/; // test/, src/**, test/*.test.mjs. test/i18n*.test.mjs는 고른 것이다
const PASSED = /^\$(?:[@*\d]|\{[@*\d].*\})/; // 스크립트가 받은 값을 넘기는 자리
const RUNS = { vitest: 1, jest: 1, mocha: 1, ava: 1, pytest: 1, 'py.test': 1, phpunit: 1, rspec: 1, ctest: 1 };
const PM = new Set(['npm', 'pnpm', 'yarn', 'bun']), PM_VALUED = /^(?:-C|--dir|--prefix|--filter|-F|--cwd|-w|--workspace)$/;
const NODES = new Set(['node', 'tsx', 'ts-node', 'bun', 'deno', 'python', 'python3', 'uv', 'poetry']);

// 테스트 도구에 준 것 → { label, at, files, only, all }. files = 고른 파일, only = 이름 등으로 고른 것, all = 폴더 전체를 적었나
function picked(label, args, at) {
  if (args.some(a => NOT_RUN.test(a))) return null;
  const files = [], only = []; let all = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (/^\d*[<>]+&?$/.test(a)) { i++; continue; }
    if (/^\d*[<>]/.test(a) || a === '--') continue;
    if (a.startsWith('-')) { const next = VALUED.test(a) && args[i + 1] !== undefined ? args[++i] : ''; if (NAMED.test(a)) only.push(`${a} ${next}`.trim()); continue; }
    if (ALL.test(a)) all = true; else if (!PASSED.test(a)) files.push(resolve(at, a.replace(/:\d+(?::\d+)?$/, '')) + (a.match(/:\d+(?::\d+)?$/)?.[0] ?? ''));
  }
  return { label, at, files, only, all };
}
const packageOf = at => { for (let d = at; ; d = dirname(d)) { const t = read(join(d, 'package.json')); if (t !== null) { try { return { dir: d, scripts: JSON.parse(t).scripts ?? {} }; } catch { return null; } } if (dirname(d) === d) return null; } };
const JS_RUNS = /\b(?:playwright['",\s]+test|vitest|jest|mocha|pytest)\b|['"]--test['"]/, SPAWNS = /child_process|\bexeca\b|\bspawn|\bsubprocess\b|os\.system/;

// 명령 하나가 돌리는 테스트들. w = 낱말들(앞에 붙은 것은 뗐다)
function runsOf(w, at, home, deep) {
  if (!w.length || deep > 5) return [];
  const cmd = basename(w[0]); let args = w.slice(1);
  const one = (label, a) => { const r = picked(label, a, at); return r ? [r] : []; }, again = (v, dir = at) => runsOf(unwrap(v), dir, home, deep + 1);
  // 스크립트 안을 본다. 스크립트에 준 것은 그 안의 테스트를 고른 것으로 친다
  const inside = (text, given, dir, label) => testRuns(text, dir, home, deep + 1).runs.map(r => { const g = picked(label, given, dir) ?? { files: [], only: [] }; return { ...r, label, files: [...r.files, ...g.files], only: [...r.only, ...g.only] }; });
  if (RUNS[cmd]) return one(cmd, /^(?:run|watch|dev|related)$/.test(args[0] ?? '') ? args.slice(1) : args);
  if (cmd === 'playwright' || cmd === 'cypress') return args[0] === (cmd === 'cypress' ? 'run' : 'test') ? one(cmd, args.slice(1)) : [];
  if (cmd === 'npx' || cmd === 'bunx' || cmd === 'pnpx' || cmd === 'xargs') { const i = args.findIndex(a => !a.startsWith('-') && !/^\d+$/.test(a)); return i < 0 ? [] : again(args.slice(i)); }
  if (['cargo', 'go', 'swift', 'dotnet', 'gradle', 'gradlew', 'mvn', 'mvnw', 'make', 'xcodebuild'].includes(cmd)) { const i = args.findIndex(a => /^(?:test|nextest|check)$/.test(a)); return i < 0 || (args[i] === 'check' && cmd !== 'make') ? [] : one(`${cmd} test`, [...args.slice(0, i), ...args.slice(i + 1)].filter(a => cmd !== 'xcodebuild' || /only-testing/.test(a))); }
  if (PM.has(cmd)) {
    let dir = at; while (args[0]?.startsWith('-')) { if (/^(?:-C|--dir|--prefix|--cwd)$/.test(args[0]) && args[1]) dir = resolve(at, args[1]); args = args.slice(PM_VALUED.test(args[0]) && !(cmd === 'pnpm' && args[0] === '-w') ? 2 : 1); }
    if (args[0] === 'exec' || args[0] === 'dlx' || args[0] === 'x') return again(args.slice(1).filter((a, i, l) => !(a === '--' && i === l.indexOf('--'))), dir);
    if (cmd === 'bun' && args[0] === 'test') return one('bun test', args.slice(1));
    if (/^(?:run|run-script)$/.test(args[0] ?? '')) { args = args.slice(1); while (args[0]?.startsWith('-')) args = args.slice(1); } else if (args[0] === 't') args = ['test', ...args.slice(1)];
    const p = packageOf(dir), body = p && Object.hasOwn(p.scripts, args[0] ?? '') ? String(p.scripts[args[0]]) : null;
    return body !== null ? inside(body, args.slice(1), p.dir, `${cmd} ${args[0]}`) : (cmd === 'pnpm' || cmd === 'yarn') && (RUNS[args[0]] || args[0] === 'playwright') ? again(args, dir) : [];
  }
  if (NODES.has(cmd)) {
    if (args.includes('--test')) return one('node --test', args.filter(a => a !== '--test'));
    if (cmd === 'deno') return args[0] === 'test' ? one('deno test', args.slice(1)) : [];
    if (cmd === 'uv' || cmd === 'poetry') return args[0] === 'run' ? again(args.slice(1)) : [];
    const m = args.indexOf('-m'); if (m >= 0) return /^(?:pytest|unittest)$/.test(args[m + 1] ?? '') ? one(args[m + 1], args.slice(m + 2)) : [];
  }
  // 셸 글(-c), 파일로 된 스크립트, 테스트 파일을 바로 돌리는 것
  if (SHELLS.has(cmd)) { const i = args.findIndex(a => /^-\w*c$/.test(a)); if (i >= 0) return args[i + 1] ? testRuns(args[i + 1], at, home, deep + 1).runs : []; }
  const script = SHELLS.has(cmd) || NODES.has(cmd) || cmd === 'source' || cmd === '.', i = script ? args.findIndex((a, j) => !a.startsWith('-') && !VALUED.test(args[j - 1] ?? '')) : -1, file = script ? args[i] : /\//.test(w[0]) ? w[0] : null;
  if (!file || script && i < 0) return [];
  if (TESTFILE.test(file)) return one('test', [file]);
  const path = resolve(at, file.replace(/^~(?=\/)/, home)), text = read(path), given = script ? args.slice(i + 1) : args; if (text === null) return [];
  if (/\.(?:[cm]?[jt]s|py)$/.test(path) || /^#!.*(?:node|python|bun|deno)/.test(text)) return JS_RUNS.test(text) && SPAWNS.test(text) ? one(basename(path), given) : [];
  return SHELLS.has(cmd) || /\.(?:ba|z)?sh$/.test(path) || /^#!.*sh\b/.test(text) ? inside(text, given, at, basename(path)) : [];
}

// 테스트에 붙여도 되는 것: 폴더 이동, 환경 변수, 결과를 자르거나 찾는 것
const BESIDE = new Set(['cd', 'pushd', 'popd', 'export', 'unset', 'set', 'source', '.', 'true', 'false', ':', 'echo', 'printf', 'tail', 'head', 'grep', 'egrep', 'rg', 'sed', 'awk', 'cat', 'tee', 'wc', 'sort', 'uniq', 'cut', 'tr', 'jq', 'ls', 'date', 'sleep', 'exit', 'pwd', 'test', '[', '[[', 'for', 'case', 'esac', 'done', 'fi', '}', 'wait', 'ulimit', 'which']);
const LOOKS = /^(?:rev-parse|status|diff|log|show|ls-files)$/;
const writes = (cmd, args) => (cmd === 'sed' && args.some(a => /^(?:-\w*i|--in-place)/.test(a))) || (['cat', 'echo', 'printf', 'sed', 'awk'].includes(cmd) && args.some((a, i) => { const m = a.match(/^\d*>{1,2}(.*)$/), to = m && (m[1] || args[i + 1]); return to && !/^(?:\d|\/dev\/|&)/.test(to); }));

// 명령 → { runs: 테스트들, mixed: 다른 일이 섞였나 }
export function testRuns(command, cwd, home = homedir(), deep = 0) {
  let at = cwd || home, mixed = false; const runs = [];
  for (const raw of commands(String(command ?? ''))) {
    const w = unwrap(raw); if (!w.length) continue;
    const cmd = basename(w[0]), args = w.slice(1);
    if (cmd === 'cd' || cmd === 'pushd') { at = resolve(at, (args.find(x => !x.startsWith('-')) ?? home).replace(/^~(?=\/|$)/, home).replace(/\$\{?HOME\}?/g, home)); continue; }
    const got = runsOf(w, at, home, deep);
    if (got.length) runs.push(...got); else if (!(BESIDE.has(cmd) || cmd === 'git' && LOOKS.test(args.find((x, i) => !x.startsWith('-') && args[i - 1] !== '-C') ?? '')) || writes(cmd, args)) mixed = true;
  }
  if (!deep && runs.length && !mixed) { const sh = commands(String(command)).map(unwrap).find(w => SHELLS.has(basename(w[0] ?? '')) && w.some(x => /^-\w*c$/.test(x))); if (sh) { const i = sh.findIndex(x => /^-\w*c$/.test(x)), r = testRuns(sh[i + 1], at, home); mixed = r.mixed; } } // Codex는 명령을 `zsh -lc '…'`로 감싼다
  return { runs, mixed };
}
const isFull = r => !r.only.length && (r.all || !r.files.length);

// ---------- 지난 실행과 견주기 ----------
const git = (cwd, args, input) => { const r = spawnSync('git', ['--no-optional-locks', '-C', cwd, ...args], { encoding: 'utf8', input, timeout: 5000, maxBuffer: 1 << 26 }); return r.status === 0 ? r.stdout : null; };
const GONE = '0'.repeat(40);
// 지금 파일들 → { top, head, dirty: { 경로: 내용의 해시 } }. 모르면 null. git에는 아무것도 쓰지 않는다
export function snapshot(cwd) {
  const top = git(cwd, ['rev-parse', '--show-toplevel'])?.trim(), head = top && git(top, ['rev-parse', 'HEAD'])?.trim(), out = head && git(top, ['status', '--porcelain', '-z', '-uall', '--no-renames']);
  if (!top || !head || out === null) return null;
  const dirty = {}, hash = [], list = out.split('\0').filter(Boolean).map(l => l.slice(3)).filter(p => !p.endsWith('/')); if (list.length > 3000) return null;
  for (const p of list) { let s; try { s = lstatSync(join(top, p)); } catch { dirty[p] = GONE; continue; } if (s.isFile() && s.size <= 20e6 && !p.includes('\n')) hash.push(p); else dirty[p] = `${s.size}:${s.mtimeMs}`; }
  if (hash.length) { const ids = git(top, ['hash-object', '--stdin-paths'], hash.map(p => join(top, p)).join('\n') + '\n')?.trim().split('\n'); if (ids?.length !== hash.length) return null; hash.forEach((p, i) => { dirty[p] = ids[i]; }); }
  return { top, head, dirty };
}
// 두 때 사이에 내용이 바뀐 파일들. 커밋만 한 것은 바뀐 것이 아니다. 모르면 null
export function changedFiles(a, b) {
  if (!a || !b || a.top !== b.top) return null;
  const base = new Map();
  if (a.head !== b.head) {
    const out = git(b.top, ['diff', '--raw', '--no-abbrev', '--no-renames', '-z', a.head, b.head]); if (out === null) return null;
    const l = out.split('\0'); for (let i = 0; i + 1 < l.length; i += 2) { const m = l[i].split(' '); base.set(l[i + 1], [m[2], m[3]]); }
  }
  const was = (s, p, i) => Object.hasOwn(s.dirty, p) ? s.dirty[p] : base.get(p)?.[i] ?? 'HEAD';
  return [...new Set([...base.keys(), ...Object.keys(a.dirty), ...Object.keys(b.dirty)])].filter(p => was(a, p, 0) !== was(b, p, 1));
}
const TEXT = /\.(?:md|mdx|markdown|rst|css|scss|sass|less|png|jpe?g|gif|webp|avif|svg|ico|icns|pdf)$|(?:^|\/)(?:LICENSE|NOTICE)$/i;
const LIVE = /(?:^|\/)(?:locales?|i18n|prompts?|fixtures?|__\w+__|tests?|e2e|specs?)\//i; // 여기 든 글은 프로그램이나 테스트가 읽는다
export const onlyText = files => files.every(p => TEXT.test(p) && !LIVE.test(p));
const covers = (old, now) => now.runs.every(r => old.runs.some(o => { const wide = isFull(o); return o.label === r.label && o.at === r.at && (wide || (r.files.length || r.only.length) && r.files.every(f => o.files.includes(f)) && (r.files.length > 0 || !o.files.length) && (!o.only.length || o.only.join('\n') === r.only.join('\n'))); }));

// 테스트가 낸 글 → 'pass' | 'fail' | null 모른다. 통과했다는 글이 있고 실패했다는 글이 없어야 통과다
export function outcome(text) {
  const t = String(text ?? '').replace(/\x1b\[[\d;]*m/g, '');
  if (/^[^\w\n]*(?:fail(?:ed|ures?)?|errors?)\s*[:=]?\s*[1-9]\d*\b|\b[1-9]\d*\s+(?:failed|failing|failures?|errors?)\b|\bFAILED\b|^\s*not ok\b|✖|^FAIL\b/im.test(t)) return 'fail';
  return /^[^\w\n]*pass\s+[1-9]\d*|\b[1-9]\d*\s+(?:passed|passing)\b|test result: ok|^ok\s+\S+\s+[\d.(]|^OK\b/m.test(t) ? 'pass' : null;
}
// ---------- 사용자가 시킨 말 ----------
const TESTS = /테스트|시험|검사|\btests?\b|\be2e\b|\bspecs?\b|playwright|vitest|pytest|テスト|测试|測試/i, WHOLE = /전체|전부|모든|모두|몽땅|싹|풀\s*테스트|\be2e\b|\b(?:full|all|entire|whole|every(?:thing)?)\b|全|すべて|所有/i;
const DONT = /(?:테스트|시험|검사)[^.!?\n]{0,14}?(?:하지|돌리지|말고|말아|마라|금지|그만|빼|안\s*[해돌])|\b(?:don['’]?t|do not|never|not|without|no|skip|stop)\b[^.!?\n]{0,24}\btests?\b|テスト[^。\n]{0,8}(?:しない|するな|不要)|(?:不要|别|不用)[^。\n]{0,8}(?:测试|測試)/i;
const RELEASE = /배포|릴리[스즈]|버전\s*(?:을|를)?\s*올|\b(?:releas|publish|deploy)|リリース|デプロイ|公開|发布|部署|發布/i; // 배포하기 전에는 전체를 한 번 돌린다
const RECENT = 8; // 오래전에 시킨 것으로 지금 돌리지 않는다
// 옮겨 적은 말이 사용자가 정말 한 말인가 → 그 말의 때(ts), 아니면 null. 문장을 통째로 옮겨야 한다. 뜻은 AI가 판단한다. after 뒤의 말만 본다 (한 번 시킨 말은 한 번만 쓴다)
export function testOrdered(history, said, { after = 0, whole = true } = {}) {
  const q = flat(said); if (!q) return null; let n = 0;
  for (let i = history.length - 1; i >= 0 && n < RECENT; i--) {
    const e = history[i]; if (e.kind !== 'user' || ours(e.text)) continue;
    if (e.ts <= after) return null; n++;
    const t = own(e.text); if (DONT.test(t)) return null;
    const parts = t.split(/(?<=[.!?。！？])\s*|\n+/).map(flat).filter(Boolean), hit = parts.some((_, a) => { let s = ''; for (let b = a; b < parts.length && s.length < q.length; b++) { s += parts[b]; if (s === q || s.replace(/[.!?。！？~]+$/, '') === q.replace(/[.!?。！？~]+$/, '')) return true; } return false; });
    if (!hit) continue;
    const asks = s => RELEASE.test(s) || TESTS.test(s) && (!whole || WHOLE.test(s)); if (asks(said)) return e.ts;
    if (YES.test(t)) { const a = history.slice(0, i).findLast(x => x.kind === 'ai')?.text.trim().split('\n').slice(-3).join('\n') ?? ''; if (asks(a) && /[?？]|까요/.test(a)) return e.ts; }
  }
  return null;
}

// ---------- 돌리기 ----------
// 돌려도 되는가 → { t, snap, order } 돌린다 | { no: 문구 이름 } 돌리지 않는다. kept = { used: 마지막으로 쓴 시킨 말의 때, runs: 통과한 것들 }
export function decide(command, cwd, { said = '', kept = { used: 0, runs: [] }, history = [], home = homedir() } = {}) {
  const t = testRuns(command, cwd, home); if (!t.runs.length) return { t };
  if (t.mixed) return { no: 'test.mix' };
  const full = t.runs.some(isFull), order = said && history ? testOrdered(history, said, { after: kept.used, whole: full }) : said ? Date.now() : null; // 격리되어 기록을 못 읽으면 확인할 수 없다
  if (said && !order) return { no: 'test.said' };
  const snap = snapshot(t.runs[0].at); if (order) return { t, snap, order };
  if (full) return { no: 'test.full' };
  return snap && kept.runs.some(o => { if (!covers(o, t)) return false; const c = changedFiles(o.snap, snap); return c && onlyText(c); }) ? { no: 'test.same' } : { t, snap };
}
const HEAD = 2000, TAIL = 14_000; // 실패했을 때 AI에게 보여 줄 글자 수
const cutMid = t => t.length > HEAD + TAIL ? `${t.slice(0, HEAD)}\n…\n${t.slice(-TAIL)}` : t;
const counts = t => t.replace(/\x1b\[[\d;]*m/g, '').split('\n').filter(l => /\b(?:pass|passed|passing|skipped|tests?|duration(?:_ms)?|ok)\b/i.test(l) && /\d/.test(l)).slice(-6).join('\n'); // 통과했으면 이 몇 줄이면 된다
export async function runTest(room, command, { said = '', cwd = process.cwd(), out = s => process.stdout.write(`${s}\n`) } = {}) {
  const file = join(room, 'visuals', '.tests.json'); let kept = { used: 0, runs: [] }, history = null;
  try { kept = { ...kept, ...JSON.parse(readFileSync(file, 'utf8')) }; } catch {}
  try { history = readFileSync(join(room, 'history.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l)); } catch {}
  const d = decide(command, cwd, { said, kept, history }); if (d.no) { out(tt(d.no)); return 3; }
  const { text, code } = await new Promise(done => {
    const p = spawn('/bin/sh', ['-c', command], { cwd, stdio: ['ignore', 'pipe', 'pipe'] }); let text = '';
    for (const o of [p.stdout, p.stderr]) o.setEncoding('utf8').on('data', x => { text += x; if (text.length > 8e6) text = text.slice(0, HEAD) + text.slice(-4e6); });
    p.on('error', e => done({ text: e.message, code: 1 })); p.on('close', (c, sig) => done({ text, code: c ?? (sig ? 1 : 0) }));
  });
  const got = outcome(text), pass = code === 0 && got !== 'fail';
  if (d.order && got) kept.used = d.order; // 켜지지도 못했으면 시킨 말을 한 번 더 쓸 수 있다
  if (pass && got === 'pass' && d.snap) kept.runs = [...kept.runs, { runs: d.t.runs, snap: d.snap }].slice(-12);
  try { writeFileSync(`${file}.tmp`, JSON.stringify(kept)); renameSync(`${file}.tmp`, file); } catch {} // 못 적으면 다음에 한 번 더 돌 뿐이다
  out(pass ? `${tt('test.pass')}\n${counts(text) || cutMid(text).slice(-2000)}` : `${tt('test.fail', { code })}\n${cutMid(text)}`); return code || (pass ? 0 : 1);
}

// AI가 부를 파일을 방에 둔다. 앱을 업데이트하면 코드의 자리가 바뀌므로 켤 때마다 새로 쓴다 → 경로
const q = s => `'${s.replace(/'/g, `'\\''`)}'`;
export function readyRunner(room) { const f = join(room, 'lycao-test'); writeFileSync(f, `#!/bin/sh\nexec ${q(process.execPath)} ${q(fileURLToPath(import.meta.url))} ${q(room)} "$@"\n`); chmodSync(f, 0o755); return f; }
export const testGuide = room => prompt('test', { run: q(readyRunner(room)) });

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [room, ...a] = process.argv.slice(2), i = a[0] === '--said' ? 2 : 0, rest = a.slice(i), command = rest.length === 1 ? rest[0] : rest.map(x => /^[\w@%+=:,./*-]+$/.test(x) ? x : q(x)).join(' ');
  if (!room || !command.trim()) { console.error(tt('test.usage')); process.exitCode = 2; } else process.exitCode = await runTest(room, command, { said: i ? a[1] ?? '' : '' });
}
