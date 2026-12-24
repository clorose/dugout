// 붙여넣은 이미지: 웹 입력칸에 붙여넣거나 끌어다 놓은 그림을 <ROOT>/uploads에 저장하고, AI에게는 경로를 글로 보낸다
//   ("[이미지: /경로/파일.png]"). AI(Claude Code·Codex)가 그 파일을 열어 본다. 이 기기 밖으로는 보내지 않는다
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { ROOT } from './room.mjs';
import { tt } from './i18n.mjs';

// 함수로 둔다: 어댑터가 이 파일을 불러오고 room.mjs가 어댑터를 불러와서, 불러오는 도중에는 ROOT가 아직 없다
export const uploadsDir = () => join(ROOT, 'uploads');
// Claude에게 읽어도 되는 폴더로 넘길 때: 아직 없으면 만든다 (없는 폴더를 넘기지 않게)
export const readyUploads = () => { const d = uploadsDir(); try { mkdirSync(d, { recursive: true, mode: 0o700 }); } catch {} return d; };
export const MAX_UPLOAD = 10 << 20;
const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' };
export const NAME = /^\d{8}-\d{6}-[0-9a-f]{8}\.(png|jpg|gif|webp)$/;

// → 저장한 파일의 전체 경로
export function saveUpload(buf, type, now = new Date()) {
  const ext = EXT[String(type).split(';')[0].trim()];
  if (!ext) throw new Error(tt('err.uploadType'));
  if (!buf.length) throw new Error(tt('err.emptyFile'));
  if (buf.length > MAX_UPLOAD) throw new Error(tt('err.uploadTooBig'));
  const p = n => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
  mkdirSync(uploadsDir(), { recursive: true, mode: 0o700 });
  const file = join(uploadsDir(), `${stamp}-${randomBytes(4).toString('hex')}.${ext}`);
  writeFileSync(file, buf, { mode: 0o600 });
  return file;
}
// 짝 기기가 보낸 그림. 같은 이름으로 두어 두 기기의 화면이 모두 자기 것을 찾는다 (lib/peer-rooms.mjs)
export function putUpload(name, buf) {
  if (!NAME.test(name)) throw new Error(tt('err.uploadType'));
  if (!buf.length) throw new Error(tt('err.emptyFile'));
  if (buf.length > MAX_UPLOAD) throw new Error(tt('err.uploadTooBig'));
  const file = join(readyUploads(), name); if (!existsSync(file)) writeFileSync(file, buf, { mode: 0o600 });
  return file;
}
// 화면에 다시 보여 줄 파일 (이름 모양이 맞고 uploads 안에 있는 것만)
export const uploadPath = name => NAME.test(name) && existsSync(join(uploadsDir(), name)) ? join(uploadsDir(), name) : null;
