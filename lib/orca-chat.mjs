// 열린 Orca 채팅의 모델·노력 수준·권한을 읽고 바꾸고, 하던 답을 멈춘다. 채팅에 글을 남기지 않고, Orca 화면의 버튼과 같은 요청(agentSession.setOption, cancel)을 Orca 앱에 보낸다.
// `orca` 명령에는 이미 연 채팅의 모델을 바꾸거나 멈추는 것이 없어서 앱의 로컬 소켓에 직접 묻는다. 공개된 기능이 아니라 Orca 업데이트로 바뀔 수 있고,
// 그때는 chatOptions가 null을 돌려주어 화면은 보여 주기만 한다.
//   기본은 꺼짐이다. 사용자가 무엇을 읽는지 보고 허락해야(setOrcaLink) 접속 정보를 읽는다. 꺼져 있거나 설정을 못 읽으면 그 파일을 열지도 않는다
//   접속 토큰은 Orca가 이 컴퓨터에 써 둔 orca-runtime.json에서 요청할 때마다 읽어 그 소켓에만 보낸다. 저장·출력하지 않고 오류 글에도 넣지 않는다
//   DUGOUT_ORCA_RUNTIME = 그 파일의 위치. DUGOUT_ORCA만 바꿔 두었으면(시험, 임시 서버) 진짜 Orca에 붙지 않게 쓰지 않는다
import { readFileSync, writeFileSync, renameSync, mkdirSync, statSync } from 'node:fs';
import { createConnection } from 'node:net';
import { createHash, randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';
import { ROOT } from './room.mjs';
import { EFFORTS } from './effort.mjs';
import { tt } from './i18n.mjs';

const FILE = () => join(ROOT, 'orca-chat.json'); // { on: true }
export function orcaLinkOn() { try { return JSON.parse(readFileSync(FILE(), 'utf8')).on === true; } catch { return false; } }
export function setOrcaLink(on) {
  mkdirSync(ROOT, { recursive: true });
  writeFileSync(FILE() + '.tmp', JSON.stringify({ on: on === true }), { mode: 0o600 }); renameSync(FILE() + '.tmp', FILE());
  return { on: orcaLinkOn() };
}

const runtimeFile = () => process.env.DUGOUT_ORCA_RUNTIME ?? (process.env.DUGOUT_ORCA ? null
  : process.platform === 'darwin' ? join(homedir(), 'Library/Application Support/orca/orca-runtime.json')
  : join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'orca/orca-runtime.json'));

// 남이 만들어 둔 소켓에 토큰을 보내지 않게, 폴더가 내 것이고 남이 쓸 수 없는지 본다
const mine = file => { const s = statSync(dirname(file)); return s.uid === process.getuid?.() && !(s.mode & 0o022); };
function runtime() {
  if (!orcaLinkOn()) return null;
  try {
    const file = runtimeFile(), m = JSON.parse(readFileSync(file, 'utf8')), sock = m.transports.find(t => t.kind === 'unix').endpoint;
    return m.authToken && mine(file) && mine(sock) ? { token: m.authToken, sock } : null;
  } catch { return null; }
}
function rpc(method, params, timeout = 5000) {
  return new Promise((resolve, reject) => {
    const r = runtime(), off = () => reject(new Error(tt(orcaLinkOn() ? 'err.orcaNoLink' : 'err.orcaLinkOff'))); if (!r) return off();
    const s = createConnection(r.sock), id = randomUUID(); let buf = '';
    s.setEncoding('utf8'); s.setTimeout(timeout, () => { s.destroy(); off(); });
    s.on('error', off); s.on('close', off);
    s.on('connect', () => s.write(`${JSON.stringify({ id, authToken: r.token, method, params })}\n`));
    s.on('data', d => {
      buf += d;
      for (let i; (i = buf.indexOf('\n')) >= 0; buf = buf.slice(i + 1)) {
        let f; try { f = JSON.parse(buf.slice(0, i)); } catch { continue; }
        if (f?.id !== id) continue; // 기다리라는 표시(_keepalive)
        s.end();
        return f.ok ? resolve(f.result) : reject(new Error(f.error?.message ?? tt('err.orcaRefused')));
      }
    });
  });
}

