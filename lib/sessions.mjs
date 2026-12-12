// 지금 열려 있는 Claude Code 세션 (Orca·tmux·터미널). 여기서는 읽기만 한다. 답장은 그 세션을 띄운 곳(Orca·tmux)을 거친다 (lib/live.mjs).
//   Claude Code는 대화형 세션마다 ~/.claude/sessions/<pid>.json을 남긴다 (작업 폴더, 세션 ID, 이름, 상태 busy/idle, 갱신 시각).
//   마지막 말은 세션 기록(~/.claude/projects/<폴더>/<세션 ID>.jsonl)의 끝부분만 읽는다 (기록이 수백 MB일 수 있다).
// 목록 크기 = 지금 켜져 있는 세션 수라서 기록이 아무리 쌓여도 늘지 않는다.
import { readdirSync, readFileSync, openSync, readSync, fstatSync, closeSync, existsSync } from 'node:fs';
import { join, basename } from 'node:path';
import { homedir } from 'node:os';
import { alive } from './room.mjs';
import { tilde } from './folders.mjs';

const DIR = () => process.env.DUGOUT_CLAUDE_DIR ?? join(homedir(), '.claude');
const TAIL = 256 * 1024;
// 미리보기 한 줄: 첫 줄만, 굵게·코드 표시는 뺀다
const firstLine = (s, n = 140) => { const l = (String(s ?? '').split('\n').map(x => x.trim()).find(Boolean) ?? '').replace(/\*\*|`/g, '').replace(/^#+\s*/, ''); return l.length > n ? l.slice(0, n) + '…' : l; };

function tail(file) {
  let fd; try { fd = openSync(file, 'r'); } catch { return ''; }
  try {
    const size = fstatSync(fd).size, n = Math.min(size, TAIL), buf = Buffer.alloc(n);
    readSync(fd, buf, 0, n, size - n);
    const s = buf.toString('utf8');
    return size > n ? s.slice(s.indexOf('\n') + 1) : s; // 잘린 첫 줄은 버린다
  } finally { closeSync(fd); }
}
const textOf = c => typeof c === 'string' ? c : Array.isArray(c) ? c.filter(x => x?.type === 'text').map(x => x.text).join('\n') : '';
// 끝부분에서 마지막 사용자 지시와 마지막 답 (도구 결과·생각·하위 에이전트는 건너뛴다)
function lastTurns(file, full = false) {
  let user = null, reply = null;
  for (const l of tail(file).split('\n').reverse()) {
    if (user && reply) break;
    let e; try { e = JSON.parse(l); } catch { continue; }
    if (e.isSidechain || !e.message) continue;
    const t = textOf(e.message.content).trim();
    if (!t || t.startsWith('<')) continue; // 명령·알림 같은 내부 글
    const at = Date.parse(e.timestamp) || null;
    if (e.type === 'assistant' && !reply) reply = { text: full ? t : firstLine(t), ts: at };
    else if (e.type === 'user' && !user) user = { text: firstLine(t), ts: at };
  }
  return { user, reply };
}
const transcriptOf = (cwd, id) => join(DIR(), 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), `${id}.jsonl`);

// → [{ pid, id, name, project, projectName, where, status: 'working'|'idle', since, reply }] 일하는 중 먼저, 최근 순
export function openSessions() {
  let files = []; try { files = readdirSync(join(DIR(), 'sessions')).filter(f => f.endsWith('.json')); } catch { return []; }
  const out = [];
  for (const f of files) {
    let s; try { s = JSON.parse(readFileSync(join(DIR(), 'sessions', f), 'utf8')); } catch { continue; }
    if (s.kind !== 'interactive' || !s.cwd || !alive(s.pid)) continue; // 끝난 세션의 남은 파일, 헤드리스 호출은 뺀다
    const busy = s.status === 'busy';
    const tr = transcriptOf(s.cwd, s.sessionId);
    const { user, reply } = existsSync(tr) ? lastTurns(tr) : {};
    out.push({
      pid: s.pid, id: s.sessionId, name: s.name ?? null, entrypoint: s.entrypoint ?? null, cwd: s.cwd,
      project: tilde(s.cwd), projectName: basename(s.cwd),
      where: s.entrypoint === 'orca' ? 'Orca' : s.entrypoint === 'cli' ? '터미널' : s.entrypoint ?? null,
      status: busy ? 'working' : 'idle',
      since: s.statusUpdatedAt ?? s.updatedAt ?? null,
      reply: busy ? (user && { label: '지시', ...user }) : (reply && { label: 'Claude', ...reply }),
    });
  }
  return out.sort((a, b) => (a.status === 'working' ? 0 : 1) - (b.status === 'working' ? 0 : 1) || (b.since ?? 0) - (a.since ?? 0));
}

// 세션 하나의 마지막 답 전문 (pid나 세션 ID로 찾는다) → { text, ts } | null
export function claudeAnswer({ pid, id }) {
  let files = []; try { files = readdirSync(join(DIR(), 'sessions')).filter(f => f.endsWith('.json')); } catch { return null; }
  for (const f of files) {
    let s; try { s = JSON.parse(readFileSync(join(DIR(), 'sessions', f), 'utf8')); } catch { continue; }
    if ((pid && s.pid === pid) || (id && s.sessionId === id)) {
      const tr = transcriptOf(s.cwd, s.sessionId);
      return existsSync(tr) ? lastTurns(tr, true).reply : null;
    }
  }
  return null;
}
