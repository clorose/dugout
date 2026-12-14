// Discord의 "/" 메뉴. 고른 것을 같은 뜻의 "!명령" 글로 바꿔 넘기므로, "!"와 "/"는 늘 똑같이 동작한다 (명령 처리는 한 곳).
// 여기에는 메뉴에 보일 이름과 설명만 둔다.
import { STYLES } from '../lib/roles.mjs';

const str = (name, description, more = {}) => ({ type: 3, name, description, max_length: 1500, ...more });
const pick = (name, description, values) => ({ type: 3, name, description, choices: values.map(v => ({ name: v, value: v })) });
const need = { required: true };
const who = (more = {}) => str('이름', '참가자 이름. 예: 클로드, 코덱스, 클로드2, 클로드:opus', more);
const DM = [0, 1]; // 서버와 봇 DM 양쪽

const LIST = [
  ...Object.entries(STYLES).map(([n, s]) => [n, n === '토론' ? '역할을 나눠서 토론하기. 비워서 보내면 어떤 토론이 있는지 알려 줍니다' : `"${s.when}" ${s.what}`, [str('주제', '무엇을 토론할까요')]]),
  ['역할', '누가 무엇을 맡았는지 보거나 바꾸기 (토론 스레드에서)', [who(), str('할일', '크리틱 같은 역할 이름이나 시킬 일. 빼려면 "없음"')]],
  ['시작', '보여 드린 역할대로 토론 시작 (시작 전 스레드에서)'],
  ['취소', '시작 전 토론 그만두기'],
  ['작업', '토론 없이 AI 하나에게 파일을 고치게 하기', [str('할일', '무엇을 시킬까요'), who()]],
  ['중단', '진행 중인 토론이나 작업 멈추기 (스레드에서)'],
  ['머지', '작업한 내용을 원래 폴더에 합치기 (작업 스레드에서)'],
  ['가져오기', '토론에서 고른 파일을 원래 폴더로 옮기기 (토론 스레드에서)'],
  ['버리기', '작업이나 토론에서 바꾼 파일 버리기 (스레드에서)'],
  ['참가자', '지금 참가자와 순서 보기'],
  ['초대', '참가자 늘리기', [who(need)]],
  ['내보내기', '참가자 빼기', [who(need)]],
  ['순서', '먼저 말할 참가자 정하기', [who(need)]],
  ['의장', '토론을 진행할 의장 보기·바꾸기 (채널에서)', [who({ description: '의장을 맡을 AI. 의장 없이 하려면 "없음"' })]],
  ['격리', '참가자가 파일을 못 읽게 하기', [who(need)]],
  ['격리해제', '참가자가 다시 파일을 읽게 하기', [who(need)]],
  ['폴더', '이 채널의 작업 폴더 보기·정하기', [str('경로', '예: ~/code/my-app, my-app, 폴더 없이 토론하려면 "없음"')]],
  ['브리핑', '안 본 답과 남은 일을 DM으로 받기', [str('시각', '매일 받을 시각. 예: 9시. 그만 받으려면 "끄기"')], DM],
  ['알림', '채팅이 끝나면 DM으로 알리기 켜고 끄기 (기본 꺼짐)', [pick('상태', '비우면 지금 상태를 봅니다', ['켜기', '끄기'])], DM],
  ['명령어', '쓸 수 있는 명령 보기'],
];
export const SLASH = LIST.map(([name, description, options = [], contexts = [0]]) => ({ type: 1, name, description, options, contexts, integration_types: [0] }));

// 메뉴에서 고른 것 → "!레드팀 주제". 값은 "!명령"이 읽는 순서로 놓는다
const ORDER = { 작업: ['이름', '할일'] };
export function slashText({ name, options = [] }) {
  const def = LIST.find(x => x[0] === name), order = ORDER[name] ?? (def?.[2] ?? []).map(o => o.name);
  return [`!${name}`, ...order.map(n => options.find(o => o.name === n)?.value).filter(v => v != null && String(v).trim())].join(' ');
}
