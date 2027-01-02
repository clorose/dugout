// 클라우드에서 돌리기: 1:1 채팅의 AI를 이 기기 대신 Claude Code의 클라우드에서 돌린다 (참가자의 cloud). 켜 둔 AI(claude-live.mjs)와 같은 것을 돌려주므로 debate.mjs는 어디서 도는지 몰라도 된다
//   보내는 것: 대화 요약(handoff)과 코드 한 벌. 코드는 지금 파일 그대로 커밋 하나로 만들어 보낸다. 커밋 기록, 키·비밀 파일, 사용자가 뺀 새 파일은 보내지 않는다
//   만들기 = 가상 터미널에서 `claude --cloud "글"` (-p와 같이 못 쓴다)    보내기 = `claude -p "글" --cloud <번호>`
//   읽기 = `claude --teleport <번호> -p /context`. AI를 부르지 않는다(토큰 0). 대화 전체가 ~/.claude/projects에 파일로 남으므로 읽고 바로 지운다
//   고친 코드 받기 = 클라우드에서 지난번에 맞춘 커밋과의 차이를 글로 출력하게 하고, 체크섬을 견준 뒤 작업 폴더에 적용한다. 2.1.358로 확인
import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { ROOT } from './root.mjs';
import { transcriptOf } from './transcript.mjs';
import { isSecret } from './files.mjs';
import { splitEffort } from './effort.mjs';
import { tt } from './i18n.mjs';

export const CLOUD_AIS = ['claude']; // 코드를 보내고 받는 것까지 되는 AI
export const cloudUrl = id => `https://claude.ai/code/${id}`;
const SESSION = /\bsession_[A-Za-z0-9]{10,}\b/;
const CHUNK = 24_000, CHUNKS = 5; // 출력 하나는 30,000자에서 잘린다. 받은 글은 클라우드 AI의 맥락에도 남으므로 다섯 번까지만 받는다
const WAIT = Number(process.env.LYCAO_CLOUD_POLL) || 5000, SLOW = 15_000; // 읽는 간격. 오래 걸리는 일이면 늘린다
const git = (cwd, args, o = {}) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['pipe', 'pipe', 'pipe'], ...o });
const line = (...a) => git(...a).trim();
const cleanEnv = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_'))); // 다른 Claude 안에서 켜진 것으로 보지 않게
const place = name => { const d = join(ROOT, 'cloud', name); mkdirSync(d, { recursive: true, mode: 0o700 }); return realpathSync(d); };

// 보낼 것 → { changed: 커밋하지 않은 변경, fresh: 새 파일, secret: 빼는 것 } | null(git을 쓰지 않는 폴더)
export function cloudFiles(cwd) {
  let top; try { top = line(cwd, ['rev-parse', '--show-toplevel']); } catch { return null; }
  const list = (...a) => git(top, a).split('\0').filter(Boolean), head = spawnSync('git', ['-C', top, 'rev-parse', '-q', '--verify', 'HEAD']).status === 0;
  const added = head ? list('diff', '--name-only', '--no-renames', '--diff-filter=A', '-z', 'HEAD') : list('ls-files', '-z'), fresh = [...new Set([...added, ...list('ls-files', '-z', '-o', '--exclude-standard')])].sort(); // 이름만 올려 둔 새 파일(lib/worktree.mjs의 nameNew)도 새 파일이다
  const changed = head ? list('diff', '--name-only', '--no-renames', '--diff-filter=a', '-z', 'HEAD') : [], secret = [...new Set([...list('ls-files', '-z'), ...fresh])].filter(isSecret);
  return { top, changed: changed.filter(f => !isSecret(f)), fresh: fresh.filter(f => !isSecret(f)), secret };
}
// 지금 파일로 tree 하나를 만든다. 사용자의 index와 커밋은 건드리지 않는다
function snapshot(cwd, skip = []) {
  const x = cloudFiles(cwd); if (!x) throw new Error(tt('cloud.noGit'));
  const tmp = mkdtempSync(join(tmpdir(), 'lycao-cloud-')), env = { ...process.env, GIT_INDEX_FILE: join(tmp, 'index') }, out = new Set(skip), input = l => l.map(f => `${f}\0`).join('');
  try {
    if (spawnSync('git', ['-C', x.top, 'rev-parse', '-q', '--verify', 'HEAD']).status === 0) git(x.top, ['read-tree', 'HEAD'], { env });
    const known = git(x.top, ['ls-files', '-z']).split('\0').filter(f => f && !isSecret(f) && !x.fresh.includes(f)), fresh = x.fresh.filter(f => !out.has(f));
    git(x.top, ['update-index', '-z', '--add', '--remove', '--stdin'], { env, input: input([...known, ...fresh]) });
    if (x.secret.length) git(x.top, ['update-index', '-z', '--force-remove', '--stdin'], { env, input: input(x.secret) });
    return { top: x.top, tree: git(x.top, ['write-tree'], { env }).trim() };
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}
// 올릴 저장소: lycao만 쓰는 폴더 하나에 커밋 하나짜리로 만든다. 폴더가 늘 같아야 Claude Code가 폴더 신뢰를 한 번만 묻는다
function pack({ top, tree }) {
  const dir = place('up'); rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { mode: 0o700 });
  git(dir, ['init', '-q', '-b', 'main']);
  writeFileSync(join(dir, '.git/objects/info/alternates'), `${line(top, ['rev-parse', '--path-format=absolute', '--git-path', 'objects'])}\n`);
  const at = git(dir, ['-c', 'user.name=lycao', '-c', 'user.email=lycao@localhost', 'commit-tree', tree, '-m', 'lycao']).trim();
  git(dir, ['update-ref', 'refs/heads/main', at]); git(dir, ['repack', '-a', '-d', '-q']); rmSync(join(dir, '.git/objects/info/alternates')); // 이 커밋의 파일만 옮겨 담고 원래 저장소와 끊는다. 이어져 있으면 Claude Code가 올리지 않는다
  git(dir, ['reset', '-q', '--hard', at]); return { dir, at };
}
// 채팅 여러 개가 한꺼번에 올리지 않게 하나씩
async function oneByOne(run) {
  const lock = join(place('.'), 'up.lock');
  for (let n = 0; ; n++) {
    try { mkdirSync(lock); break; } catch { let old = 0; try { old = Date.now() - statSync(lock).mtimeMs; } catch {} if (old > 180_000) { rmSync(lock, { recursive: true, force: true }); continue; } if (n > 900) throw new Error(tt('cloud.busy')); await new Promise(r => setTimeout(r, 200)); }
  }
  try { return await run(); } finally { rmSync(lock, { recursive: true, force: true }); }
}

