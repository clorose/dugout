// 다른 기기(WSL, 리눅스, 다른 맥)의 Claude Code 세션: SSH로 목록과 대화 끝부분을 가져와 보기만 한다.
//   설정 <ROOT>/hosts.json [{ ssh: "win", name: "win" }]. 파일이 없으면 아무 데도 접속하지 않는다
//     ssh = ~/.ssh/config의 Host 이름. 비밀번호를 묻지 않는 접속(키)만 쓴다 (BatchMode)
//     name = 이름표 앞쪽 (없으면 그 기기의 호스트명). 이름표 = "<name>-<os>" (os: wsl | linux | mac)
//   가져온 대화 끝부분은 <ROOT>/remote/<ssh>/<세션 ID>.jsonl(0600)에 두고 이 기기의 기록 읽기(readTurns)를 그대로 쓴다
//   화면이 5초마다 묻기 때문에 기기마다 15초에 한 번만 접속하고, 그사이에는 지난 결과를 준다
import { execFile } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, chmodSync } from 'node:fs';
import { join, basename } from 'node:path';
import { ROOT } from './room.mjs';
import { lastTurns } from './sessions.mjs';

const FILE = () => join(ROOT, 'hosts.json');
export function loadHosts() {
  try { const l = JSON.parse(readFileSync(FILE(), 'utf8')); return Array.isArray(l) ? l.filter(h => typeof h?.ssh === 'string' && /^[\w.@][\w.@-]*$/.test(h.ssh)) : []; } catch { return []; }
}

// 그 기기에서 돈다 (sh). 살아 있는 대화형 세션의 정보 파일과 대화 기록 끝부분(400KB)만 보낸다. 키 파일(*.key)은 읽지 않는다
const SCRIPT = `os=linux; grep -qi microsoft /proc/version 2>/dev/null && os=wsl; [ "$(uname -s)" = Darwin ] && os=mac
echo "@@host $(hostname) $os"
for f in "$HOME"/.claude/sessions/*.json; do
  [ -f "$f" ] || continue
  kill -0 "$(basename "$f" .json)" 2>/dev/null || continue
  echo "@@session"; tr -d '\\n' < "$f"; echo
  id=$(sed -n 's/.*"sessionId":"\\([^"]*\\)".*/\\1/p' "$f"); cwd=$(sed -n 's/.*"cwd":"\\([^"]*\\)".*/\\1/p' "$f")
  t="$HOME/.claude/projects/$(printf %s "$cwd" | sed 's/[^a-zA-Z0-9]/-/g')/$id.jsonl"
  [ -f "$t" ] && { echo "@@tail $id"; tail -c 400000 "$t" | base64 | tr -d '\\n'; echo; }
done
exit 0`; // 마지막 세션에 기록이 없으면 위의 [ -f ]가 1로 끝나서, 접속이 실패한 것으로 읽힌다

const ssh = host => new Promise((resolve, reject) => {
  const p = execFile('ssh', ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=5', '-T', host, 'sh', '-s'], { timeout: 12_000, maxBuffer: 64 << 20 }, (err, out) => err ? reject(err) : resolve(out));
  p.stdin.end(SCRIPT);
});

// SSH 출력 → { hostname, os, sessions: [정보 파일], tails: { 세션 ID: 기록 끝부분 } }
export function parse(out) {
  const r = { hostname: null, os: null, sessions: [], tails: {} };
  let next = null;
  for (const line of String(out).split('\n')) {
    let m;
    if ((m = line.match(/^@@host (\S+) (\w+)/))) { r.hostname = m[1]; r.os = m[2]; }
    else if (line === '@@session') next = 'session';
    else if ((m = line.match(/^@@tail ([\w-]+)$/))) next = m[1];
    else if (next === 'session') { try { r.sessions.push(JSON.parse(line)); } catch {} next = null; }
    else if (next) { r.tails[next] = Buffer.from(line, 'base64').toString('utf8'); next = null; }
  }
  return r;
}

export const tailFile = (host, id) => join(ROOT, 'remote', host, `${id}.jsonl`);
// 한 기기 → 열린 세션 목록 (lib/live.mjs의 모양). id = r:<ssh>:<세션 ID>, 보기만
export async function hostSessions(h, { run = ssh } = {}) {
  const r = parse(await run(h.ssh));
  const label = `${h.name || r.hostname || h.ssh}-${r.os || 'linux'}`;
  const dir = join(ROOT, 'remote', h.ssh);
  mkdirSync(dir, { recursive: true, mode: 0o700 }); chmodSync(dir, 0o700);
  const out = [];
  for (const s of r.sessions) {
    if (s.kind !== 'interactive' || s.entrypoint === 'sdk-cli' || !s.cwd || !/^[\w-]+$/.test(s.sessionId ?? '')) continue;
    let reply = null, user = null;
    if (r.tails[s.sessionId] != null) {
      const f = tailFile(h.ssh, s.sessionId);
      writeFileSync(f, r.tails[s.sessionId], { mode: 0o600 });
      chmodSync(f, 0o600);
      ({ user, reply } = lastTurns(f));
    }
    const busy = s.status === 'busy';
    out.push({
      id: `r:${h.ssh}:${s.sessionId}`, source: 'remote', kind: 'terminal', agent: 'claude', host: label, where: label,
      title: s.name ?? null, project: null, cwd: s.cwd, projectName: basename(s.cwd), branch: null,
      status: busy ? 'working' : 'idle', state: s.status ?? null, since: s.statusUpdatedAt ?? s.updatedAt ?? null,
      reply: busy ? (user && { label: null, ...user }) : (reply && { label: 'Claude', ...reply }), canReply: false,
    });
  }
  return out;
}

// 모든 기기. 접속이 안 되는 기기는 빼고, 지난 결과가 있으면 그것을 준다
const cache = new Map(), WAIT = 700; // ssh → { at, list, job }
export async function remoteSessions({ hosts = loadHosts(), now = Date.now() } = {}) {
  const all = await Promise.all(hosts.map(async h => {
    let c = cache.get(h.ssh);
    if (!c || (now - c.at > 15_000 && !c.job)) {
      const job = hostSessions(h).then(list => ({ at: Date.now(), list }), () => ({ at: Date.now(), list: c?.list ?? [] }));
      c = { ...(c ?? { at: 0, list: [] }), job }; cache.set(h.ssh, c);
      job.then(v => cache.set(h.ssh, v));
      if (!c.at) { // 처음 한 번은 0.7초까지만 기다린다. 꺼진 기기의 SSH 접속(5초 넘게)이 목록 전체를 붙들지 않고, 늦게 온 것은 다음 갱신에 나온다
        let t; const v = await Promise.race([job, new Promise(r => { t = setTimeout(r, WAIT, c); })]); clearTimeout(t); return v.list;
      }
    }
    return c.list;
  }));
  return all.flat();
}
