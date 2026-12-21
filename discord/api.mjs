// Discord와 직접 통신하는 부분. 의존성 없음 (REST는 fetch, 실시간 이벤트는 내장 WebSocket이라 Node 22 이상).
import { tt } from '../lib/i18n.mjs';
const API = process.env.DISCORD_API || 'https://discord.com/api/v10'; // 바꾸는 건 테스트용
const sleep = ms => new Promise(r => setTimeout(r, ms));

export class DiscordError extends Error {
  constructor(status, code, message) { super(`Discord ${status}${code ? ` (${code})` : ''}: ${message}`); this.status = status; this.code = code; }
}

export function makeRest(token) {
  // auth: false = 웹훅 실행 (주소에 웹훅 토큰이 들어 있어서 봇 토큰이 필요 없다). 오류 문구에 주소를 넣지 않는다
  return async function rest(method, path, body, { auth = true } = {}) {
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(API + path, {
        method, signal: AbortSignal.timeout(20_000),
        headers: { 'user-agent': 'DiscordBot (https://localhost, 0.1.0)', ...(auth && { authorization: `Bot ${token}` }), ...(body && { 'content-type': 'application/json' }) },
        body: body && JSON.stringify(body),
      });
      if (res.status === 204) return null;
      const data = await res.json().catch(() => ({}));
      if (res.ok) return data;
      if (res.status === 429 && attempt < 5) { await sleep((data.retry_after ?? 1) * 1000 + 100); continue; }
      throw new DiscordError(res.status, data.code, data.message ?? res.statusText);
    }
  };
}

// ---------- 게이트웨이 ----------
// 맥에서 Discord로 나가는 연결 하나로 메시지를 받는다. 끊기면 이어받고(Resume), 안 되면 새로 접속한다.
const INTENTS = 1 | 1 << 9 | 1 << 12 | 1 << 15; // 서버, 서버 메시지, DM, 메시지 내용
const FATAL = { // 닫힘 코드 → 문구 키
  4004: 'gw.badToken',
  4014: 'gw.needIntent',
  4010: 'gw.badShard', 4011: 'gw.needShard', 4012: 'gw.badApiVersion', 4013: 'gw.badIntent',
};

export function connectGateway({ token, url, onEvent, onFatal, log }) {
  let ws, beat, session = null, resumeUrl = null, seq = null, fails = 0;

  function open() {
    let acked = true, done = false;
    const sock = ws = new WebSocket(`${resumeUrl && session ? resumeUrl : url}/?v=10&encoding=json`);
    const send = (op, d) => { if (sock.readyState === WebSocket.OPEN) sock.send(JSON.stringify({ op, d })); };
    // 닫기 응답을 기다리지 않고 바로 다음 연결을 연다 (잠자기에서 깬 뒤의 죽은 연결은 응답이 없다)
    const retry = (why, wait) => {
      if (done) return;
      done = true; clearTimeout(beat); clearTimeout(opening);
      try { sock.close(4000); } catch {}
      wait ??= Math.min(60_000, 1000 * 2 ** fails++);
      log(tt('gw.retry', { why, sec: Math.round(wait / 1000) }));
      setTimeout(open, wait);
    };
    const opening = setTimeout(() => retry(tt('gw.noResponse')), 30_000);
    const heartbeat = every => {
      if (!acked) return retry(tt('gw.noResponse'));
      acked = false; send(1, seq);
      beat = setTimeout(heartbeat, every, every);
    };
    sock.onmessage = ev => {
      if (done) return;
      const { op, d, s, t } = JSON.parse(ev.data);
      if (s != null) seq = s;
      if (op === 10) {
        beat = setTimeout(heartbeat, d.heartbeat_interval * Math.random(), d.heartbeat_interval);
        if (session) send(6, { token, session_id: session, seq });
        else send(2, { token, intents: INTENTS, properties: { os: process.platform, browser: 'duggle', device: 'duggle' } });
      } else if (op === 11) acked = true;
      else if (op === 1) send(1, seq);
      else if (op === 7) retry(tt('gw.requested'), 0);
      else if (op === 9) { if (!d) { session = null; seq = null; } retry(tt('gw.sessionExpired'), 1000 + Math.random() * 4000); }
      else if (op === 0) {
        if (t === 'READY') { session = d.session_id; resumeUrl = d.resume_gateway_url; }
        if (t === 'READY' || t === 'RESUMED') { fails = 0; clearTimeout(opening); }
        onEvent(t, d);
      }
    };
    sock.onerror = () => retry(tt('gw.connError'));
    sock.onclose = ev => {
      if (done) return;
      if (FATAL[ev.code]) { done = true; clearTimeout(beat); clearTimeout(opening); return onFatal(tt(FATAL[ev.code])); }
      if (ev.code === 4007 || ev.code === 4009) { session = null; seq = null; }
      retry(ev.code);
    };
  }
  open();
}
