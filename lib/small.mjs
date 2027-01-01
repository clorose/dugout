// 채팅에 작게 보이는 그림을 그 크기로 줄여 준다. 원본을 그대로 보내면 브라우저가 원본 크기로 펼쳐 메모리에 쌓는다 (2880×1800 한 장에 20MB).
// 그림이 많은 채팅을 오가면 맥 앱의 화면이 1.5GB를 넘기다가 멈추고 하얗게 됐다 (2027-01-01에 WKWebView로 재 봄). 크게 볼 때는 원본을 연다
//   맥의 sips를 쓴다. 맥이 아니거나, 이미 작거나, 줄이지 못하면 null (원본을 보낸다). 움직이는 그림(gif)과 svg는 줄이지 않는다
//   줄인 것은 서버 메모리에만 둔다. 디스크에 남기면 채팅을 지워도 그림이 남는다
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const SIZES = [480, 1280]; // 붙여넣은 그림(240×180), 답에 띄운 그림(640×480)의 2배
const KEEP = 48 << 20, AT_ONCE = 3, kept = new Map(); // 파일·크기 → 줄인 것을 기다리는 약속. 오래 안 쓴 것부터 버린다
let size = 0, going = 0; const line = [];
const sips = args => new Promise((ok, no) => execFile('/usr/bin/sips', args, { timeout: 10_000 }, (e, out) => e ? no(e) : ok(out)));
async function turn(fn) { if (going >= AT_ONCE) await new Promise(r => line.push(r)); else going++; try { return await fn(); } finally { const next = line.shift(); if (next) next(); else going--; } }
async function shrink(file, px) {
  const [w, h] = [...(await sips(['-g', 'pixelWidth', '-g', 'pixelHeight', file])).matchAll(/pixel(?:Width|Height): (\d+)/g)].map(m => +m[1]); if (!(Math.max(w, h) > px)) return null;
  const jpg = /\.jpe?g$/i.test(file), dir = await mkdtemp(join(tmpdir(), 'lycao-small-'));
  try { const out = join(dir, jpg ? 'a.jpg' : 'a.png'); await sips(['-s', 'format', jpg ? 'jpeg' : 'png', '-Z', String(px), file, '--out', out]); return { type: jpg ? 'image/jpeg' : 'image/png', buf: await readFile(out) }; }
  finally { await rm(dir, { recursive: true, force: true }); }
}
// → { type, buf } | null. px는 주소에서 온 글자여도 된다
export async function smallImage(file, px) {
  px = Number(px); if (process.platform !== 'darwin' || !file || !SIZES.includes(px) || !/\.(?:png|jpe?g|webp)$/i.test(file)) return null;
  const key = `${px} ${file}`; let job = kept.get(key);
  if (job) { kept.delete(key); kept.set(key, job); return job; }
  kept.set(key, job = turn(() => shrink(file, px)).catch(() => null)); const got = await job;
  size += job.size = got?.buf.length ?? 0;
  for (const [k, j] of kept) { if (size <= KEEP && kept.size <= 2000) break; if (j.size === undefined) continue; kept.delete(k); size -= j.size; }
  return got;
}
