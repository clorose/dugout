// 권한: 1:1 작업에서 AI가 묻지 않고 할 수 있는 범위. 참가자의 perm에 저장하고, 어댑터의 turn이 CLI 인자로 바꾼다.
// 승인 요청(ask)은 AI를 켜 둔 채 쓰는 어댑터(live)만 된다. 묻는 것은 방 기록에 남고 사용자가 허락하거나 거절한다 (debate.mjs)
//   계획 먼저(plan)는 읽고 계획만 세우다가, 사용자가 계획을 승인하면 바꾸기 전 권한으로 돌아가 바로 시작한다 (Claude만)
export const PERMS = ['read', 'plan', 'ask', 'edit', 'auto', 'full']; // 좁은 것부터. AI마다 되는 것은 어댑터의 perms
// 고르지 않았거나 그 AI가 모르는 값이면 기본값: 편집 허용. 그것을 막아 줄 방법이 없는 CLI(OpenCode)는 실제대로 전체 액세스
export const permOf = (ad, perm) => ad?.perms?.includes(perm) ? perm : ad?.perms ? (ad.perms.includes('edit') ? 'edit' : 'full') : null;

// 왜 사용자에게 묻는가 → 문구 이름(ask.why.*). 허락 창에 적는다. 없으면 거절된 것인지 고장인지 알 수 없다
//   why = AI가 알려 준 까닭 (out = 작업 폴더 밖, net = 인터넷, rule = 사용자의 CLI 설정, risk = 대신 승인하지 않음). 없으면 권한으로 안다
//   said = 대신 승인하지 않은 까닭을 AI가 글로 쓴 것. 있으면 그대로 보인다. 없으면 위험하다고 지어내지 않고, 까닭을 모른다고 적는다
//   cmdAsks = 편집 허용이어도 명령은 모두 묻는 AI (Antigravity)
export const askWhy = ({ why, perm, tool, cmdAsks, said }) => { const w = why ?? { auto: 'risk', ask: 'ask', edit: cmdAsks && tool === 'Bash' ? 'cmd' : 'edit' }[perm]; return w === 'risk' && said ? 'ask.why.said' : w ? `ask.why.${w}` : null; };

// 열린 세션의 기록에 적힌 값 → 같은 이름. 모르는 값은 null
export const claudePerm = mode => ({ default: 'ask', manual: 'ask', plan: 'plan', acceptEdits: 'edit', auto: 'auto', bypassPermissions: 'full' })[mode] ?? null;
export function codexPerm({ sandbox_policy: s, approval_policy: ask, approvals_reviewer: by } = {}) {
  if (s?.type === 'danger-full-access') return 'full';
  if (by === 'auto_review') return 'auto';
  if (s?.type === 'read-only') return ask === 'never' ? 'read' : 'ask';
  return s?.type === 'workspace-write' ? 'edit' : null;
}
