// 권한: 1:1 작업에서 AI가 묻지 않고 할 수 있는 범위. 참가자의 perm에 저장하고, 어댑터의 turn이 CLI 인자로 바꾼다.
// 승인 요청(ask)은 AI를 켜 둔 채 쓰는 어댑터(live)만 된다. 묻는 것은 방 기록에 남고 사용자가 허락하거나 거절한다 (debate.mjs)
//   계획 먼저(plan)는 읽고 계획만 세우다가, 사용자가 계획을 승인하면 바꾸기 전 권한으로 돌아가 바로 시작한다 (Claude만)
export const PERMS = ['read', 'plan', 'ask', 'edit', 'auto', 'full']; // 좁은 것부터. AI마다 되는 것은 어댑터의 perms
// 고르지 않았거나 그 AI가 모르는 값이면 기본값: 편집 허용. 그것을 막아 줄 방법이 없는 CLI(OpenCode)는 실제대로 전체 액세스
export const permOf = (ad, perm) => ad?.perms?.includes(perm) ? perm : ad?.perms ? (ad.perms.includes('edit') ? 'edit' : 'full') : null;

// 열린 세션의 기록에 적힌 값 → 같은 이름. 모르는 값은 null
export const claudePerm = mode => ({ default: 'ask', manual: 'ask', plan: 'plan', acceptEdits: 'edit', auto: 'auto', bypassPermissions: 'full' })[mode] ?? null;
export function codexPerm({ sandbox_policy: s, approval_policy: ask, approvals_reviewer: by } = {}) {
  if (s?.type === 'danger-full-access') return 'full';
  if (by === 'auto_review') return 'auto';
  if (s?.type === 'read-only') return ask === 'never' ? 'read' : 'ask';
  return s?.type === 'workspace-write' ? 'edit' : null;
}
