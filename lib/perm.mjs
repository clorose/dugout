// 권한: 1:1 작업에서 AI가 묻지 않고 할 수 있는 범위. 참가자의 perm에 저장하고, 어댑터의 turn이 CLI 인자로 바꾼다.
// 승인 요청(ask)은 AI를 켜 둔 채 쓰는 어댑터(live)만 된다. 묻는 것은 방 기록에 남고 사용자가 허락하거나 거절한다 (debate.mjs)
//   계획 먼저(plan)는 읽고 계획만 세우다가, 사용자가 계획을 승인하면 바꾸기 전 권한으로 돌아가 바로 시작한다 (Claude만)
export const PERMS = ['read', 'plan', 'ask', 'edit', 'auto', 'full']; // 좁은 것부터. AI마다 되는 것은 어댑터의 perms
// 고르지 않았거나 그 AI가 모르는 값이면 기본값: 편집 허용. 그것을 막아 줄 방법이 없는 CLI(OpenCode)는 실제대로 전체 액세스
export const permOf = (ad, perm) => ad?.perms?.includes(perm) ? perm : ad?.perms ? (ad.perms.includes('edit') ? 'edit' : 'full') : null;

// 커밋할 수 있는 AI인지. 읽기 전용과 계획 먼저는 못 하고, 클라우드의 AI가 고친 것은 lycao가 파일로 받아 온다
export const canCommit = m => !m?.cloud && !['read', 'plan'].includes(m?.perm);

// 왜 사용자에게 묻는가 → 문구 이름(ask.why.*). 허락 창에 적는다. 없으면 거절된 것인지 고장인지 알 수 없다
//   why = AI가 알려 준 까닭 (out = 작업 폴더 밖, net = 인터넷, rule = 사용자의 CLI 설정, risk = 대신 승인하지 않음). 없으면 권한으로 안다
//   said = 대신 승인하지 않은 까닭을 AI가 글로 쓴 것. 있으면 그대로 보인다. 없으면 위험하다고 지어내지 않고, 까닭을 모른다고 적는다
//   cmdAsks = 편집 허용이어도 명령은 모두 묻는 AI (Antigravity)
export const askWhy = ({ why, perm, tool, cmdAsks, said }) => { const w = why ?? { auto: 'risk', ask: 'ask', edit: cmdAsks && tool === 'Bash' ? 'cmd' : 'edit' }[perm]; return w === 'risk' && said ? 'ask.why.said' : w ? `ask.why.${w}` : null; };

// 자동 승인 보류 시 영문 원문·명령·경로를 정해진 위험 사유 분류로 매핑한다 (추가 AI 호출 없음)
export const RISK_KINDS = ['remote', 'delete', 'outside', 'push', 'network', 'secret', 'system', 'move'];
const SAFE_ABS = /^\/(?:tmp|var\/tmp|private\/tmp|dev|usr|bin|sbin|opt|System|Applications)(?:\/|$)/;
function hasOutsidePath(what, cwd) {
  if (!what || !cwd) return false;
  const base = String(cwd).replace(/\/+$/, '');
  if (!base) return false;
  const re = /(?:^|[\s"'=])((?:\/[\w.@+-]+)+|~\/[^\s"']*)/g;
  for (let m; (m = re.exec(what)); ) {
    const p = m[1];
    if (p.startsWith('~/')) return true;
    if (SAFE_ABS.test(p)) continue;
    if (p === base || p.startsWith(`${base}/`)) continue;
    return true;
  }
  return false;
}
export function askRiskKinds({ said = '', what = '', cwd = '' } = {}) {
  const s = String(said ?? ''), w = String(what ?? ''), out = [];
  if (/\b(?:ssh|scp|sftp)\b/i.test(w) || /(?:^|[\s"'=])(?:[\w.-]+@)?(?!(?:https?|ftps?|file|ssh|git|ws|wss):)[\w.-]+:(?:\/|~\/)/i.test(w) || /\bremote\s+(?:machine|server|host|destination|system|computer)\b|원격\s*(?:기기|서버|머신|컴퓨터)/i.test(s)) out.push('remote');
  if (/(?:^|[\s;&|(])(?:rm|rmdir|shred|truncate|unlink)\b|--delete\b|\bgit\s+(?:clean|reset\s+--hard|branch\s+-D)\b/i.test(w) || /\b(?:permanently\s+delet|delet(?:e|es|ing|ion)|overwrit(?:e|es|ing)|destructive|irreversible|wipe|erase)\b|삭제|덮어[쓰씁써]|지웁|복구\s*불가/i.test(s)) out.push('delete');
  if (hasOutsidePath(w, cwd) || /\boutside\s+(?:the\s+)?(?:workspace|working\s+dir|project|repo|sandbox)\b|작업\s*폴더\s*밖/i.test(s)) out.push('outside');
  if (/\bgit\s+push\b|\b(?:npm|pnpm)\s+publish\b|\bgh\s+(?:release|pr\s+(?:create|merge))\b/i.test(w) || /\b(?:git\s+push|push(?:es|ing)?\s+to\s+remote|publish(?:es|ing)?|deploy(?:s|ing|ment)?|remote\s+branch)\b|원격\s*브랜치|푸시|배포/i.test(s)) out.push('push');
  if (/(?:^|[\s;&|(])(?:curl|wget|nc|ncat|telnet)\b/i.test(w) || /\b(?:network|internet|external\s+(?:url|api|service|endpoint)|upload(?:s|ing)?)\b|외부\s*네트워크|인터넷/i.test(s)) out.push('network');
  if (/(?:^|[\s/"'=])(?:\.env(?:\.[\w.-]+)?|\.ssh\/|id_(?:rsa|ed25519)|\.npmrc|\.pypirc|\.netrc|credentials\.json|secrets?\.(?:json|ya?ml))\b|\bsecurity\s+find-(?:generic|internet)-password\b/i.test(w) || /\b(?:secret|credential|api\s*key|private\s*key|password|token|keychain|sensitive)\b|비밀|민감\s*정보|인증|토큰/i.test(s)) out.push('secret');
  if (/(?:^|[\s;&|(])(?:sudo|chmod|chown|launchctl|systemctl|defaults\s+write|kill|pkill|killall|brew\s+(?:install|uninstall|upgrade)|diskutil|pfctl)\b/i.test(w) || /\b(?:privilege|escalat|system\s+(?:setting|config|file)|kill(?:s|ing)?\s+process|permission\s+change)\b|권한\s*변경|시스템\s*설정/i.test(s)) out.push('system');
  if (/(?:^|[\s;&|(])(?:mv|git\s+mv)\b/i.test(w) || /\b(?:mov(?:e|es|ing)|renam(?:e|es|ing))\s+(?:file|dir|folder)/i.test(s)) out.push('move');
  return out;
}

// 열린 세션의 기록에 적힌 값 → 같은 이름. 모르는 값은 null
export const claudePerm = mode => ({ default: 'ask', manual: 'ask', plan: 'plan', acceptEdits: 'edit', auto: 'auto', bypassPermissions: 'full' })[mode] ?? null;
export function codexPerm({ sandbox_policy: s, approval_policy: ask, approvals_reviewer: by } = {}) {
  if (s?.type === 'danger-full-access') return 'full';
  if (by === 'auto_review') return 'auto';
  if (s?.type === 'read-only') return ask === 'never' ? 'read' : 'ask';
  return s?.type === 'workspace-write' ? 'edit' : null;
}
