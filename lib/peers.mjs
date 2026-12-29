// lycao끼리 통신: 다른 기기(WSL, 다른 맥, 리눅스)의 lycao와 짝을 지어 그쪽 열린 세션을 이쪽 화면에서 보고 답장한다.
//   기본은 꺼짐. 그 기기에서 `lycao pair`를 해야 듣기 시작하고, 이 기기에서 `lycao join <코드>`를 해야 붙는다
//   길: Tailscale 주소(100.64.0.0/10)로 직접 HTTP. 내용은 Tailscale(WireGuard)이 암호화한다. 중계 서버는 없다
//   인증: 짝 코드에 든 비밀 값(32바이트)을 Authorization: Bearer로 보낸다. 그쪽이 받는 것은 lib/peer-server.mjs에 적혀 있다
//   이 기기가 듣는 설정 <ROOT>/peer.json { on, bind, port, address, secret } (0600)
//   이 기기가 붙은 곳   <ROOT>/peers.json [{ name, url, secret }] (0600)
import { readFileSync, writeFileSync, mkdirSync, renameSync, chmodSync } from 'node:fs';
import { join as pjoin } from 'node:path';
import { randomBytes } from 'node:crypto';
import { hostname, networkInterfaces } from 'node:os';
import { ROOT } from './room.mjs';
import { tt } from './i18n.mjs';
import { uploadPath } from './uploads.mjs';

export const PEER_PORT = 4748;
const CONF = () => pjoin(ROOT, 'peer.json');
const LIST = () => pjoin(ROOT, 'peers.json');
function readJson(f, d) { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return d; } }
function writeJson(f, v) { mkdirSync(ROOT, { recursive: true }); writeFileSync(f + '.tmp', JSON.stringify(v, null, 2), { mode: 0o600 }); renameSync(f + '.tmp', f); chmodSync(f, 0o600); }

