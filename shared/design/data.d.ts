// 대시보드가 받는 데이터. 이 필드만 쓰고, 빠짐없이 쓴다.
// 시각(ts, since, mtime)은 밀리초 Unix 시간이다.

type Dashboard = {
  waiting: Room[];   // 답 기다림: AI가 답했는데 사용자가 아직 안 본 방
  merge: Room[];     // 머지 대기: 작업이 끝나 바뀐 파일이 남아 있는 방
  working: Room[];   // 일하는 중
  recent: Room[];    // 손댈 것이 없는 최근 방 (목록용, 최대 12개)
  agents: Agent[];   // Orca에 열려 있는 AI 채팅·터미널
};

// dugout 방: 토론(여러 AI) 또는 1:1 작업
type Room = {
  id: string;
  title: string;
  projectName: string | null;   // 프로젝트 폴더 이름. 프로젝트 없이 한 토론은 null
  mode: 'debate' | 'solo';      // 토론 | 1:1 작업
  members: { id: string; cli: string; label: string }[]; // 참가 AI (Claude, Codex, Gemini …)
  status: 'waiting' | 'merge' | 'working' | 'done' | 'new';
  speaking: string | null;      // 일하는 중일 때 지금 말하는 AI 이름
  since: number | null;         // 일하는 중일 때 지시를 보낸 시각 (얼마째 일하는지)
  reply: { label: string | null; text: string; ts: number } | null;
                                // 일하는 중이면 label '지시' + 지금 하는 지시, 아니면 마지막 답의 첫 줄
  last: { kind: 'user' | 'ai' | 'end'; label?: string; text: string; ts: number } | null;
                                // 마지막 말 전문 (답장하기 전에 읽는 용도). 수천 자일 수 있고 마크다운이다
  files: number;                // 바뀐 파일 수 (머지 대기)
  commits: number;              // 작업 중 만든 커밋 수 (머지 대기)
  mtime: number;                // 마지막으로 움직인 시각
};

// Orca의 AI 채팅·터미널
type Agent = {
  id: string;
  kind: 'chat' | 'terminal';
  agent: string;                // 'claude' 등
  title: string | null;         // 대화 제목
  projectName: string | null;
  branch: string | null;        // 작업 중인 브랜치
  status: 'working' | 'idle';
  unseen: boolean;              // 끝났는데 사용자가 아직 안 본 답이 있음
  since: number | null;         // 마지막으로 상태가 바뀐 시각 (일을 시작한 시각은 모른다)
  text: string;                 // 마지막 답 전문. 수천 자일 수 있고 마크다운이다. 일하는 중이면 직전 답
};

// 한 번에 지시: 사용자가 쓴 글을 프로젝트별로 나눈 결과 (나누기 → 확인 → 보내기)
type PlanItem = {
  path: string;                 // 프로젝트 폴더
  name: string;                 // 프로젝트 이름
  text: string;                 // 그 프로젝트에 보낼 지시 (보내기 전에 고칠 수 있다)
  merge: boolean;               // "커밋/머지해"라서 dugout이 직접 머지하는 항목
  target: { id: string; title: string; status: Room['status'] } | null; // 보낼 방. null이면 새 작업 방을 만든다
  error: string | null;         // 보낼 수 없는 이유 (예: 어느 프로젝트인지 못 찾음)
};
type SendResult = { name: string; text: string; ok: boolean; id?: string; error?: string };

// 검색: 지난 방을 제목·프로젝트 이름으로 찾는다. 30개씩 더 받는다
type Search = { total: number; rooms: Room[] };
