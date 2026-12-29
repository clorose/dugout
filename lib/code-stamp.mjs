// 업데이트한 뒤에도 쓰던 채팅이 새 코드로 돌게 한다. 1:1 채팅의 프로세스(debate.mjs)는 답한 뒤에도 30분까지 켜져 있어서, 앱을 바꿔도 그동안은 앞 버전으로 답한다
//   서버가 켜질 때 코드가 지난번과 다르면 그 시각을 <ROOT>/code.json { stamp, at }에 적고, 그보다 먼저 켜진 프로세스 중 쉬는 것을 끝낸다. 다음 메시지가 오면 새 코드로 켜지고 대화는 그대로 이어진다
//   작업 중이거나, 뒤에서 명령이 돌거나, 허락을 기다리는 채팅은 끝난 뒤에 한다
import { readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { INDEX, ROOT, isBusy, isRoom, loadState, lockHolder, releaseIdle } from './room.mjs';

const HERE = join(dirname(fileURLToPath(import.meta.url)), '..'), FILE = () => join(ROOT, 'code.json');
// 채팅 프로세스가 읽는 파일만 본다. 화면(ui/)만 바뀌었으면 끝낼 이유가 없다
export function stampOf(root = HERE) {
  const h = createHash('sha256'), add = p => { for (const e of readdirSync(join(root, p), { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : 1)) { const f = `${p}/${e.name}`; if (e.isDirectory()) add(f); else if (/\.(?:mjs|json|md)$/.test(e.name)) h.update(f).update(readFileSync(join(root, f))); } };
  h.update(readFileSync(join(root, 'debate.mjs'))); for (const d of ['lib', 'adapters', 'locales']) add(d);
  return h.digest('hex').slice(0, 16);
}
// 지금 코드가 이 컴퓨터에서 쓰이기 시작한 때
export function codeSince(stamp = stampOf(), now = Date.now()) {
  try { const x = JSON.parse(readFileSync(FILE(), 'utf8')); if (x.stamp === stamp && x.at <= now) return x.at; } catch {}
  writeFileSync(FILE() + '.tmp', JSON.stringify({ stamp, at: now }), { mode: 0o600 }); renameSync(FILE() + '.tmp', FILE()); return now;
}
export async function releaseOld(since) {
  let ids = [], n = 0; try { ids = readdirSync(INDEX); } catch {}
  for (const id of ids) {
    const dir = join(ROOT, id);
    try {
      if (!isRoom(dir) || !lockHolder(dir) || statSync(join(dir, 'room.lock')).mtimeMs >= since || isBusy(dir)) continue;
      const st = loadState(dir); if (st.tasks?.length || st.asking?.length) continue;
      if (await releaseIdle(dir)) n++;
    } catch (e) { console.error(e.message); }
  }
  return n;
}
