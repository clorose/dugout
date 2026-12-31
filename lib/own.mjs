// lycao가 켠 AI 대화의 표시. '하던 대화 가져오기' 목록과 지난 대화 저장(lib/archive.mjs)에서 뺀다 (이미 lycao 채팅으로 있는 대화라서)
//   원래 폴더에서 일하는 채널의 세션은 폴더만으로 가릴 수 없다. <ROOT>/.own/<세션 ID> 빈 파일
//   어댑터도 부르는 모듈이라 lib/root.mjs 말고는 불러오지 않는다
import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { ROOT } from './root.mjs';

const OWN = join(ROOT, '.own'), isSid = id => /^[\w-]+$/.test(id ?? '');
export function markOwn(id) { if (isSid(id) && !isOwn(id)) try { mkdirSync(OWN, { recursive: true }); writeFileSync(join(OWN, id), ''); } catch {} }
export const isOwn = id => isSid(id) && existsSync(join(OWN, id));
// 한 번씩 부르는 AI(agy -p)는 끝나야 대화 번호를 알려 준다. 도는 중이거나 도중에 꺼진 것도 가리게, 부르기 전에 첫 말의 해시를 적는다
const saidKey = text => `said-${createHash('sha256').update(String(text).replace(/\s+/g, ' ').trim()).digest('hex')}`;
export const markSaid = text => markOwn(saidKey(text));
export const isSaid = text => isOwn(saidKey(text));
// 이 표시를 남기기 시작한 때. 그 전의 AGY 대화는 lycao가 시킨 것인지 가릴 수 없다
export function ownSince() { markOwn('since'); try { return statSync(join(OWN, 'since')).mtimeMs; } catch { return Infinity; } }
