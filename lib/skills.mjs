// 스킬 관리: 이 컴퓨터에 깐 스킬을 보고, AI마다 켜고 끄고, GitHub에서 받아 깔고, 지운다 (설정의 스킬)
//   AI마다 자기 폴더(own)를 읽고, 다른 AI와 함께 보는 폴더(also)도 읽는다. also에 있는 스킬은 그 AI만 끌 수 없다
//   켜기 = own에 원본을 가리키는 링크를 건다. 끄기 = 그 링크를 뺀다. own에 원본이 있으면 <ROOT>/skills로 옮기고 다른 AI의 링크를 새 자리로 고친다
//   깔기 = gh skill로 <ROOT>/skills-new에 받아 파일을 보여 주고, 확인하면 그 파일을 그대로 <ROOT>/skills로 옮긴다. 받은 파일을 실행하지 않는다
//   삭제·업데이트로 빠지는 원본은 지우지 않고 <ROOT>/skills-deleted로 옮긴다. 다른 곳(dotfiles 등)을 가리키는 링크는 링크만 뺀다
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, unlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, relative } from 'node:path';
import { tt } from './i18n.mjs';
import { ROOT } from './root.mjs';

const at = p => join(homedir(), p), SHARED = at('.agents/skills'), STORE = join(ROOT, 'skills'), NEW = join(ROOT, 'skills-new'), GONE = join(ROOT, 'skills-deleted');
export const SKILL_AIS = {
  claude: { own: at('.claude/skills'), also: [] }, codex: { own: at('.codex/skills'), also: [SHARED] },
  agy: { own: at('.gemini/config/skills'), also: [SHARED] }, opencode: { own: at('.config/opencode/skills'), also: [at('.claude/skills'), SHARED] },
};
const DIRS = [STORE, SHARED, ...Object.values(SKILL_AIS).map(a => a.own)];
const real = p => { try { return realpathSync(p); } catch { return null; } }, isLink = p => !!lstatSync(p, { throwIfNoEntry: false })?.isSymbolicLink();
const okName = n => typeof n === 'string' && /^[^./\\\0][^/\\\0]{0,99}$/.test(n), hasSkill = p => existsSync(join(p, 'SKILL.md'));
const names = d => { try { return readdirSync(d).filter(n => okName(n) && hasSkill(join(d, n))); } catch { return []; } };
// SKILL.md 머리말에서 설명과 받은 곳을 읽는다. 여러 줄로 쓴 설명(>-, |)도 한 줄로 잇는다
export function headOf(text) {
  const head = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? '', get = k => new RegExp(`^\\s+${k}:\\s*["']?([^\\s"']+)`, 'm').exec(head)?.[1] ?? null;
  const m = /^description:[ \t]*(.*(?:\r?\n[ \t]+.*)*)/m.exec(head), desc = (m?.[1] ?? '').replace(/^[>|][+-]?\d?/, '').replace(/\s+/g, ' ').trim().replace(/^(["'])(.*)\1$/, '$2');
  const repo = /([\w.-]+\/[\w.-]+?)(?:\.git)?$/.exec(get('github-repo')?.replace(/^https?:\/\/github\.com\//, '') ?? '')?.[1] ?? null;
  return { desc: desc.slice(0, 500), repo, path: get('github-path') };
}
const readHead = d => { try { return headOf(readFileSync(join(d, 'SKILL.md'), 'utf8')); } catch { return { desc: '', repo: null, path: null }; } };
const spots = name => DIRS.map(d => join(d, name)).filter(hasSkill);
// → [{ name, desc, repo, on: { AI: 'on' | 'shared' | 'off' } }] 이름순
export function listSkills() {
  return [...new Set(DIRS.flatMap(names))].sort((a, b) => a.localeCompare(b)).map(name => {
    const h = readHead(spots(name)[0]), on = Object.fromEntries(Object.entries(SKILL_AIS).map(([ai, { own, also }]) => [ai, also.some(d => hasSkill(join(d, name))) ? 'shared' : hasSkill(join(own, name)) ? 'on' : 'off']));
    return { name, desc: h.desc, repo: h.repo, on };
  });
}
function link(dir, name, target) {
  mkdirSync(dir, { recursive: true }); const p = join(dir, name); if (isLink(p)) unlinkSync(p); // 끊어졌거나 옛 자리를 가리키는 링크
  symlinkSync(relative(realpathSync(dir), target), p);
}
const known = name => { if (!okName(name) || !spots(name).length) throw new Error(tt('err.skillGone')); return spots(name); };
// 폴더째 다른 곳(dotfiles 등)으로 이어 둔 곳에 든 원본은 옮기지 않는다
const linkedDir = d => d !== STORE && real(d) !== join(real(homedir()), relative(homedir(), d));
const movable = p => { if (!isLink(p) && linkedDir(dirname(p))) throw new Error(tt('err.skillOrigin', { path: real(p) })); };
const stamp = name => { mkdirSync(GONE, { recursive: true, mode: 0o700 }); return join(GONE, `${name}-${new Date().toISOString().replace(/\D/g, '').slice(0, 14)}-${randomBytes(2).toString('hex')}`); };
export function setSkill({ name, ai, on }) {
  const l = known(name), a = Object.hasOwn(SKILL_AIS, ai) && SKILL_AIS[ai]; if (!a) throw new Error(tt('err.unknownMember'));
  const p = join(a.own, name);
  if (on) { if (!hasSkill(p)) { if (existsSync(p)) throw new Error(tt('err.skillExists', { name })); link(a.own, name, realpathSync(l[0])); } return; }
  if (!hasSkill(p)) return; movable(p);
  const src = realpathSync(p), rest = l.filter(x => real(dirname(x)) !== real(dirname(p)) && real(x) === src), store = join(STORE, name);
  if (isLink(p)) { if (!rest.length && !hasSkill(store)) link(STORE, name, src); return unlinkSync(p); } // 마지막 하나를 꺼도 목록에는 남는다
  if (existsSync(store) && !isLink(store)) throw new Error(tt('err.skillExists', { name }));
  mkdirSync(STORE, { recursive: true, mode: 0o700 }); if (isLink(store)) unlinkSync(store);
  renameSync(p, store); for (const x of rest) if (x !== store) link(dirname(x), name, realpathSync(store));
}
export function removeSkill(name) {
  const l = known(name); l.forEach(movable); for (const p of l) if (isLink(p)) unlinkSync(p);
  for (const p of l) if (existsSync(p) && !isLink(p)) renameSync(p, stamp(name));
}

// ---------- GitHub에서 받기 ----------
const gh = args => new Promise((yes, no) => {
  const p = execFile('gh', ['skill', ...args], { encoding: 'utf8', timeout: 90_000, maxBuffer: 8 << 20, env: { ...process.env, GH_PROMPT_DISABLED: '1', NO_COLOR: '1', GH_PAGER: 'cat' } }, (e, out, err) => !e ? yes(out) : no(new Error(e.code === 'ENOENT' ? tt('err.noGh') : String(err || e.message).trim().split('\n').slice(-3).join('\n').slice(-400)))); p.stdin?.end();
});
// 주소 → { repo, path }. github.com/사람/저장소, 사람/저장소, …/tree/main/skills/이름
export function parseRepo(raw) {
  const m = /^(?:https?:\/\/)?(?:www\.)?(?:github\.com\/)?([A-Za-z0-9][\w.-]*)\/([A-Za-z0-9_][\w.-]*?)(?:\.git)?(?:\/(?:tree|blob)\/[^/]+\/(.+?))?\/?(?:[?#].*)?$/.exec(String(raw ?? '').trim());
  if (!m || m[1].includes('.')) throw new Error(tt('err.skillUrl')); return { repo: `${m[1]}/${m[2]}`, path: m[3]?.replace(/\/SKILL\.md$/, '') ?? null };
}
// 저장소에 든 스킬 → { repo, path, skills: [{ name, desc }] }. 주소가 스킬 하나를 가리키면 그것만
export async function lookRepo(url, run = gh) {
  const { repo, path } = parseRepo(url); if (path) return { repo, skills: [{ name: path, desc: '' }] };
  const skills = (await run(['install', repo])).split('\n').map(l => l.split('\t')).filter(c => c.length > 1 && c[0].trim()).map(([n, d]) => ({ name: n.replace(/^\[[^\]]*\]\s*/, '').trim(), desc: d.trim().slice(0, 200) }));
  if (!skills.length) throw new Error(tt('err.skillNone')); return { repo, skills };
}
const RUNS = /\.(?:sh|bash|zsh|command|py|rb|pl|php|js|mjs|cjs|ts|mts|ps1|bat|cmd|exe|dll|dylib|so|jar|app)$/i;
function filesOf(dir, sub = '') {
  return readdirSync(join(dir, sub), { withFileTypes: true }).flatMap(d => {
    const f = join(sub, d.name); if (d.isSymbolicLink() || !(d.isFile() || d.isDirectory())) throw new Error(tt('err.skillLink', { path: f })); if (d.isDirectory()) return filesOf(dir, f);
    const p = join(dir, f); return [{ path: f, run: RUNS.test(f) || !!(statSync(p).mode & 0o111) || readFileSync(p).subarray(0, 2).toString() === '#!' }];
  });
}
const findSkill = (d, n = 3) => hasSkill(d) ? d : n && readdirSync(d, { withFileTypes: true }).filter(x => x.isDirectory()).map(x => findSkill(join(d, x.name), n - 1)).find(Boolean) || null;
// 받은 곳을 적은 줄은 받을 때마다 달라질 수 있어서 빼고 견준다
const same = (a, b) => { const body = (d, f) => { const s = readFileSync(join(d, f)); return f === 'SKILL.md' ? s.toString().replace(/^\s+github-.*\n/gm, '') : s.toString('latin1'); }, x = filesOf(a), y = filesOf(b); return x.length === y.length && x.every((f, i) => f.path === y[i].path && body(a, f.path) === body(b, f.path)); };
let got = null; // 받아 두고 확인을 기다리는 것 { token, dir, name, update }
// 스킬 하나를 받아 무엇이 들었는지 보인다. update = 이미 깐 이 이름의 스킬을 새로 받는다 → { token, name, desc, files, same }
export async function fetchSkill({ repo, skill, update = null }, run = gh) {
  let old = null; if (update) { old = realpathSync(known(update)[0]); const h = readHead(old); if (!h.repo) throw new Error(tt('err.skillNoSource')); repo = h.repo; skill = h.path?.replace(/\/SKILL\.md$/, '') || update; }
  repo = parseRepo(repo).repo; if (typeof skill !== 'string' || !skill.trim() || skill.startsWith('-') || skill.includes('\0')) throw new Error(tt('err.skillUrl'));
  got = null; rmSync(NEW, { recursive: true, force: true }); mkdirSync(NEW, { recursive: true, mode: 0o700 });
  await run(['install', repo, skill, '--dir', NEW]); const dir = findSkill(NEW), name = dir && basename(dir); if (!dir || dir === NEW || !okName(name)) throw new Error(tt('err.skillNone'));
  if (update && name !== update) throw new Error(tt('err.skillNone')); if (!update && spots(name).length) throw new Error(tt('err.skillExists', { name }));
  const files = filesOf(dir); if (old && same(dir, old)) return { name, same: true };
  got = { token: randomBytes(8).toString('hex'), dir, name, old }; return { token: got.token, name, desc: readHead(dir).desc, repo, files };
}
export function installSkill({ token, ais = [] }) {
  if (!got || token !== got.token) throw new Error(tt('err.skillStale')); const { dir, name, old } = got;
  if (old) { const keep = stamp(name); renameSync(old, keep); try { renameSync(dir, old); } catch (e) { renameSync(keep, old); throw e; } got = null; return name; }
  if (spots(name).length) throw new Error(tt('err.skillExists', { name })); if (!Array.isArray(ais) || ais.some(a => !Object.hasOwn(SKILL_AIS, a))) throw new Error(tt('err.unknownMember'));
  mkdirSync(STORE, { recursive: true, mode: 0o700 }); const p = join(STORE, name); if (isLink(p)) unlinkSync(p); renameSync(dir, p); got = null;
  for (const a of ais) setSkill({ name, ai: a, on: true }); return name;
}
