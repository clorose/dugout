// 지금 열려 있는 Claude Code 세션 (Orca·tmux·터미널). 여기서는 읽기만 한다. 답장은 그 세션을 띄운 곳(Orca·tmux)을 거친다 (lib/live.mjs).
//   Claude Code는 대화형 세션마다 ~/.claude/sessions/<pid>.json을 남긴다 (작업 폴더, 세션 ID, 이름, 상태 busy/idle, 갱신 시각).
//   마지막 말은 세션 기록(~/.claude/projects/<폴더>/<세션 ID>.jsonl)의 끝부분만 읽는다 (lib/transcript.mjs).
// 목록 크기 = 지금 켜져 있는 세션 수라서 기록이 아무리 쌓여도 늘지 않는다.
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, basename } from 'node:path';
import { alive } from './room.mjs';
import { tilde } from './folders.mjs';
import { CLAUDE_DIR, transcriptOf, readTurns } from './transcript.mjs';
import { tt } from './i18n.mjs';

const DIR = CLAUDE_DIR;
// 미리보기 한 줄: 첫 줄만, 굵게·코드 표시는 뺀다
const firstLine = (s, n = 140) => { const l = (String(s ?? '').split('\n').map(x => x.trim()).find(Boolean) ?? '').replace(/\*\*|`/g, '').replace(/^#+\s*/, ''); return l.length > n ? l.slice(0, n) + '…' : l; };

// 끝부분에서 마지막 사용자 지시와 마지막 답 (/clear 같은 명령은 지시로 치지 않는다)
export function lastTurns(file) {
  const { items } = readTurns(file, { limit: 40, maxBytes: 512 * 1024 }), one = t => t && { text: firstLine(t.text), ts: t.ts };
  return { user: one(items.findLast(t => t.role === 'user' && !t.cmd && t.text)), reply: one(items.findLast(t => t.role === 'ai')) };
}

// → [{ pid, id, name, project, projectName, where, status: 'working'|'idle', since, reply }] 일하는 중 먼저, 최근 순
export function openSessions() {
  let files = []; try { files = readdirSync(join(DIR(), 'sessions')).filter(f => f.endsWith('.json')); } catch { return []; }
  const out = [];
  for (const f of files) {
    let s; try { s = JSON.parse(readFileSync(join(DIR(), 'sessions', f), 'utf8')); } catch { continue; }
    if (s.kind !== 'interactive' || s.entrypoint === 'sdk-cli' || !s.cwd || !alive(s.pid)) continue; // 끝난 세션의 남은 파일, 헤드리스 호출은 뺀다. sdk-cli = claude -p: duggle 채널이 켜 둔 Claude도 이것이라, 안 빼면 같은 대화가 두 줄로 나온다
    const busy = s.status === 'busy';
    const tr = transcriptOf(s.cwd, s.sessionId);
    const { user, reply } = existsSync(tr) ? lastTurns(tr) : {};
    out.push({
      pid: s.pid, id: s.sessionId, name: s.name ?? null, entrypoint: s.entrypoint ?? null, cwd: s.cwd,
      project: tilde(s.cwd), projectName: basename(s.cwd),
      where: s.entrypoint === 'orca' ? 'Orca' : s.entrypoint === 'cli' ? tt('src.terminal') : s.entrypoint ?? null,
      status: busy ? 'working' : 'idle', state: s.status ?? null,
      since: s.statusUpdatedAt ?? s.updatedAt ?? null,
      reply: busy ? (user && { label: tt('common.instruction'), ...user }) : (reply && { label: 'Claude', ...reply }),
    });
  }
  return out.sort((a, b) => (a.status === 'working' ? 0 : 1) - (b.status === 'working' ? 0 : 1) || (b.since ?? 0) - (a.since ?? 0));
}

// 열린 세션 하나의 기록 파일 (pid나 세션 ID로 찾는다) → 경로 | null
export function claudeTranscript({ pid, id }) {
  let files = []; try { files = readdirSync(join(DIR(), 'sessions')).filter(f => f.endsWith('.json')); } catch { return null; }
  for (const f of files) {
    let s; try { s = JSON.parse(readFileSync(join(DIR(), 'sessions', f), 'utf8')); } catch { continue; }
    if ((pid && s.pid === pid) || (id && s.sessionId === id)) { const tr = transcriptOf(s.cwd, s.sessionId); return existsSync(tr) ? tr : null; }
  }
  return null;
}
