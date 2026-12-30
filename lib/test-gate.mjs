// AI가 돌리지 않아도 될 테스트를 돌리려는 것인가. 실행하기 전에 보고 거절한다. 사용자는 그동안 기다리기만 한다
//   mix  = 파일을 고치는 등 다른 일에 테스트를 붙였다. 돌릴지 따져 보지 않고 돌게 된다. 테스트만 따로 하게 한다
//   full = 파일이나 테스트 이름 없이 전체를 돌린다
//   same = 같은 테스트가 통과한 뒤 바뀐 것이 없거나 문서·CSS·이미지뿐이다
// 사용자가 시켰으면 AI가 그 말을 옮겨 적어(LYCAO_TEST_SAID) 한 번 돌린다. 시키지 않았는데 전체가 꼭 필요하면 까닭을 적어(LYCAO_TEST_WHY) 사용자에게 묻는다
//   부르는 자리는 lib/own-git.mjs와 같다. 파일을 골라 돌린 것이 정말 필요했는지, 여러 겹으로 감싼 스크립트가 무엇을 하는지는 모른다. 헷갈리면 돌게 둔다
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { commands, unwrap, SHELLS } from './wide-search.mjs';
import { STRIKES } from './own-git.mjs';
import { flat, own, YES } from './push.mjs';
import { ours } from './marks.mjs';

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

// 명령 → { runs: 테스트들, mixed: 다른 일이 섞였나, said, why: AI가 앞에 적은 것 }
export function testRuns(command, cwd, home = homedir(), deep = 0) {
  let at = cwd || home, mixed = false, said = '', why = ''; const runs = [];
  for (const raw of commands(String(command ?? ''))) {
    for (const x of raw) { const m = x.match(/^LYCAO_TEST_(SAID|WHY)=([\s\S]*)$/); if (m) m[1] === 'SAID' ? said = m[2].trim() : why = m[2].trim(); }
    const w = unwrap(raw); if (!w.length) continue;
    const cmd = basename(w[0]), args = w.slice(1);
    if (cmd === 'cd' || cmd === 'pushd') { at = resolve(at, (args.find(x => !x.startsWith('-')) ?? home).replace(/^~(?=\/|$)/, home).replace(/\$\{?HOME\}?/g, home)); continue; }
    const got = runsOf(w, at, home, deep);
    if (got.length) runs.push(...got); else if (!(BESIDE.has(cmd) || cmd === 'git' && LOOKS.test(args.find((x, i) => !x.startsWith('-') && args[i - 1] !== '-C') ?? '')) || writes(cmd, args)) mixed = true;
  }
  if (!deep && runs.length && !mixed) { const sh = commands(String(command)).map(unwrap).find(w => SHELLS.has(basename(w[0] ?? '')) && w.some(x => /^-\w*c$/.test(x))); if (sh) { const i = sh.findIndex(x => /^-\w*c$/.test(x)), r = testRuns(sh[i + 1], at, home); mixed = r.mixed; said ||= r.said; why ||= r.why; } } // Codex는 명령을 `zsh -lc '…'`로 감싼다
  return { runs, mixed, said, why };
}
const isFull = r => !r.only.length && (r.all || !r.files.length);

