// 서버 호출은 모두 여기를 거친다. 서버 주소나 호출 방식이 바뀌면 이 파일만 고친다
const API_BASE = ''; // 빈 값 = 화면을 준 서버
const apiUrl = path => `${API_BASE}${path}`;
// fetch처럼 Response를 돌려주고, 실패 처리는 부른 쪽이 한다. json을 주면 그 값을 JSON POST로 보낸다
const api = (path, { json, ...opts } = {}) => fetch(apiUrl(path), json === undefined ? opts : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(json), ...opts });
const apiEvents = path => new EventSource(apiUrl(path));
