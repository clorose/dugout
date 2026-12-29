// 짝 기기(lib/peers.mjs)의 1:1 채널을 이 기기 화면에서 그대로 쓴다. 채널 id = p:<기기 이름>:<그쪽 채널 id>
//   대화와 파일은 그쪽에만 있다. 화면이 채널에 보내는 요청을 그쪽 lycao에 전달하고 답을 돌려줄 뿐이다
//   그쪽이 받는 일은 lib/peer-server.mjs의 ROOM_ACTS. 토론·삭제·권한 바꾸기는 그 기기에서만 한다
import http from 'node:http';
import { loadPeers, splitPeerId, peerId, call, carryPics } from './peers.mjs';
import { isMedia, mediaHeaders, shownHeaders } from './visuals.mjs';
import { NAME } from './uploads.mjs';
import { loadTags, markArchive } from './tags.mjs';
import { tt } from './i18n.mjs';

const enc = encodeURIComponent, wait = ms => new Promise(r => setTimeout(r, ms));
export const isFarRoom = id => /^p:/.test(id ?? '');

// 목록. 5초마다 화면이 부르므로 그쪽이 느리거나 꺼져 있어도 0.7초 넘게 붙들지 않고, 지난 목록(30초까지)을 먼저 준다
const cache = new Map(); // 기기 이름 → { at(물은 때), ok(받은 때), rooms, os, job }
function ask(p, now) {
  const c = cache.get(p.name) ?? { at: 0, ok: 0, rooms: [] }; cache.set(p.name, c);
  const down = c.at > c.ok; // 지난번에 닿지 않았으면 10초에 한 번만 다시 묻고 기다리지 않는다
  if (!c.job && now - c.at > (down ? 10_000 : 1500)) c.job = call(p, 'GET', '/peer/rooms', null, 4000)
    .then(r => { c.at = c.ok = Date.now(); c.rooms = Array.isArray(r.rooms) ? r.rooms : []; c.os = r.os; }, () => { c.at = Date.now(); if (c.at === c.ok) c.at++; })
    .finally(() => { c.job = null; });
  return { c, job: down ? null : c.job };
}
export async function peerRooms({ peers = loadPeers(), now = Date.now() } = {}) {
  const got = peers.map(p => ({ p, ...ask(p, now) })), jobs = got.map(x => x.job).filter(Boolean);
  if (jobs.length) await Promise.race([Promise.all(jobs), wait(700)]);
  const tags = loadTags();
  return got.flatMap(({ p, c }) => Date.now() - c.ok > 30_000 ? [] : c.rooms.filter(r => typeof r?.id === 'string' && r.mode === 'solo').map(r => {
    const x = { ...r, id: peerId(p.name, r.id), peer: p.name, host: `${p.name}${c.os ? `-${c.os}` : ''}`, tag: null, wait: false, archived: null };
    return x.status === 'working' ? { ...x, tag: tags.tags[x.id] ?? null } : markArchive(x, { wait: x.status === 'waiting', at: x.reply?.ts }, tags); // 태그와 보관은 이 기기의 것을 쓴다
  }));
}
const stale = name => { const c = cache.get(name); if (c?.ok) c.at = 0; }; // 방금 무엇을 했으면 다음 목록은 새로 받는다

export async function tellPeerRoom(full, text) {
  const { peer, id } = splitPeerId(full); await call(peer, 'POST', `/peer/rooms/${enc(id)}/message`, { text: await carryPics(peer, text) }, 20_000); stale(peer.name);
}
// 이 기기에 없는 그림을 짝 기기에서 찾는다 → Buffer | null
export async function peerUpload(name) {
  if (!NAME.test(name)) return null;
  for (const p of loadPeers()) try {
    const r = await fetch(`${p.url}/peer/upload/${name}`, { headers: { authorization: `Bearer ${p.secret}` }, signal: AbortSignal.timeout(15_000) }); if (r.ok) return Buffer.from(await r.arrayBuffer());
  } catch {}
  return null;
}