// ---------- 지난 실행과 견주기 ----------
const git = (cwd, args, input) => { const r = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', input, timeout: 5000, maxBuffer: 1 << 26 }); return r.status === 0 ? r.stdout : null; };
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
const UNIT = { ms: 0.001, s: 1, m: 60 };
export function seconds(text) {
  const t = String(text ?? '').replace(/\x1b\[[\d;]*m/g, ''), n = t.match(/duration_ms\s+([\d.]+)\s*$/m); if (n) return Number(n[1]) / 1000;
  const m = t.match(/\bDuration\s+([\d.]+)\s*(ms|s|m)\b/) ?? t.match(/\b(?:passed|failed)\b[^\n]*?(?:\(| in )([\d.]+)\s*(ms|s|m)\b/) ?? t.match(/^Time:\s+([\d.]+)\s*(ms|s|m)\b/m); return m ? Number(m[1]) * UNIT[m[2]] : null;
}
const SAVED = /(?:output is being written to|output saved to):\s*(\S+?)[.,]?(?:\s|$)/i; // 뒤에서 돌리거나 길어서 파일에 남긴 것

// ---------- 사용자가 시킨 말 ----------
const TESTS = /테스트|시험|검사|\btests?\b|\be2e\b|\bspecs?\b|playwright|vitest|pytest|テスト|测试|測試/i, WHOLE = /전체|전부|모든|모두|몽땅|싹|풀\s*테스트|\be2e\b|\b(?:full|all|entire|whole|every(?:thing)?)\b|全|すべて|所有/i;
const DONT = /(?:테스트|시험|검사)[^.!?\n]{0,14}?(?:하지|돌리지|말고|말아|마라|금지|그만|빼|안\s*[해돌])|\b(?:don['’]?t|do not|never|not|without|no|skip|stop)\b[^.!?\n]{0,24}\btests?\b|テスト[^。\n]{0,8}(?:しない|するな|不要)|(?:不要|别|不用)[^。\n]{0,8}(?:测试|測試)/i;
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
    const asks = s => TESTS.test(s) && (!whole || WHOLE.test(s)); if (asks(said)) return e.ts;
    if (YES.test(t)) { const a = history.slice(0, i).findLast(x => x.kind === 'ai')?.text.trim().split('\n').slice(-3).join('\n') ?? ''; if (asks(a) && /[?？]|까요/.test(a)) return e.ts; }
  }
  return null;
}

// ---------- 문지기 ----------
// file = 이 채팅의 지난 실행을 적는 곳, times = 전체 테스트에 걸린 시간을 적는 곳(채팅끼리 같이 쓴다), repo() = 시간을 적을 때 쓰는 저장소
//   check → null 돌려도 된다 | { end, key: AI에게 알릴 문구 } 거절 | { ask: { why, sec } } 사용자에게 묻는다
//   reset = 새 차례, denied = 물은 것을 사용자가 거부했다, step = AI가 한 일(lib/steps.mjs의 put에 넣는 모양에 raw: 명령, out: 나온 글)
const load = f => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return {}; } };
const store = (f, o) => { try { writeFileSync(`${f}.tmp`, JSON.stringify(o)); renameSync(`${f}.tmp`, f); } catch {} }; // 못 적으면 다음에 덜 막을 뿐이다
export function testGate({ file, times, repo = () => '', history = () => [], home = homedir() }, onDefied) {
  let bad = {}, no = false, open = []; const steps = new Map(), kept = { used: 0, runs: [], ...load(file) };
  const save = () => store(file, kept), timeKey = l => `${repo()}\n${l}`;
  const refuse = (kind, key, command) => { const l = bad[kind] ??= []; l.push(String(command).slice(0, 500)); if (l.length === STRIKES) setImmediate(onDefied, { n: STRIKES, cmds: l, test: true }); return { end: l.length >= STRIKES, key }; };
  function settle(r, text, sec) {
    const got = outcome(text); open = open.filter(x => x !== r);
    if (r.order && got === null && !r.again) { if (kept.used === r.order.ts) { kept.used = r.order.was; kept.again = r.order.ts; } } // 켜지지도 못했다. 시킨 말을 한 번 더 쓸 수 있다
    if (got === 'pass' && r.snap) kept.runs = [...kept.runs, { runs: r.runs, snap: r.snap }].slice(-12);
    const s = seconds(text) ?? sec; if (got && s && r.runs.length === 1 && isFull(r.runs[0])) store(times, { ...load(times), [timeKey(r.runs[0].label)]: Math.round(s) });
    save();
  }
  const late = () => { for (const r of open.filter(x => x.out)) { let t = null; try { const b = readFileSync(r.out); t = b.subarray(-65_536).toString('utf8'); } catch {} if (t && outcome(t)) settle(r, t, null); } };
  return {
    reset() { bad = {}; no = false; },
    denied() { no = true; },
    check(command, cwd) {
      const t = testRuns(command, cwd, home); if (!t.runs.length) return null;
      late();
      if (t.mixed) return refuse('mix', 'sys.testMixAi', command);
      const full = t.runs.some(isFull), was = kept.used, ts = t.said ? testOrdered(history(), t.said, { after: was, whole: full }) : null;
      if (t.said && !ts) return refuse('said', 'sys.testSaidAi', command);
      const snap = snapshot(t.runs[0].at);
      const pass = order => { open = [...open, { command: String(command), runs: t.runs, snap, at: Date.now(), order, again: order && kept.again === order.ts }].slice(-20); if (order) { kept.used = order.ts; save(); } };
      if (ts) { pass({ ts, was }); return null; }
      if (full) {
        if (!t.why) return refuse('full', 'sys.testFullAi', command);
        if (no) return refuse('full', 'sys.testNoAi', command);
        pass(null); return { ask: { why: t.why.slice(0, 500), sec: load(times)[timeKey(t.runs[0].label)] ?? null } };
      }
      if (snap && kept.runs.some(o => { if (!covers(o, t)) return false; const c = changedFiles(o.snap, snap); return c && onlyText(c); })) return refuse('same', 'sys.testSameAi', command);
      pass(null); return null;
    },
    step(s) {
      const command = s.raw ?? s.input?.command; if (s.tool === 'Bash' && command) steps.set(s.id, { command, at: Date.now() });
      if (!s.done || !steps.has(s.id)) return;
      const x = steps.get(s.id), r = open.find(o => !o.out && o.command === x.command); steps.delete(s.id); if (!r) return;
      const text = String(s.out ?? ''), saved = text.match(SAVED)?.[1]; if (saved && existsSync(saved)) { r.out = saved; return; }
      settle(r, s.failed && outcome(text) === 'pass' ? '' : text, (Date.now() - r.at) / 1000);
    },
  };
}
