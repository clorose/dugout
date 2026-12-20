// 지어낸 데이터와 가짜 서버 응답. 실제 프로젝트·대화가 아니다
const T0 = Date.now(), MIN = 6e4, HR = 36e5, DAY = 864e5;
const mem = (...l) => l.map(([id, label, model]) => ({ id, cli: id, label, model }));
const ROOMS = {
  r1: { id: 'r1', title: '장바구니 수량 버튼 고치기', projectName: 'shop-web', mode: 'solo', status: 'merge', files: 4, commits: 0, mtime: T0 - 12 * MIN, members: mem(['claude', 'Claude']),
    reply: { label: 'Claude', ts: T0 - 12 * MIN, text: '수량 버튼이 0 아래로 내려가지 않게 고쳤어요. 화면에서 한번 눌러 보고 머지하세요.' },
    history: [['user', '장바구니에서 수량이 0 아래로 내려가. 고쳐 줘', 31], ['ai', '수량 버튼이 0 아래로 내려가지 않게 고쳤어요.\n\n- 1에서 빼기를 누르면 "삭제할까요?"를 묻습니다\n- 합계가 바로 다시 계산됩니다\n\n화면에서 한번 눌러 보고 머지하세요.', 12]] },
  r2: { id: 'r2', title: '주문 API 응답이 느린 이유', projectName: 'api-server', mode: 'debate', status: 'waiting', mtime: T0 - 26 * MIN, members: mem(['claude', 'Claude'], ['codex', 'Codex']),
    reply: { label: 'Codex', ts: T0 - 26 * MIN, text: '주문마다 상품을 따로 조회하는 게 원인입니다. 한 번에 묶어 읽으면 됩니다.' },
    history: [['user', '주문 목록이 왜 2초나 걸려?', 40], ['ai', '주문마다 상품을 따로 조회하는 게 원인입니다. 한 번에 묶어 읽으면 됩니다.', 26]] },
};
const SESS = [
  { id: 's1', source: 'orca', kind: 'chat', agent: 'claude', projectName: 'blog', title: '글 목록을 카드형으로 바꾸기', status: 'idle', unseen: true, canReply: true, since: T0 - 8 * MIN, reply: { label: 'Claude', ts: T0 - 8 * MIN, text: '카드형 목록을 만들었어요. 확인하려고 켠 서버는 꺼 두었습니다.' },
    text: '카드형 목록을 만들었어요.\n\n- 글마다 표지, 제목, 날짜가 보입니다\n- 표지가 없는 글은 제목만 크게 나옵니다\n\n확인하려고 켠 서버는 꺼 두었습니다.' },
  { id: 's2', source: 'orca', kind: 'chat', agent: 'claude', projectName: 'shop-web', title: '결제 화면 문구 다듬기', status: 'idle', canReply: true, since: T0 - 2 * DAY, reply: { label: 'Claude', ts: T0 - 2 * DAY, text: '문구를 모두 바꿨습니다.' }, text: '문구를 모두 바꿨습니다.' },
  { id: 's3', source: 'tmux', agent: 'codex', projectName: 'api-server', title: '테스트 채우기', status: 'working', canReply: true, reply: { label: 'Codex', ts: T0 - 3 * MIN, text: '주문 취소 테스트를 쓰는 중입니다.' }, text: '주문 취소 테스트를 쓰는 중입니다.', attach: 'tmux attach -t dugout-1' },
];
// 서버. by = 켠(만든) 곳, forgot = 켠 대화가 끝났는데 아직 떠 있음, log = dugout이 켠 것만 출력이 남는다
const SRV = [
  { id: 'v1', project: 'shop-web', name: 'web', port: 5173, on: true, forgot: true, since: T0 - 2 * DAY, by: 's2', who: 'Claude', cmd: 'pnpm dev', dir: '~/code/shop-web' },
  { id: 'v2', project: 'notes-app', name: 'web', port: 3000, on: true, forgot: true, since: T0 - 19 * HR, who: 'Claude', byText: '닫힌 대화', cmd: 'pnpm dev', dir: '~/code/notes-app' },
  { id: 'v3', project: 'api-server', name: 'api', port: 8000, on: true, since: T0 - 41 * MIN, by: 's3', who: 'Codex', cmd: 'uvicorn app:app --reload', dir: '~/code/api-server' },
  { id: 'v4', project: 'shop-web', name: 'web', branch: '장바구니 수량 버튼 고치기', room: 'r1', port: 5174, want: 5173, on: false, by: 'r1', who: 'Claude', cmd: 'pnpm dev', dir: '~/.dugout/r1/worktree' },
  { id: 'v5', project: 'blog', name: 'site', port: 4321, on: false, by: 's1', who: 'Claude', cmd: 'pnpm dev', dir: '~/code/blog' },
  { id: 'v6', project: 'landing', name: 'web', port: 3001, want: 3000, on: false, who: 'Claude', byText: '어제 만든 페이지', cmd: 'pnpm dev', dir: '~/code/landing' },
];
const answer = url => {
  const p = new URL(url, 'http://x').pathname, strip = ({ history, ...r }) => r, R = Object.values(ROOMS).map(strip);
  if (p === '/api/dashboard') return { waiting: R.filter(r => r.status === 'waiting'), merge: R.filter(r => r.status === 'merge'), working: [], recent: [], sessions: SESS.map(({ text, ...s }) => s), servers: SRV.filter(s => s.on) };
  if (p === '/api/adapters') return [{ id: 'claude', label: 'Claude', base: true }, { id: 'codex', label: 'Codex', base: true }];
  if (p === '/api/sessions/clis') return { tmux: true, clis: [] };
  const m = p.match(/^\/api\/sessions\/(.+)$/);
  if (m) { const s = SESS.find(x => x.id === m[1]); if (s) { s.unseen = false; return { agent: s.agent, text: s.text }; } }
  return { error: '시안이라 여기까지는 동작하지 않습니다.' };
};
window.fetch = async url => new Response(JSON.stringify(answer(String(url))), { headers: { 'content-type': 'application/json' } });
window.EventSource = class { constructor(u) { const r = ROOMS[decodeURIComponent(u.split('/')[3])]; setTimeout(() => this.onmessage?.({ data: JSON.stringify({ running: false, cwd: '~/code/' + r.projectName,
  state: { title: r.title, mode: r.mode, members: r.members, status: 'idle' }, history: r.history.map(([kind, text, m], i) => ({ n: i, kind, text, ts: T0 - m * MIN, ...(kind === 'ai' && { id: r.members.at(-1).id, label: r.members.at(-1).label }) })) }) }), 0); } close() {} };