// 권한 이름: duggle(lib/perm.mjs) ↔ Orca. AI마다 되는 것은 Orca의 agent-chat-permission-support와 같다
const PERM = { ask: 'ask', edit: 'accept-edits', auto: 'auto', full: 'full-access' };
const PERMS_OF = { claude: ['ask', 'edit', 'auto', 'full'], agy: ['ask', 'edit', 'auto', 'full'], codex: ['ask', 'auto', 'full'], opencode: ['ask', 'full'] };
const isId = id => /^[\w-]+$/.test(id ?? '');

// → { model, effort, perm, models: [{ id, name, efforts }], perms } | null(Orca에 닿지 않거나 채팅이 아니다)
export async function chatOptions(id, agent) {
  if (!isId(id)) return null;
  let r; try { r = await rpc('agentSession.options', { sessionId: id }); } catch { return null; }
  const cur = r?.current; if (!cur) return null;
  let all = Array.isArray(r.models) ? r.models : [];
  // 막 연 채팅은 아직 지금 모델 하나만 안다. 그때는 Orca가 그 AI에 대해 알고 있는 목록을 받는다
  if (r.modelsKnown === false) { const c = await rpc('agentSession.modelCatalog', { agent: agent === 'agy' ? 'antigravity' : agent, sessionId: id }).catch(() => null); if (c?.models?.length) all = c.models; }
  // 별칭(opus → claude-opus-5-6)은 가리키는 모델 하나로 보인다
  const real = m => all.find(x => x.id === m.resolvedModel) ?? m, now = all.find(m => m.id === cur.model);
  return {
    model: (now ? real(now).id : cur.model) ?? null, effort: cur.effort ?? null,
    perm: Object.keys(PERM).find(k => PERM[k] === cur.permissionMode) ?? null,
    models: all.filter(m => real(m) === m).map(m => ({ id: m.id, name: m.label ?? m.id, efforts: EFFORTS.filter(e => m.efforts?.some(x => x.value === e)) })),
    perms: cur.permissionMode ? PERMS_OF[agent] ?? [] : [],
  };
}

// 대화 하나에 시키는 요청. fields = 요청마다 다른 값
// Orca가 같은 요청인지 가리는 값: 키를 정렬한 JSON의 sha256
const canon = v => v && typeof v === 'object' ? `{${Object.keys(v).sort().map(k => `${JSON.stringify(k)}:${canon(v[k])}`).join(',')}}` : JSON.stringify(v ?? null);
async function command(method, sessionId, fields = {}) {
  const r = await rpc(method, {
    envelope: {
      sessionId, clientOperationId: `${Date.now()}-${randomUUID().replaceAll('-', '')}`,
      expectedRuntimeFence: 1, // 형식상 필요한 숫자. 대화에 쓰는 요청에서만 견주고 여기서는 보지 않는다
      payloadFingerprint: createHash('sha256').update(canon({ method, sessionId, fields })).digest('hex'),
    }, ...fields,
  }, 15_000);
  if (!r?.ok) throw new Error(r?.refusal?.message ?? tt('err.orcaRefused'));
  return r.value;
}
const setOption = (id, key, value) => command('agentSession.setOption', id, { key, value });
// 하던 답을 멈춘다. 채팅은 그대로 남는다 → { stopped } 일하는 중이 아니었으면 false
export async function stopChat(id) {
  if (!isId(id)) throw new Error(tt('err.orcaChatGone'));
  return { stopped: (await command('agentSession.cancel', id))?.cancelled === true };
}
// { model?, effort?, perm? } 중 준 것만 바꾼다 → 바꾼 뒤의 chatOptions
export async function setChatOptions(id, agent, { model, effort, perm } = {}) {
  const was = await chatOptions(id, agent); if (!was) throw new Error(tt(orcaLinkOn() ? 'err.orcaNoLink' : 'err.orcaLinkOff'));
  if (model && !was.models.some(m => m.id === model)) throw new Error(tt('err.orcaOption', { v: model }));
  if (effort && !EFFORTS.includes(effort)) throw new Error(tt('err.orcaOption', { v: effort }));
  if (perm && !was.perms.includes(perm)) throw new Error(tt('err.orcaOption', { v: perm }));
  if (model) await setOption(id, 'model', model);
  if (effort) await setOption(id, 'effort', effort);
  if (perm) await setOption(id, 'permissionMode', PERM[perm]);
  return await chatOptions(id, agent) ?? was;
}
