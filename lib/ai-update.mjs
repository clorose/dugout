// AI CLI의 버전 확인과 업데이트. 설정의 AI와 모델에서 누르거나, AI마다 자동 업데이트를 켜 둔다(기본은 꺼짐, tags.json의 times)
//   깐 방법대로 업데이트한다: Homebrew로 깐 것은 brew upgrade, 나머지는 그 CLI의 update 명령 (adapters의 setup.pkg)
//   그 AI가 답하는 채팅이 있으면 끝날 때까지 기다렸다가 하고, 끝나면 쉬는 프로세스를 내려 다음 메시지부터 새 버전으로 답하게 한다
//   밖으로 나가는 것은 패키지 이름뿐이다. 업데이트 확인을 꺼 두었으면 묻지 않는다
import { execFile } from 'node:child_process';
import { accessSync, constants, existsSync, readFileSync, realpathSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { adapters } from '../adapters/index.mjs';
import { indexedRooms } from './dashboard.mjs';
import { tt } from './i18n.mjs';
import { ROOT, cliOf, isBusy, loadState, lockHolder, releaseIdle } from './room.mjs';
import { timesOf } from './tags.mjs';
import { newer } from './update.mjs';

const KEEP = 6 * 3600_000, WAIT = 3000, LIMIT = 10 * 60_000;
export const updKey = id => ({ claude: 'updClaude', codex: 'updCodex', agy: 'updAgy', opencode: 'updOpencode' })[id] ?? null; // GLM은 OpenCode를 같이 써서 따로 두지 않는다
export const updatable = () => Object.values(adapters).filter(a => a.setup?.pkg && updKey(a.name));
const run = (cmd, args, timeout) => new Promise(r => { const p = execFile(cmd, args, { encoding: 'utf8', timeout, maxBuffer: 8 << 20, env: { ...process.env, NO_COLOR: '1' } }, (e, out, err) => r({ ok: !e, text: `${out}\n${err}`.trim() })); p.stdin?.end(); });
const onPath = bin => { for (const d of (process.env.PATH ?? '').split(delimiter)) { const p = d && join(d, bin); try { if (p) { accessSync(p, constants.X_OK); return p; } } catch {} } return null; };
// 깐 방법 → { how: 'brew', brew, name, cask } | { how: 'self', bin }
export function installOf(bin, path = onPath(bin)) {
  if (!path) return null; let real; try { real = realpathSync(path); } catch { return null; }
  const m = /^(.*)\/(Cellar|Caskroom)\/([^/]+)\//.exec(real); if (!m) return { how: 'self', bin: path };
  const brew = [join(m[1], 'bin/brew'), join(m[1], 'Homebrew/bin/brew')].find(existsSync) ?? onPath('brew'); return brew ? { how: 'brew', brew, name: m[3], cask: m[2] === 'Caskroom' } : { how: 'self', bin: path };
}
const clean = v => /\d+\.\d+\.\d+/.exec(String(v ?? ''))?.[0] ?? null;
const feed = new Map(); // 주소 → { at, v }
async function ask(url, force, get) {
  const had = feed.get(url); if (had && !force && Date.now() - had.at < KEEP) return had.v;
  let v = null; try { const r = await get(url, { signal: AbortSignal.timeout(8000) }); if (r.ok) { const j = await r.json(); v = clean(j.versions?.stable ?? j.version); } } catch {}
  if (v) feed.set(url, { at: Date.now(), v }); return v;
}
// 시험에서는 LYCAO_AI_LATEST에 적힌 파일 { id: 버전 }을 읽고 밖에 묻지 않는다
async function latestOf(a, inst, force, get) {
  const f = process.env.LYCAO_AI_LATEST; if (f) try { return clean(JSON.parse(readFileSync(f, 'utf8'))[a.name]); } catch { return null; }
  const { npm, feed: own } = a.setup.pkg;
  return ask(inst.how === 'brew' ? `https://formulae.brew.sh/api/${inst.cask ? 'cask' : 'formula'}/${encodeURIComponent(inst.name)}.json` : own ?? `https://registry.npmjs.org/${npm}/latest`, force, get);
}
const jobs = new Map(); // id → { state: 'wait' | 'run' | 'failed', error }
// → [{ id, how, version, latest(새 버전이 있을 때만), job, key }]. 깔리지 않은 것은 뺀다. look = 밖에 물어볼지
export async function aiVersions({ look = true, force = false, only = null, get = fetch } = {}) {
  const l = await Promise.all(updatable().filter(a => !only || only.includes(a.name)).map(async a => {
    const inst = installOf(a.bin); if (!inst) return null;
    const [v, latest] = await Promise.all([run(onPath(a.bin), ['--version'], 8000).then(r => clean(r.text)), look ? latestOf(a, inst, force, get) : null]);
    return { id: a.name, how: inst.how, version: v, ...(newer(latest, v) && { latest }), job: jobs.get(a.name) ?? null, key: updKey(a.name) };
  }));
  return l.filter(Boolean);
}
const roomsOf = bin => indexedRooms().map(r => join(ROOT, r.id)).filter(d => lockHolder(d) && loadState(d)?.members?.some(m => adapters[cliOf(m)]?.bin === bin));
export const isWorking = bin => roomsOf(bin).some(isBusy);
const nap = ms => new Promise(r => setTimeout(r, ms));
// 업데이트를 맡긴다. 이미 하고 있으면 그대로 둔다. 다 되면 jobs에서 지우고, 안 되면 까닭을 남긴다
export function updateAi(id, { working = isWorking, wait = WAIT } = {}) {
  const a = updatable().find(x => x.name === id), inst = a && installOf(a.bin); if (!inst) throw new Error(tt('err.unknownMember'));
  if (['wait', 'run'].includes(jobs.get(id)?.state)) return null;
  const job = { state: working(a.bin) ? 'wait' : 'run' }; jobs.set(id, job);
  return (async () => {
    try {
      while (working(a.bin)) { job.state = 'wait'; await nap(wait); }
      job.state = 'run'; const was = clean((await run(onPath(a.bin), ['--version'], 8000)).text);
      const r = inst.how === 'brew' ? await run(inst.brew, ['upgrade', ...(inst.cask ? ['--cask'] : []), inst.name], LIMIT) : await run(inst.bin, a.setup.pkg.args, LIMIT);
      const now = clean((await run(onPath(a.bin), ['--version'], 8000)).text);
      if (!r.ok && now === was) throw new Error(r.text.split('\n').filter(Boolean).slice(-3).join('\n').slice(-400) || tt('err.aiUpdate'));
      if (now === was) throw new Error(tt('err.aiUpdateSame', { v: was ?? '?' }));
      for (const d of roomsOf(a.bin)) if (!isBusy(d)) await releaseIdle(d);
      jobs.delete(id);
    } catch (e) { Object.assign(job, { state: 'failed', error: e.message }); }
  })();
}
// 자동 업데이트: 켜 둔 AI만 확인하고, 새 버전이 있으면 업데이트한다
export async function autoUpdateAi(o = {}) {
  const t = timesOf(), on = updatable().map(a => a.name).filter(id => t[updKey(id)] && !jobs.has(id)); if (!on.length) return [];
  const l = (await aiVersions({ ...o, only: on })).filter(x => x.latest); await Promise.all(l.map(x => updateAi(x.id, o))); return l.map(x => x.id);
}
