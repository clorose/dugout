// lycao끼리 통신의 듣는 쪽 (lib/peers.mjs). `lycao pair`로 켠 기기에서만 연다
//   받는 것: 이 기기 열린 세션의 목록·대화·답장·모델과 노력 수준·키·끝내기, 1:1 채널의 목록·대화·답장(ROOM_ACTS), 말에 붙인 그림
//   토론·코치·지우기·권한 바꾸기·파일·명령 실행·세션 띄우기는 받지 않는다
//   비밀 값이 맞지 않으면 아무것도 답하지 않는다(401). 설정은 5초마다 다시 읽어서, pair·끄기가 서버를 다시 켜지 않아도 반영된다
import http from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { hostname, release } from 'node:os';
import { readFileSync } from 'node:fs';
import { loadPeerConf } from './peers.mjs';
import { collectSessions, sessionDetail, sessionHistory, keyToSession, closeSession, stopSession, stopSessionTask, setSessionOptions } from './live.mjs';
import { say } from './queue.mjs';
import { indexedRooms } from './dashboard.mjs';
import { ROOT, isRoom, loadState } from './room.mjs';
import { MAX_UPLOAD, putUpload, uploadPath } from './uploads.mjs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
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

// 1:1 채널에서 받는 일. 권한을 넓히거나(perm) 지우거나(delete) 토론으로 바꾸는 것(switch)은 그 기기에서만 한다
const ROOM_ACTS = { GET: ['events', 'context', 'commands', 'before', 'part', 'find', 'merge', 'shown'], POST: ['seen', 'message', 'queue', 'stop', 'stop-task', 'unask', 'answer', 'model', 'title', 'merge', 'discard'] };
const soloRoom = id => { if (!/^[\p{L}\p{N}._-]+$/u.test(id) || id.includes('..') || id.startsWith('.')) return false; const dir = join(ROOT, id), st = isRoom(dir) && loadState(dir); return !!st && st.mode === 'solo' && !st.coach; };

// rooms = 채널 하나를 다루는 함수 (ui/server.mjs roomRoute). 없으면 채널은 받지 않는다
export function peerHandler(secret, { rooms = null } = {}) {
  return async (req, res) => {
    if (!authed(req, secret)) return json(res, 401, { error: tt('err.pairMismatch') });
    const url = new URL(req.url, 'http://x'), p = url.pathname;
    try {
      if (req.method === 'GET' && p === '/peer/ping') return json(res, 200, { name: hostname().split('.')[0], os: OS });
      if (req.method === 'GET' && p === '/peer/sessions') return json(res, 200, { os: OS, sessions: (await collectSessions({ peers: false })).filter(local) });
      if (rooms && req.method === 'GET' && p === '/peer/rooms') return json(res, 200, { os: OS, rooms: indexedRooms().filter(r => r.mode === 'solo') });
      const rm = rooms && p.match(/^\/peer\/rooms\/([^/]+)\/([a-z-]+)(\/[^/]+)?$/);
      if (rm) {
        if (!ROOM_ACTS[req.method]?.includes(rm[2]) || !!rm[3] !== (rm[2] === 'shown') || !soloRoom(decodeURIComponent(rm[1]))) return json(res, 404, { error: tt('err.noRoom') });
        url.pathname = `/api/rooms/${rm[1]}/${rm[2]}${rm[3] ?? ''}`; return await rooms(req, res, url);
      }
      const up = p.match(/^\/peer\/upload\/([^/]+)$/);
      if (up && req.method === 'GET') { const f = uploadPath(up[1]); if (!f) return json(res, 404, { error: tt('err.noImage') }); res.writeHead(200, { 'content-type': 'application/octet-stream' }); return res.end(await readFile(f)); }
      if (up && req.method === 'POST') {
        const l = []; let n = 0; for await (const c of req) { n += c.length; if (n > MAX_UPLOAD) return json(res, 413, { error: tt('err.uploadTooBig') }); l.push(c); }
        return json(res, 200, { path: putUpload(up[1], Buffer.concat(l)) });
      }
      const m = p.match(/^\/peer\/sessions\/([^/]+)(?:\/(message|options|keys|stop|stop-task|close|history))?$/);
      if (m) {
        const id = decodeURIComponent(m[1]), act = m[2];
        if (/^(p|r):/.test(id)) return json(res, 404, { error: tt('err.noSessionShort') });
        if (req.method === 'GET' && !act) { const d = await sessionDetail(id); return d ? json(res, 200, d) : json(res, 404, { error: tt('err.noSession') }); }
        if (req.method === 'GET' && act === 'history') { const h = await sessionHistory(id, url.searchParams.get('key'), Math.max(0, Number(url.searchParams.get('before')) || 0)); return h ? json(res, 200, h) : json(res, 404, { error: tt('err.noHistory') }); }
        if (req.method === 'POST' && act === 'message') return json(res, 200, await say(id, (await readBody(req)).text));
        if (req.method === 'POST' && act === 'options') { const { model, effort } = await readBody(req); return json(res, 200, await setSessionOptions(id, { model, effort })); }
        if (req.method === 'POST' && act === 'keys') return json(res, 200, await keyToSession(id, (await readBody(req)).key));
        if (req.method === 'POST' && act === 'stop') return json(res, 200, await stopSession(id));
        if (req.method === 'POST' && act === 'stop-task') return json(res, 200, await stopSessionTask(id, (await readBody(req)).task));
        if (req.method === 'POST' && act === 'close') return json(res, 200, await closeSession(id));
      }
      return json(res, 404, { error: 'not found' });
    } catch (e) { return res.headersSent ? res.end() : json(res, 400, { error: e.message }); }
  };
}

// 설정을 따라 듣기를 켜고 끈다 → 멈추는 함수
export function watchPeer({ log = console.log, rooms = null } = {}) {
  let srv = null, key = '';
  const sync = () => {
    const c = loadPeerConf(), k = c ? `${c.bind}:${c.port}:${c.secret}` : '';
    if (k === key) return;
    key = k;
    if (srv) { srv.close(); srv.closeAllConnections?.(); srv = null; }
    if (!c) return;
    const s = http.createServer(peerHandler(c.secret, { rooms }));
    s.on('error', e => { log(tt('peer.listenFailed', { bind: c.bind, port: c.port, msg: e.message })); key = ''; });
    s.listen(c.port, c.bind, () => log(tt('peer.listening', { bind: c.bind, port: c.port })));
    srv = s;
  };
  sync();
  const t = setInterval(sync, 5000); t.unref();
  return () => { clearInterval(t); srv?.close(); };
}