const json = (res, code, body) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' }); res.end(typeof body === 'string' ? body : JSON.stringify(body)); };
// 대화를 이어서 받는 길. 닿지 않으면 'far'를 보내고 끊는다. 브라우저가 5초 뒤에 다시 붙는다
function relayEvents(req, res, url, headers) {
  const down = () => { if (res.headersSent) return res.end(); res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' }); res.end('retry: 5000\nevent: far\ndata: {}\n\n'); };
  const up = http.get(url, { headers: { ...headers, ...(req.headers['accept-encoding'] && { 'accept-encoding': req.headers['accept-encoding'] }) } }, r => {
    if (r.statusCode !== 200) { r.resume(); return down(); }
    const z = r.headers['content-encoding']; up.setTimeout(0);
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive', ...(z === 'gzip' && { 'content-encoding': 'gzip', vary: 'accept-encoding' }) });
    r.pipe(res); r.on('error', () => res.end());
  });
  up.setTimeout(6000, () => up.destroy(new Error('timeout'))); up.on('error', down); res.on('close', () => up.destroy());
}
// 음성·영상은 다 받아 놓고 주지 않고, 달라는 만큼만 그쪽에서 받아 흘려보낸다
function relayMedia(req, res, url, headers, name) {
  const up = http.get(url, { headers: { ...headers, ...(req.headers.range && { range: req.headers.range }) } }, r => {
    if (![200, 206, 416].includes(r.statusCode)) { r.resume(); return json(res, 404, { error: tt('err.noImage') }); }
    up.setTimeout(0); // 멈춰 둔 동안에는 받지 않는다. 그때 끊으면 안 된다
    const keep = Object.fromEntries(['content-length', 'content-range'].filter(k => r.headers[k]).map(k => [k, r.headers[k]]));
    res.writeHead(r.statusCode, { ...mediaHeaders(name.split('.').pop()), ...keep }); r.pipe(res); r.on('error', () => res.destroy());
  });
  up.setTimeout(30_000, () => up.destroy(new Error('timeout'))); up.on('error', () => res.headersSent ? res.destroy() : json(res, 502, { error: tt('err.noImage') })); res.on('close', () => up.destroy());
}
// 화면의 /api/rooms/p:<기기>:<채널>/<일> → 그쪽 /peer/rooms/<채널>/<일>
export async function relayRoom(req, res, { full, act, rest = null, search = '' }) {
  let peer, id; try { ({ peer, id } = splitPeerId(full)); } catch (e) { return json(res, 404, { error: e.message }); }
  const url = `${peer.url}/peer/rooms/${enc(id)}/${act}${rest ? `/${enc(rest)}` : ''}${search}`;
  const headers = { authorization: `Bearer ${peer.secret}`, ...(req.headers['accept-language'] && { 'accept-language': req.headers['accept-language'] }), ...(req.headers['sec-fetch-dest'] && { 'sec-fetch-dest': req.headers['sec-fetch-dest'] }) };
  if (act === 'events') return relayEvents(req, res, url, headers);
  if (act === 'shown' && rest && isMedia(rest)) return relayMedia(req, res, url, headers, rest);
  let body, n = 0; if (req.method === 'POST') { const l = []; for await (const c of req) { n += c.length; if (n > 1 << 20) return json(res, 413, { error: tt('err.badRequest') }); l.push(c); } body = Buffer.concat(l).toString('utf8') || '{}'; }
  try {
    if (act === 'message') { const b = JSON.parse(body); body = JSON.stringify({ ...b, text: await carryPics(peer, b.text ?? '') }); }
    const r = await fetch(url, { method: req.method, headers: { ...headers, ...(body && { 'content-type': 'application/json' }) }, body, signal: AbortSignal.timeout(120_000) }), out = Buffer.from(await r.arrayBuffer());
    if (body) stale(peer.name);
    // 내용의 종류는 그쪽 말을 믿지 않고 여기서 정한다. 답에 띄운 HTML은 이 기기 것과 똑같이 가둔다
    if (act === 'shown' && r.ok) { res.writeHead(200, shownHeaders(rest)); return res.end(out); }
    return json(res, r.status, out.toString('utf8'));
  } catch (e) { return json(res, 502, { error: e.name === 'SyntaxError' ? tt('err.badRequest') : ['TimeoutError', 'TypeError'].includes(e.name) ? tt('err.peerDown', { name: peer.name }) : e.message }); }
}
