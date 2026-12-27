// 서버 호출은 모두 여기를 거친다. 서버 주소나 호출 방식이 바뀌면 이 파일만 고친다
const API_BASE = ''; // 빈 값 = 화면을 준 서버
const apiUrl = path => `${API_BASE}${path}`;
// fetch처럼 Response를 돌려주고, 실패 처리는 부른 쪽이 한다. json을 주면 그 값을 JSON POST로 보낸다
const api = (path, { json, ...opts } = {}) => fetch(apiUrl(path), json === undefined ? opts : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(json), ...opts });
// 서버가 답할 때까지 되풀이한다. 던지거나 false를 돌려주면 못 받은 것이다. 머지하면 서버가 잠깐 꺼졌다 켜지므로, 한 번 못 받았다고 멈추면 화면이 빈 채로 남는다
async function until(job) { for (let ms = 300; ; ms = Math.min(ms * 2, 3000)) { try { const r = await job(); if (r !== false) return r; } catch {} await new Promise(r => setTimeout(r, ms)); } }
const apiEvents = path => new EventSource(apiUrl(path));
