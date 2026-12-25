// 허들 시안이 같이 쓰는 데이터. 이름과 대화는 모두 지어낸 것이다. 주소 뒤에 ?size=empty|one|many|huge 를 붙이면 양이 바뀐다
//   projects[] n 프로젝트 번호 · name · servers 켜져 있는 개발 서버의 포트 · talks[]
//   talks[]    id · k 프로젝트 안의 번호(화면에는 "1-2") · title · ai claude|codex|agy|glm · branch
//              state ask 물어봄 | merge 합쳐도 되는지 물어봄 | allow 명령을 해도 되는지 물어봄 | new 끝났고 아직 안 봄 | working 일하는 중 | idle 본 뒤로 쉬는 중
//              min 마지막으로 말이 오간 지 몇 분 · did 내가 시킨 말 · line 마지막 답의 첫 줄(일하는 중이면 지금 하는 일)
//              need 정할 것 한 문장(ask·merge·allow만) · full 마지막 답 전문(HTML) · files 바꾼 파일(merge만) · cmd 하려는 명령(allow만)
//              tip 감독의 제안 { say 보낼 말, why 까닭 } (ask·merge·allow만. 감독을 켜 두어 미리 받아 둔 것으로 친다)
//   waits[]    when 채팅이 끝나면 then 채팅에 task를 시킨다 (맡겨 둔 일)
//   manager    mode 자율 감독(시키지 않아도 스스로 답하기) · did[] 감독이 한 일 · chat[] 감독과 나눈 말
window.HUDDLE = (() => {
  const t = (id, k, title, ai, state, min, did, line, more = {}) => ({ id, k, title, ai, state, min, did, line, branch: more.branch ?? 'main', need: null, full: `<p>${line}</p>`, files: 0, cmd: null, ...more });
  const projects = [
    { n: 1, name: '달빛농장', servers: [5173, 8080], talks: [
      t('t1', 1, '농장 배경 음악', 'agy', 'ask', 12, '배경 음악 골라 줘', '후보 여섯 곡을 두 곡으로 줄였습니다.', { branch: 'quiet-otter', need: '아침 곡과 밤 곡 중 어느 쪽으로 할까요?', tip: { say: '둘 다 넣고 시간에 따라 바꿔 주세요.', why: '한 곡만 틀면 아침 곡은 30분 뒤 귀에 걸리고 밤 곡은 수확할 때 심심하다고 합니다.' }, full: '<p>후보 여섯 곡을 들어 보고 두 곡으로 줄였습니다.</p><ul><li><b>아침 곡</b>: 밝고 빠릅니다. 밭을 갈 때 어울리는데, 30분쯤 들으면 귀에 걸립니다.</li><li><b>밤 곡</b>: 느리고 조용합니다. 오래 틀어 두기 좋은데, 수확할 때는 심심합니다.</li></ul><p>둘 다 넣고 시간에 따라 바꿀 수도 있습니다. 어느 쪽으로 할까요?</p>' }),
      t('t2', 2, '작물 모델 깎기', 'codex', 'working', 4, '당근이랑 호박 모델 만들어 줘', '호박 줄기를 다듬는 중', { branch: 'amber-crane' }),
      t('t3', 3, '상점 화면', 'claude', 'idle', 130, '상점 가격표 정리해 줘', '가격표를 맞추고 main에 합쳤습니다.') ] },
    { n: 2, name: '별자리지도', servers: [], talks: [
      t('t4', 1, '별 이름 검색', 'claude', 'merge', 3, '별 이름을 한글로도 찾게 해 줘', '별 이름을 한글로도 찾게 고쳤습니다.', { branch: 'velvet-whale', files: 3, need: '별 이름 검색을 main에 합칠까요?', tip: { say: '합쳐 주세요.', why: '검색 시험 9개가 통과했습니다.' }, full: '<p>별 이름을 한글로도 찾게 고쳤습니다.</p><ul><li>"북극성"과 "Polaris"가 같은 별로 나옵니다.</li><li>이름이 없는 별은 번호로 찾습니다.</li><li>옛 별자리 이름 4개는 뜻이 갈려서 넣지 않았습니다.</li></ul><p>검색 시험 9개가 통과했습니다. 합칠까요?</p>' }) ] },
    { n: 3, name: '골목서점', servers: [3000], talks: [
      t('t5', 1, '재고 숫자 틀리는 문제', 'claude', 'new', 26, '재고가 자꾸 마이너스로 나와. 고쳐 줘', '같은 책을 두 번 빼던 것을 고쳤습니다.', { branch: 'main', full: '<p>같은 책을 두 번 빼던 것을 고쳤습니다. 계산대와 온라인 주문이 같은 순간에 들어오면 둘 다 재고를 뺐습니다.</p><p>이미 마이너스가 된 책 7권은 그대로 두었습니다. 실제 권수를 세어 넣어야 합니다.</p>' }),
      t('t6', 2, '도서 표지 정리', 'glm', 'allow', 8, '안 쓰는 표지 그림 지워 줘', '안 쓰는 표지 214장을 찾았습니다.', { branch: 'main', cmd: 'rm covers/unused/*.webp', need: '안 쓰는 표지 214장을 지워도 될까요?', tip: { say: '지난달에 내린 책의 표지 12장은 빼고 지워 주세요.', why: '지우면 되돌릴 수 없고, 다시 팔 수도 있는 책이 섞여 있습니다.' }, full: '<p>어느 책에도 연결되지 않은 표지 214장을 찾았습니다. 모두 38MB입니다.</p><p>지우면 되돌릴 수 없어서 먼저 여쭙니다. 지난달에 내린 책의 표지 12장이 섞여 있습니다.</p>' }) ] },
    { n: 4, name: '우주정거장', servers: [4000], talks: [
      t('t7', 1, '도킹 연습 모드', 'codex', 'working', 17, '도킹 연습 모드 만들어 줘', '연습용 관제 음성을 붙이는 중', { branch: 'copper-finch' }),
      t('t8', 2, '산소 표시', 'claude', 'idle', 300, '산소 눈금 바꿔 줘', '눈금을 10단계로 바꿨습니다.') ] },
    { n: 5, name: '고양이집사', servers: [], talks: [] }, { n: 6, name: '비밀일기', servers: [], talks: [] }, { n: 7, name: '도시락주문', servers: [8090], talks: [] }, { n: 8, name: '기차여행', servers: [], talks: [] },
  ];
  const waits = [{ when: 't2', then: 't3', task: '새 작물을 상점에 넣기' }];
  const manager = { mode: '꺼짐', modes: ['꺼짐', '승인받고', '반자동', '자동'], did: [{ min: 55, talk: 't8', text: '산소 표시에 "10단계로 해 주세요"라고 답했습니다' }], chat: [] };
  const size = new URLSearchParams(location.search).get('size') ?? 'some';
  if (size === 'empty') { for (const p of projects) p.talks = []; waits.length = manager.did.length = 0; }
  if (size === 'one') { projects.splice(1); projects[0].talks.splice(1); waits.length = manager.did.length = 0; }
  const more = { many: [16, 60], huge: [120, 1200] }[size];
  if (more) {
    const S = ['idle', 'working', 'ask', 'idle', 'new', 'idle', 'merge', 'idle'], A = ['claude', 'codex', 'agy', 'glm'], base = projects.flatMap(p => p.talks);
    for (let i = projects.length; i < more[0]; i++) projects.push({ n: i + 1, name: `프로젝트${i + 1}`, servers: i % 5 ? [] : [4000 + i], talks: [] });
    for (let i = base.length; i < more[1]; i++) { const p = projects[(i * 7) % projects.length], state = S[i % S.length], from = base.find(x => x.state === state) ?? base[0]; p.talks.push({ ...from, id: `x${i}`, k: p.talks.length + 1, title: `${from.title} ${i}`, ai: A[i % 4], min: (i * 13) % 4000 }); }
  }
  const all = projects.flatMap(p => p.talks.map(x => Object.assign(x, { p })));
  return { projects, talks: all, waits, manager, talk: id => all.find(x => x.id === id), logo: ai => `../../../../discord/avatars/${ai}.png`, aiName: { claude: 'Claude', codex: 'Codex', agy: 'Antigravity', glm: 'GLM' } };
})();