export const NAME_RE = /^[\w.-]{1,40}$/;
export const loadPeerConf = () => { const c = readJson(CONF(), null); return c?.on && typeof c.secret === 'string' && c.secret.length >= 32 ? c : null; };
export const loadPeers = () => [readJson(LIST(), [])].flat().filter(p => NAME_RE.test(p?.name ?? '') && /^https?:\/\//.test(p?.url ?? '') && typeof p?.secret === 'string');

// 이 기기의 Tailscale 주소 (100.64.0.0/10). 없으면 null
export function tailscaleAddress(ifaces = networkInterfaces()) {
  for (const list of Object.values(ifaces)) for (const a of list ?? []) {
    if (a.family !== 'IPv4' && a.family !== 4) continue;
    const [x, y] = a.address.split('.').map(Number);
    if (x === 100 && y >= 64 && y <= 127) return a.address;
  }
  return null;
}
const isLoopback = a => /^127\./.test(a) || a === '::1' || a === 'localhost';

// 짝 코드: dugout1:<base64url JSON { u: 주소, k: 비밀 값, n: 이 기기 이름 }>
export const encodeCode = o => 'dugout1:' + Buffer.from(JSON.stringify(o)).toString('base64url');
export function decodeCode(code) {
  const m = String(code ?? '').trim().match(/^dugout1:([\w-]+)$/);
  if (!m) throw new Error(tt('err.pairNotCode'));
  let o; try { o = JSON.parse(Buffer.from(m[1], 'base64url').toString('utf8')); } catch { throw new Error(tt('err.pairUnreadable')); }
  if (!/^http:\/\/[\w.:[\]-]+$/.test(o?.u ?? '') || typeof o.k !== 'string' || o.k.length < 32) throw new Error(tt('err.pairInvalid'));
  return { url: o.u, secret: o.k, name: typeof o.n === 'string' && NAME_RE.test(o.n) ? o.n : null };
}

// 이 기기가 듣기 시작한다 → 짝 코드. bind = 들을 주소(기본: Tailscale 주소), address = 상대가 부를 주소(기본: bind)
//   모든 주소(0.0.0.0)로는 듣지 않는다. 이 기기의 AI에 답장할 수 있는 통로라서 내 기기끼리만 열어야 한다
const isAnyBind = a => {
  const s = String(a ?? '').trim().replace(/^\[|\]$/g, '');
  if (!s) return true;
  if (s === '0' || s === '0.0.0.0' || s === '::' || s === '::0') return true;
  if (/^0+(?:\.0+){0,3}$/.test(s)) return true;
  if (s.includes(':') && /^[0:]+$/.test(s)) return true;
  return false;
};
export function pair({ bind, address, port = PEER_PORT, rotate = false, name = hostname().split('.')[0] } = {}) {
  bind ??= tailscaleAddress();
  if (!bind) throw new Error(tt('err.noTailscale'));
  if (isAnyBind(bind)) throw new Error(tt('err.bindAll'));
  const old = readJson(CONF(), {});
  const secret = !rotate && typeof old.secret === 'string' && old.secret.length >= 32 ? old.secret : randomBytes(32).toString('hex');
  const conf = { on: true, bind, port: Number(port) || PEER_PORT, address: address ?? bind, secret };
  writeJson(CONF(), conf);
  const host = conf.address.includes(':') ? `[${conf.address}]` : conf.address;
  return { conf, code: encodeCode({ u: `http://${host}:${conf.port}`, k: secret, n: NAME_RE.test(name) ? name : 'lycao' }), loopback: isLoopback(bind) };
}
export function unpairSelf() { const c = readJson(CONF(), null); if (c) writeJson(CONF(), { ...c, on: false }); }

// 상대에게 묻기
export async function call(peer, method, path, body, timeout = 5000) {
  const r = await fetch(peer.url + path, {
    method, headers: { authorization: `Bearer ${peer.secret}`, ...(body && { 'content-type': 'application/json' }) },
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(timeout),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? `${peer.name ?? peer.url}: ${r.status}`);
  return j;
}

// 이 기기가 붙는다: 코드로 한 번 물어보고 되면 저장한다
export async function join(code, { name } = {}) {
  const c = decodeCode(code);
  const ping = await call(c, 'GET', '/peer/ping').catch(e => { throw new Error(tt('err.peerUnreachable', { url: c.url, msg: e.message })); });
  name = name ?? c.name ?? ping.name ?? 'peer';
  if (!NAME_RE.test(name)) throw new Error(tt('err.peerName'));
  const list = loadPeers().filter(p => p.name !== name && p.url !== c.url);
  writeJson(LIST(), [...list, { name, url: c.url, secret: c.secret }]);
  return { name, url: c.url, os: ping.os };
}
export function unjoin(name) {
  const list = loadPeers(); if (!list.some(p => p.name === name)) throw new Error(tt('err.peerNotPaired', { name }));
  writeJson(LIST(), list.filter(p => p.name !== name));
}

// 세션 id: p:<기기 이름>:<그쪽 id>
export const peerId = (name, id) => `p:${name}:${id}`;
export function splitPeerId(id) {
  const m = String(id).match(/^p:([\w.-]{1,40}):(.+)$/);
  const peer = m && loadPeers().find(p => p.name === m[1]);
  if (!peer) throw new Error(tt('err.peerNotSession'));
  return { peer, id: m[2] };
}

// 붙은 기기들의 열린 세션. 화면이 5초마다 부르므로 그쪽이 느려도 0.7초 넘게 기다리지 않고 지난 목록(30초까지)을 준다
//   지난번에 닿지 않은 기기는 10초에 한 번만 다시 묻고 기다리지 않는다. 꺼진 기기 하나 때문에 목록 전체가 늦어지지 않게 한다 (채널은 lib/peer-rooms.mjs)
const last = new Map(), WAIT = 700; // 기기 이름 → { at(물은 때), ok(받은 때), list, down, job }
export async function peerSessions({ peers = loadPeers(), now = Date.now() } = {}) {
  const all = await Promise.all(peers.map(async p => {
    let c = last.get(p.name); if (!c || c.url !== p.url) last.set(p.name, c = { url: p.url, at: 0, ok: 0, list: [], down: false, job: null });
    if (!c.job && (!c.down || now - c.at >= 10_000)) { c.at = now; c.job = ask(p, c, now).then(() => { c.down = false; }, () => { c.down = true; }).finally(() => { c.job = null; }); }
    if (c.job && !c.down) { let t; await Promise.race([c.job, new Promise(r => { t = setTimeout(r, WAIT); })]); clearTimeout(t); }
    return c.ok && now - c.ok < 30_000 ? c.list : [];
  }));
  return all.flat();
}
async function ask(p, c, now) {
  const { sessions, os } = await call(p, 'GET', '/peer/sessions', null, 4000);
  const label = `${p.name}${os ? `-${os}` : ''}`;
  c.list = (sessions ?? []).map(x => ({ ...x, id: peerId(p.name, x.id), via: x.source, source: 'peer', peer: p.name, host: label, where: label, claudeId: null, farClaudeId: x.claudeId ?? null, attach: null }));
  c.ok = now;
}
const enc = encodeURIComponent;
export async function peerDetail(full) {
  const { peer, id } = splitPeerId(full);
  const d = await call(peer, 'GET', `/peer/sessions/${enc(id)}`).catch(() => null);
  return d && { ...d, ...(d.options && { options: { ...d.options, perms: [] } }), id: full, via: d.source, source: 'peer', peer: peer.name, host: peer.name, attach: null };
}
export async function peerHistory(full, key, before) { const { peer, id } = splitPeerId(full); return call(peer, 'GET', `/peer/sessions/${enc(id)}/history?key=${enc(key ?? '')}&before=${Number(before) || 0}`); }
export async function peerSend(full, text) { const { peer, id } = splitPeerId(full); return call(peer, 'POST', `/peer/sessions/${enc(id)}/message`, { text: await carryPics(peer, text) }); }
// 말에 붙인 그림은 그쪽 기기에 먼저 보내고, 그쪽 경로로 바꾼다. 이 기기의 경로로는 그쪽 AI가 열지 못한다
const PIC = /(\[(?:이미지|Image|画像|图片): )[^\]\s]*\/uploads\/(\d{8}-\d{6}-[0-9a-f]{8}\.(?:png|jpg|gif|webp))\]/g;
export async function carryPics(peer, text) {
  const far = new Map();
  for (const [, , name] of String(text).matchAll(PIC)) {
    const f = uploadPath(name); if (!f || far.has(name)) continue;
    const r = await fetch(`${peer.url}/peer/upload/${name}`, { method: 'POST', headers: { authorization: `Bearer ${peer.secret}`, 'content-type': 'application/octet-stream' }, body: readFileSync(f), signal: AbortSignal.timeout(60_000) }), j = await r.json().catch(() => ({}));
    if (!r.ok || !j.path) throw new Error(j.error ?? `${peer.name}: ${r.status}`); far.set(name, j.path);
  }
  return String(text).replace(PIC, (m, head, name) => far.has(name) ? `${head}${far.get(name)}]` : m);
}
// 권한은 보내지 않는다. 다른 기기에서 이 AI가 할 수 있는 범위를 넓히지 못하게 받는 쪽도 무시한다
export async function peerOptions(full, { model, effort } = {}) { const { peer, id } = splitPeerId(full); return call(peer, 'POST', `/peer/sessions/${enc(id)}/options`, { model, effort }, 20_000); }
export async function peerKey(full, key) { const { peer, id } = splitPeerId(full); return call(peer, 'POST', `/peer/sessions/${enc(id)}/keys`, { key }); }
export async function peerStop(full) { const { peer, id } = splitPeerId(full); return call(peer, 'POST', `/peer/sessions/${enc(id)}/stop`, {}, 20_000); }
export async function peerStopTask(full, task) { const { peer, id } = splitPeerId(full); return call(peer, 'POST', `/peer/sessions/${enc(id)}/stop-task`, { task }, 20_000); }
export async function peerClose(full) { const { peer, id } = splitPeerId(full); return call(peer, 'POST', `/peer/sessions/${enc(id)}/close`, {}); }
