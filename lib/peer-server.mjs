// duggle끼리 통신의 듣는 쪽 (lib/peers.mjs). `duggle pair`로 켠 기기에서만 연다
//   받는 것: 이 기기 열린 세션의 목록·대화·답장·모델과 노력 수준·키·끝내기. 방, 파일, 명령 실행, 세션 띄우기는 받지 않는다
//   비밀 값이 맞지 않으면 아무것도 답하지 않는다(401). 설정은 5초마다 다시 읽어서, pair·끄기가 서버를 다시 켜지 않아도 반영된다
import http from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { hostname, release } from 'node:os';
import { readFileSync } from 'node:fs';
import { loadPeerConf } from './peers.mjs';
import { collectSessions, sessionDetail, sessionHistory, keyToSession, closeSession, stopSession, setSessionOptions } from './live.mjs';
import { say } from './queue.mjs';
import { tt } from './i18n.mjs';

const json = (res, code, body) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(body)); };
const readBody = req => new Promise(r => { let b = '', n = 0; req.on('data', d => { n += d.length; if (n < 1 << 20) b += d; }); req.on('end', () => { try { r(JSON.parse(b || '{}')); } catch { r({}); } }); });
const OS = (() => { if (process.platform === 'darwin') return 'mac'; try { if (/microsoft/i.test(readFileSync('/proc/version', 'utf8')) || /microsoft/i.test(release())) return 'wsl'; } catch {} return 'linux'; })();

function authed(req, secret) {
  const m = String(req.headers.authorization ?? '').match(/^Bearer (\S+)$/);
  if (!m) return false;
  const a = Buffer.from(m[1]), b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

// 다른 기기에 보여 줄 세션: 이 기기 것만 (붙은 기기·SSH로 가져온 것은 빼서 돌고 돌지 않게)
const local = x => !['peer', 'remote'].includes(x.source);

export function peerHandler(secret) {
  return async (req, res) => {
    if (!authed(req, secret)) return json(res, 401, { error: tt('err.pairMismatch') });
    const url = new URL(req.url, 'http://x'), p = url.pathname;
    try {
      if (req.method === 'GET' && p === '/peer/ping') return json(res, 200, { name: hostname().split('.')[0], os: OS });
      if (req.method === 'GET' && p === '/peer/sessions') return json(res, 200, { os: OS, sessions: (await collectSessions({ peers: false })).filter(local) });
      const m = p.match(/^\/peer\/sessions\/([^/]+)(?:\/(message|options|keys|stop|close|history))?$/);
      if (m) {
        const id = decodeURIComponent(m[1]), act = m[2];
        if (/^(p|r):/.test(id)) return json(res, 404, { error: tt('err.noSessionShort') });
        if (req.method === 'GET' && !act) { const d = await sessionDetail(id); return d ? json(res, 200, d) : json(res, 404, { error: tt('err.noSession') }); }
        if (req.method === 'GET' && act === 'history') { const h = await sessionHistory(id, url.searchParams.get('key'), Math.max(0, Number(url.searchParams.get('before')) || 0)); return h ? json(res, 200, h) : json(res, 404, { error: tt('err.noHistory') }); }
        if (req.method === 'POST' && act === 'message') return json(res, 200, await say(id, (await readBody(req)).text));
        if (req.method === 'POST' && act === 'options') { const { model, effort } = await readBody(req); return json(res, 200, await setSessionOptions(id, { model, effort })); }
        if (req.method === 'POST' && act === 'keys') return json(res, 200, await keyToSession(id, (await readBody(req)).key));
        if (req.method === 'POST' && act === 'stop') return json(res, 200, await stopSession(id));
        if (req.method === 'POST' && act === 'close') return json(res, 200, await closeSession(id));
      }
      return json(res, 404, { error: 'not found' });
    } catch (e) { return json(res, 400, { error: e.message }); }
  };
}

// 설정을 따라 듣기를 켜고 끈다 → 멈추는 함수
export function watchPeer({ log = console.log } = {}) {
  let srv = null, key = '';
  const sync = () => {
    const c = loadPeerConf(), k = c ? `${c.bind}:${c.port}:${c.secret}` : '';
    if (k === key) return;
    key = k;
    if (srv) { srv.close(); srv.closeAllConnections?.(); srv = null; }
    if (!c) return;
    const s = http.createServer(peerHandler(c.secret));
    s.on('error', e => { log(tt('peer.listenFailed', { bind: c.bind, port: c.port, msg: e.message })); key = ''; });
    s.listen(c.port, c.bind, () => log(tt('peer.listening', { bind: c.bind, port: c.port })));
    srv = s;
  };
  sync();
  const t = setInterval(sync, 5000); t.unref();
  return () => { clearInterval(t); srv?.close(); };
}