const plain = s => s.replace(/\x1b\[(\d*)C/g, ' ').replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-9;?<>=]*[A-Za-z]|\x1b[()].|\x1b./g, '');
// 클라우드 채팅을 만든다 → 번호. 폴더 신뢰와 올려도 되는지 묻는 창에는 '예'로 답한다. 사용자가 lycao에서 보낼 것을 보고 누른 뒤에만 여기에 온다
function create({ bin, dir, text, model, effort, onKill }) {
  const pty = createRequire(import.meta.url)('node-pty');
  return new Promise((resolve, reject) => {
    const t = pty.spawn(bin, [...(model ? ['--model', model] : []), ...(effort ? ['--effort', effort] : []), '--cloud', text], { cwd: dir, cols: 160, rows: 50, env: { ...cleanEnv(), CCR_FORCE_BUNDLE: '1', TERM: 'xterm-256color' } });
    let all = '', from = 0, over = false; const ASK = /Trust this folder\?|Upload this repository/;
    const end = (e, v) => { if (over) return; over = true; clearTimeout(timer); try { t.kill(); } catch {} e ? reject(e) : resolve(v); };
    const timer = setTimeout(() => end(new Error(tt('cloud.noStart', { msg: plain(all).trim().slice(-400) }))), 120_000); onKill(() => end(new Error(tt('end.aborted'))));
    let moved = false;
    t.onData(d => {
      all += d; const s = plain(all), id = /Created cloud session[\s\S]*?(session_[A-Za-z0-9]{10,})/.exec(s)?.[1]; if (id) return end(null, id);
      const now = s.slice(from), marks = [...now.matchAll(/❯\s*(Yes|No)\b/g)], at = marks.at(-1)?.[1]; if (!at || !ASK.test(now)) return;
      if (at === 'Yes') { from = s.length; moved = false; setTimeout(() => !over && t.write('\r'), 150); }
      else if (!moved) { moved = true; setTimeout(() => !over && t.write('\x1b[B'), 150); }
    });
    t.onExit(() => setTimeout(() => end(new Error(tt('cloud.noStart', { msg: plain(all).trim().slice(-400) }))), 50));
  });
}

