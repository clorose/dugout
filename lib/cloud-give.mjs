// 클라우드에 맡기기: 채팅은 여기 두고 일 하나만 클라우드에 보낸다. 새 채팅(given)이 그 일을 하고, 고친 코드는 맡긴 채팅의 작업 폴더로 돌아온다. 끝나면 맡긴 채팅에 결과를 알린다 (relay.mjs의 gave)
//   새 채팅은 맡긴 채팅과 같은 폴더를 쓴다(stay). 자기 워크트리를 만들지 않는다
import { join } from 'node:path';
import { existsSync } from 'node:fs';
import { ROOT, appendHistory, cliOf, createRoom, loadHistory, loadState, newRoomId, postToInbox, saveState } from './room.mjs';
import { CLOUD_AIS, cloudFiles } from './cloud.mjs';
import { postRelay } from './relay.mjs';
import { ensureRunner } from './runner.mjs';
import { tt } from './i18n.mjs';

// 보낼 것을 화면에 보일 만큼만 (새 파일은 하나씩 뺄 수 있어서 모두 준다)
export function cloudView(cwd) { const x = existsSync(cwd) ? cloudFiles(cwd) : null; if (!x) throw new Error(tt('cloud.noGit')); return { changed: x.changed.length, fresh: x.fresh, secret: x.secret.length }; }
export const canCloud = cli => { if (!CLOUD_AIS.includes(cli)) throw new Error(tt('cloud.noAi')); };
export function giveCloud(dir, id, { text, skip = [], model = null }, run = ensureRunner) {
  const st = loadState(dir), task = String(text ?? '').trim(); if (!task) throw new Error(tt('cloud.needText'));
  if (st?.mode !== 'solo' || st.coach) throw new Error(tt('cloud.soloOnly')); cloudView(st.cwd);
  const own = CLOUD_AIS.includes(cliOf(st.members[0])) ? st.members[0].model : null, spec = model ?? own, title = task.split('\n')[0].slice(0, 30), to = newRoomId(title), at = join(ROOT, to);
  const ns = createRoom(at, { title, cwd: st.cwd, mode: 'solo', with: spec ? `claude:${spec}` : 'claude' });
  Object.assign(ns, { stay: true, given: { room: id } }); ns.members[0].cloud = { skip: skip.map(String) }; saveState(at, ns);
  postToInbox(at, task); appendHistory(dir, loadHistory(dir), { kind: 'system', event: 'gave', talk: to, title, text: tt('cloud.gave', { title }) }); run(at);
  return to;
}
// 맡은 채팅이 답을 마쳤다. 맡긴 채팅이 쉬고 있을 때 서버가 전한다
export const gaveBack = (given, from, { title, text, files = [], note = '' }) => postRelay(given.room, { op: 'gave', to: from, text: [tt('cloud.done', { title: `${title} (${from})` }), files.length ? tt('cloud.files', { list: files.slice(0, 50).join(', ') }) : tt('cloud.noFiles'), note, `${tt('watch.lastAnswer')}\n${text.length > 2000 ? `…${text.slice(-2000)}` : text}`].filter(Boolean).join('\n') });
