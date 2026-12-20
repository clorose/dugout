// 허들 화면이 받는 데이터. 이 필드만 쓰고, 빠짐없이 쓴다. 예시 값은 data.js의 window.HUDDLE.

export type Agent = 'claude' | 'codex' | 'agy' | 'opencode' | 'glm';
export type Tag = 'red' | 'orange' | 'yellow' | 'green' | 'blue' | 'purple' | null;

// 프로젝트 안의 대화 하나
export interface Talk {
  kind: 'room' | 'session';   // room = duggle 안의 채널, session = 터미널 등에 열린 AI 세션
  id: string;
  title: string;
  agents: Agent[];            // 그 대화의 AI. 토론이면 여럿
  debate: boolean;            // 토론인지 (여럿이 말하는 채널)
  // blocked = 허락 기다림, waiting = 입력 대기, merge = 머지 대기, working = 일하는 중
  status: 'blocked' | 'waiting' | 'merge' | 'working';
  ask: boolean;               // 답이 나에게 묻는 말로 끝났다 → 상태 낱말은 "물어봄"
  line: string;               // 마지막 답의 한 줄, 또는 AI가 물은 말. 비어 있을 수 있다
  draft: string;              // 답장 초안. 없으면 ''
  brief: boolean;             // line이 브리핑으로 정리한 글인지
  unseen: boolean;            // 아직 안 본 답인지
  tag: Tag;                   // 사용자가 붙인 색 점
  at: number;                 // 마지막 답 시각 (ms). 일하는 중이면 시간을 보이지 않는다
  files?: number;             // 머지 대기일 때 바뀐 파일 수
  canReply: boolean;          // false면 보기만 되고 여기서는 보낼 수 없다
}

// 프로젝트 한 줄. talks가 비면 조용한 프로젝트
export interface Row {
  n: number | null;           // 번호. 프로젝트의 고정 자리. null = 프로젝트 없는 대화 묶음 (맨 끝)
  name: string | null;
  talks: Talk[];              // 주어진 순서대로 보인다
  target: { kind: 'room' | 'session'; id: string } | null; // 이 번호로 지시하면 받을 대화
  servers: number[];          // 켜진 서버 포트
}

// 감독(AI)이 사용자 대신 대화를 읽고 답한 일
export interface Job {
  id: string;
  project: string;            // Row.name
  target: { kind: 'room' | 'session'; id: string; title: string };
  ask: string;                // 사용자가 쓴 말
  by: string;                 // 감독을 맡은 모델 (How.key)
  // working = 감독이 보는 중, sent = 보냄, held = 보내지 않고 사용자에게 물음, failed = 실패
  status: 'working' | 'sent' | 'held' | 'failed';
  report?: string;            // 사용자에게 하는 보고
  reply?: string;             // sent면 보낸 말, held면 추천 답장
  at: number;
}

// 보내는 방법
export interface How { key: string; label: string; hint: string } // key ''는 쓴 말 그대로

// [나누기] 뒤 확인할 항목 하나
export interface PlanItem {
  text: string;               // 보낼 지시 (고칠 수 있다)
  name: string | null;        // 보낼 프로젝트. null이면 사용자가 골라야 한다
  candidates: string[];       // 프로젝트 후보 (애매할 때)
  guess: boolean;             // AI가 고른 곳인지 → "여기 맞아? AI가 고른 곳입니다 · why"
  why: string;
  by: string;                 // How.key
  merge: boolean;             // true면 보내지 않고 그 작업을 바로 머지한다
  dest: { kind: 'session' | 'room' | 'new'; title: string; status?: 'working' | 'blocked' } | null; // 받을 대화. new = 새 작업 채널
  dests: { kind: 'session' | 'room'; title: string; status?: 'working' | 'blocked' }[];             // 고를 수 있는 다른 대화
  error: string | null;       // 보낼 수 없는 까닭
  alias: string | null;       // 값이 있으면: 다음부터 "alias"라고 하면 name으로 보내기 (체크)
}

export interface Huddle {
  now: number;                // 지금 시각 (ms). "3분 전"은 now - at으로 만든다
  rows: Row[];
  jobs: Job[];
  hows: How[];
  briefing: boolean;          // 브리핑을 정리하는 중인지
  plan: PlanItem[];           // 확인 장면에서 쓸 예시
  planInput: string;          // 그 plan을 만든, 사용자가 입력칸에 쓴 글
}