// 클라우드 대화의 줄들. 아직 끝나지 않은 명령의 결과와 lycao가 읽으려고 연 것이 남긴 줄은 뺀다
const COPY = /^\[Tool call result not in this copy/;
const textOf = c => typeof c === 'string' ? c : (c ?? []).filter(x => x.type === 'text').map(x => x.text).join('\n');
const outOf = x => typeof x.content === 'string' ? x.content : textOf(x.content);
export function readCloud(file) {
  const l = []; for (const s of readFileSync(file, 'utf8').split('\n')) { let j; try { j = JSON.parse(s); } catch { continue; } if (['user', 'assistant'].includes(j.type) && !j.isMeta && !j.isSidechain && j.message?.model !== '<synthetic>') l.push(j); }
  const own = l.findLastIndex(j => j.type === 'user' && typeof j.message.content === 'string' && j.message.content.includes('<command-name>/context<')); return own < 0 ? l : l.slice(0, own);
}
// 보낸 글 뒤에 한 것 → { text: 마지막 말, done, steps, tools, outs: 명령의 출력, usage } | null(아직 받지 못했다)
export function sinceSent(rows, text) {
  const key = s => String(s).replace(/\s+/g, ' ').trim(), at = rows.findLastIndex(j => j.type === 'user' && key(textOf(j.message.content)) === key(text)); if (at < 0) return null;
  const r = { text: '', done: false, steps: [], tools: [], outs: [], usage: null };
  for (const j of rows.slice(at + 1)) for (const [i, x] of (Array.isArray(j.message.content) ? j.message.content : [{ type: 'text', text: j.message.content }]).entries()) {
    const id = `${j.uuid}-${i}`;
    if (j.type === 'user') { if (x.type !== 'tool_result' || COPY.test(outOf(x))) continue; r.outs.push(outOf(x)); r.steps.push({ id: x.tool_use_id, done: true, failed: !!x.is_error }); continue; }
    r.done = j.message.stop_reason === 'end_turn'; r.usage = { ...j.message.usage, model: j.message.model };
    if (x.type === 'text' && x.text.trim()) { r.text = x.text; r.steps.push({ id, text: x.text }); }
    else if (x.type === 'tool_use') { r.done = false; r.tools.push(x.name); r.steps.push({ id: x.id, tool: x.name, input: x.input }); }
  }
  return r;
}

const WRITES = /^(Bash|Edit|Write|MultiEdit|NotebookEdit|Task|Agent)$/;
const pullCmd = at => `cd "$(git rev-parse --show-toplevel)" && git add -A && { git diff --cached --quiet || git -c user.name=lycao -c user.email=lycao@localhost commit -qm lycao; }; git diff --binary ${at} HEAD | gzip -9n | base64 -w0 > .git/lycao.out; echo "LYCAO $(git rev-parse HEAD) $(wc -c < .git/lycao.out) $(sha256sum < .git/lycao.out | cut -c1-64)"; head -c ${CHUNK} .git/lycao.out`;
const moreCmd = i => `cd "$(git rev-parse --show-toplevel)"; echo "LYCAO+ ${i}"; tail -c +${i * CHUNK + 1} .git/lycao.out | head -c ${CHUNK}`;
const asRun = l => `${tt('tag.notice')} Run ${l.length > 1 ? 'these commands, each in its own Bash call' : 'this command'}, exactly as written. Do not repeat the output. Reply only "OK".\n\n${l.map(c => `\`\`\`\n${c}\n\`\`\``).join('\n')}`;
// 받은 차이를 작업 폴더에 적용한다. 그사이 여기서 고친 것과 겹치면 하나도 적용하지 않는다
export function applyPatch(top, patch) {
  if (!patch.length) return [];
  const names = spawnSync('git', ['-C', top, 'apply', '--numstat', '-z', '-'], { input: patch }); if (names.status) throw new Error(tt('cloud.broken'));
  const r = spawnSync('git', ['-C', top, 'apply', '--whitespace=nowarn', '-'], { input: patch, encoding: 'utf8' });
  if (r.status) throw Object.assign(new Error(tt('cloud.clash', { msg: r.stderr.trim().split('\n').slice(0, 5).join('\n') })), { clash: true });
  return names.stdout.toString().split('\0').filter(Boolean).map(s => s.split('\t').slice(2).join('\t')).filter(Boolean);
}

// cloud = 참가자의 cloud { skip: 보내지 않을 새 파일, at: 클라우드와 맞춘 커밋 }. 바뀌면 onCloud로 알려 저장하게 한다    keep = 적용하지 못한 차이를 둘 폴더
export function openCloud({ bin, cwd, sessionId = null, model: spec, perm, cloud, keep, onStep = () => {}, onCloud = () => {} }) {
  let alive = true, busy = false, id = SESSION.test(sessionId ?? '') ? sessionId : null, kill = () => {}; const now = { ...splitEffort(spec), perm };
  const stopped = () => { if (!alive) throw new Error(tt('end.aborted')); };
  const claude = args => new Promise((resolve, reject) => {
    const c = execFile(bin, args, { cwd: place('read'), env: cleanEnv(), encoding: 'utf8', timeout: 90_000, maxBuffer: 1 << 26 }, (e, out, err) => e ? reject(new Error(tt('cloud.failed', { msg: (err || out || e.message).trim().slice(0, 400) }))) : resolve(out));
    c.stdin.end(); kill = () => c.kill();
  });
  async function read() {
    const sid = JSON.parse(await claude(['--teleport', id, '-p', '/context', '--output-format', 'json'])).session_id; if (!/^[\w-]+$/.test(sid ?? '')) throw new Error(tt('cloud.failed', { msg: 'session' }));
    const file = transcriptOf(place('read'), sid);
    try { return readCloud(file); } finally { rmSync(file, { force: true }); }
  }
  const nap = ms => new Promise(r => { const t = setTimeout(r, ms); kill = () => { clearTimeout(t); r(); }; });
  // 답이 끝날 때까지 읽는다. 잠깐 끊긴 것(절전, 네트워크)은 견딘다
  async function wait(text, steps) {
    const seen = new Set(); let bad = 0;
    for (let n = 0; ; n++) {
      await nap(Math.min(SLOW, WAIT * (1 + n / 12))); stopped();
      let r; try { r = sinceSent(await read(), text); bad = 0; } catch (e) { stopped(); if (++bad > 20) throw e; continue; }
      if (!r) { if (n > 40) throw new Error(tt('cloud.failed', { msg: 'not received' })); continue; }
      if (steps) for (const s of r.steps) { const k = `${s.id}${s.done ? '!' : ''}`; if (!seen.has(k)) { seen.add(k); onStep(s); } }
      if (r.done) return r;
    }
  }
  const send = async (text, steps = false) => { await claude(['-p', text, '--cloud', id]); stopped(); return wait(text, steps); };
  async function pull() {
    const top = line(cwd, ['rev-parse', '--show-toplevel']), first = (await send(asRun([pullCmd(cloud.at)]))).outs.map(o => /LYCAO ([0-9a-f]{40,64}) +(\d+) +([0-9a-f]{64})\n?([\s\S]*)/.exec(o)).find(Boolean);
    if (!first) throw new Error(tt('cloud.broken'));
    const [, head, size, sum] = first, parts = [first[4].trim()], n = Math.ceil(size / CHUNK); if (head === cloud.at) return [];
    if (n > CHUNKS) throw new Error(tt('cloud.tooBig'));
    if (n > 1) { const outs = (await send(asRun(Array.from({ length: n - 1 }, (_, i) => moreCmd(i + 1))))).outs; for (let i = 1; i < n; i++) parts.push(outs.map(o => new RegExp(`LYCAO\\+ ${i}\\n([\\s\\S]*)`).exec(o)?.[1].trim()).find(x => x != null) ?? ''); }
    const all = parts.join(''); if (createHash('sha256').update(all).digest('hex') !== sum) throw new Error(tt('cloud.broken'));
    const patch = gunzipSync(Buffer.from(all, 'base64'));
    let files; try { files = applyPatch(top, patch); } catch (e) { if (e.clash && keep) { const f = join(keep, `cloud-${head.slice(0, 8)}.patch`); writeFileSync(f, patch, { mode: 0o600 }); e.message += `\n${f}`; cloud.at = head; onCloud(cloud); } throw e; }
    cloud.at = head; onCloud(cloud); return files;
  }
  return {
    now, get alive() { return alive; }, get sessionId() { return id; }, tasks: [], answer: () => false,
    async turn(text) {
      if (busy) throw new Error(tt('err.liveBusy')); busy = true;
      try {
        let r;
        if (id) r = await send(text, true);
        else {
          id = await oneByOne(async () => { const p = pack(snapshot(cwd, cloud.skip)); stopped(); try { const made = await create({ bin, dir: p.dir, text, ...now, onKill: f => { kill = f; } }); cloud.at = p.at; return made; } finally { rmSync(p.dir, { recursive: true, force: true, maxRetries: 3 }); } }); // 올리려고 만든 복사본은 남기지 않는다
          onCloud(cloud, id); stopped(); r = await wait(text, true);
        }
        let got = [], note = ''; if (r.tools.some(t => WRITES.test(t))) try { got = await pull(); } catch (e) { stopped(); note = e.message; }
        const u = r.usage ?? {}, cached = u.cache_read_input_tokens ?? 0;
        return { text: r.text, sessionId: id, got, note, usage: { model: u.model ?? now.model ?? null, input: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + cached, cached, output: u.output_tokens ?? 0, ...(now.effort && { effort: now.effort }) } };
      } finally { busy = false; }
    },
    // 만든 뒤에는 모델을 바꿀 수 없다
    async set({ model, perm: p }) { if (model !== undefined && id) throw new Error(tt('cloud.noModel')); if (model !== undefined) Object.assign(now, splitEffort(model)); if (p) now.perm = p; },
    kill() { alive = false; kill(); }, async close() { alive = false; kill(); },
  };
}
