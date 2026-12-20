// 지어낸 데이터. 실제 프로젝트·대화가 아니다. 프로젝트 하나 = { 대화들, 서버들 }
const T0 = Date.now(), MIN = 6e4, HR = 36e5, DAY = 864e5;
const P = [
  { name: 'shop-web', sv: [['web', 5173, 1], ['server', 8000, 1]], talks: [
    { id: 'a', who: 'Claude', st: 'merge', at: 12, title: '장바구니 수량 버튼 고치기', ask: '장바구니에서 수량이 0 아래로 내려가. 고쳐 줘', files: 4, text: '수량 버튼이 0 아래로 내려가지 않게 고쳤어요.\n\n- 1에서 빼기를 누르면 "삭제할까요?"를 묻습니다\n- 수량을 바꾸면 합계가 바로 다시 계산됩니다\n\n화면에서 한번 눌러 보고 머지하세요.' },
    { id: 'b', who: 'Claude', st: 'done', at: 2880, title: '결제 화면 문구 다듬기', ask: '결제 화면 문구가 딱딱해', text: '문구를 모두 바꿨습니다.' }] },
  { name: 'api-server', sv: [['api', 8001, 0]], talks: [
    { id: 'c', who: 'Codex', st: 'waiting', at: 26, title: '주문 API가 느린 이유', ask: '주문 목록이 왜 2초나 걸려?', text: '주문마다 상품을 따로 조회하는 게 원인입니다. 주문 50개면 조회가 51번 나갑니다.\n\n한 번에 묶어 읽으면 0.2초 안쪽으로 줄어듭니다. 주문 화면만 고칠까요, 같은 문제가 있는 관리자 화면도 같이 고칠까요?' },
    { id: 'd', who: 'Claude', st: 'working', at: 3, title: '테스트 채우기', ask: '주문 취소 쪽 테스트를 채워 줘', text: '주문 취소 테스트를 쓰는 중입니다.' }] },
  { name: 'blog', sv: [['site', 4321, 0]], talks: [
    { id: 'e', who: 'Claude', st: 'waiting', at: 8, title: '글 목록을 카드형으로', ask: '글 목록을 카드형으로 바꿔 줘', text: '카드형 목록을 만들었어요.\n\n- 글마다 표지, 제목, 날짜가 보입니다\n- 표지가 없는 글은 제목만 크게 나옵니다\n\n모바일에서는 한 줄에 하나씩 보이게 했는데, 두 개씩이 나으면 말해 주세요.' }] },
  { name: 'notes-app', sv: [['web', 3000, 0]], talks: [{ id: 'f', who: 'GLM', st: 'working', at: 18, title: '검색 기능', ask: '메모 검색을 넣어 줘', text: '제목과 본문을 같이 찾는 검색을 만드는 중입니다.' }] },
  { name: 'landing', sv: [['web', 3002, 0]], talks: [{ id: 'g', who: 'Claude', st: 'done', at: 1500, title: '첫 화면 만들기', ask: '소개 페이지 첫 화면을 만들어 줘', text: '첫 화면을 만들고 머지했습니다.' }] },
  { name: 'quiz-game', sv: [['web', 3003, 0]], talks: [] },
];
const WORD = { waiting: '답 기다림', merge: '머지 대기', working: '일하는 중', done: '끝남' }, RANK = { waiting: 0, merge: 1, working: 2, done: 3 };
