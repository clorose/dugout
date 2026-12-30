// 사용자가 정한 커밋 형식. 설정 → 화면에서 고른다: off = 없음(프로젝트의 형식을 따른다. 기본값), file = 파일에서 읽기, text = 직접 적기
//   file은 경로만 저장하고 쓸 때마다 읽는다. 심링크면 연결된 원본을 읽으므로 dotfiles에서 고치면 바로 바뀐다. 읽을 수 없으면 정하지 않은 것처럼 한다
//   쓰는 곳: AI에게 알리기(debate.mjs의 tellFormat), lycao가 커밋 제목을 받을 때(lib/merge.mjs의 writeTitle)
//   내용은 AI에게 그대로 간다. 그래서 비밀값으로 보이는 것이 있으면 저장하지도 읽어 주지도 않는다
// 저장: <ROOT>/commit-format.json { mode, path, text }. 고르지 않은 쪽의 값도 남겨서 다시 고르면 그대로 나온다
import { mkdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { ROOT } from './room.mjs';
import { redact } from './archive.mjs';
import { tt } from './i18n.mjs';

export const FORMAT_MAX = 8000;
const FILE = () => join(ROOT, 'commit-format.json'), MODES = ['off', 'file', 'text'], str = v => typeof v === 'string' ? v : '';
const full = p => p.startsWith('~/') ? join(homedir(), p.slice(2)) : p, short = p => p.startsWith(`${homedir()}/`) ? `~${p.slice(homedir().length)}` : p;

export function loadFormat() {
  let j = null; try { j = JSON.parse(readFileSync(FILE(), 'utf8')); } catch {}
  return { mode: MODES.includes(j?.mode) ? j.mode : 'off', path: str(j?.path), text: str(j?.text) };
}
function safe(text) {
  if (text.length > FORMAT_MAX) throw new Error(tt('err.formatLong', { n: FORMAT_MAX }));
  if (redact(text) !== text) throw new Error(tt('err.formatSecret'));
  return text;
}
function readFormat(path) {
  const f = full(path); if (!isAbsolute(f)) throw new Error(tt('err.formatPath'));
  let s, text; try { s = statSync(f); if (s.isFile() && s.size <= FORMAT_MAX * 4) text = readFileSync(f, 'utf8'); } catch { throw new Error(tt('err.formatRead')); }
  if (!s.isFile() || text?.includes('\0')) throw new Error(tt('err.formatRead'));
  if (text === undefined) throw new Error(tt('err.formatLong', { n: FORMAT_MAX }));
  if (!text.trim()) throw new Error(tt('err.formatEmpty'));
  return safe(text);
}
// AI에게 줄 글. 없음이거나 읽을 수 없으면 ''
export function commitFormat(f = loadFormat()) {
  try { return (f.mode === 'file' ? readFormat(f.path) : f.mode === 'text' ? safe(f.text) : '').trim(); } catch { return ''; }
}
export function setFormat(b) {
  const f = { ...loadFormat(), ...(typeof b?.path === 'string' && { path: b.path.trim() }), ...(typeof b?.text === 'string' && { text: b.text.trim() }), mode: b?.mode };
  if (!MODES.includes(f.mode)) throw new Error(tt('err.formatMode'));
  if (f.mode === 'file') readFormat(f.path); if (f.mode === 'text') safe(f.text);
  mkdirSync(ROOT, { recursive: true }); writeFileSync(FILE() + '.tmp', JSON.stringify(f), { mode: 0o600 }); renameSync(FILE() + '.tmp', FILE());
  return formatView();
}
// 설정 화면에 보일 것. body = 파일에서 읽은 글, real = 심링크가 가리키는 원본, 경로를 아직 안 적었으면 git의 commit.template을 채워 둔다
export function formatView() {
  const f = loadFormat(), v = { ...f, body: '', real: '', error: '' };
  if (!f.path) { const r = spawnSync('git', ['config', '--global', '--get', 'commit.template'], { encoding: 'utf8', timeout: 3000 }), p = r.status === 0 ? r.stdout.trim() : ''; if (isAbsolute(full(p))) v.path = short(p); }
  if (f.mode === 'file') try { v.body = readFormat(f.path); const r = realpathSync(full(f.path)); if (r !== full(f.path)) v.real = short(r); } catch (e) { v.error = e.message; }
  return v;
}
