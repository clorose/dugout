// 맥 앱의 코드 묶음: 앱(창, 내장 Node)은 그대로 두고 lycao 코드만 갈아 끼운다. 받는 것은 서버(lib/update.mjs), 서명을 보고 풀고 켜는 것은 앱의 지킴이(lib/desktop.mjs), 만드는 것은 desktop/code.mjs
//   묶음 안의 build.json { version, id: 커밋, at: 만든 때, shell, plat }이 무엇인지 말한다. 앱에 처음부터 든 코드에도 같은 파일이 있다
//   shell = 앱 껍데기의 해시. 다르면 코드만으로는 안 되고 앱 전체를 받아야 한다
//   <ROOT>/app-code/: <만든 때>-<커밋>/ 푼 코드, use.json 쓰는 것과 바로 앞의 것, next.tar.gz·next.sig 받아 둔 것, state.json 실패한 것
import { execFileSync } from 'node:child_process';
import { createHash, createPublicKey, verify } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// 업데이트 서명의 공개 키. desktop/src-tauri/tauri.conf.json의 pubkey와 같은 열쇠다 (test/code-pack.test.mjs가 견준다)
export const PUBKEY = 'RWSpRP00aVS61vx7h7fPK2Tp759SkuvdkIht8kf2C5TI7xZ4tmdK5YEE';
export const PLAT = `${process.platform}-${process.arch}`;
export const codeRoot = root => join(root, 'app-code');
export const readJson = f => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; } };
export const writeJson = (f, x) => { writeFileSync(`${f}.tmp`, JSON.stringify(x), { mode: 0o600 }); renameSync(`${f}.tmp`, f); };
export const buildOf = dir => { const b = readJson(join(dir, 'build.json')); return b && Number.isFinite(b.at) && /^[\w.-]{1,64}$/.test(b.id ?? '') ? b : null; };

// minisign 서명이 맞는지. text = tauri가 준 .sig의 글(base64). 서명은 파일의 BLAKE2b에 한다
export function signed(buf, text, pub = PUBKEY) {
  try {
    const key = Buffer.from(pub, 'base64'), sig = Buffer.from(Buffer.from(text, 'base64').toString().split('\n')[1], 'base64');
    if (key.length !== 42 || sig.length !== 74 || sig.subarray(0, 2).toString() !== 'ED' || !sig.subarray(2, 10).equals(key.subarray(2, 10))) return false;
    const k = createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), key.subarray(10)]), format: 'der', type: 'spki' });
    return verify(null, createHash('blake2b512').update(buf).digest(), k, sig.subarray(10));
  } catch { return false; }
}

// 지금 켤 코드의 폴더. 앱에 든 것보다 새것이고 켜 보아 실패하지 않은 것 중에서 쓰기로 한 것, 그 앞의 것, 앱에 든 것 순서다
export function pickCode(root, bundle) {
  const at = codeRoot(root), use = readJson(join(at, 'use.json')), bad = readJson(join(at, 'state.json'))?.bad ?? [], own = buildOf(bundle)?.at ?? Infinity;
  for (const n of [use?.now, use?.before]) if (typeof n === 'string' && /^\d+-[\w.-]+$/.test(n) && !bad.includes(n) && existsSync(join(at, n, 'ui/server.mjs')) && buildOf(join(at, n))?.at > own) return join(at, n);
  return bundle;
}
export function noteBad(root, dir, why) {
  const at = codeRoot(root), n = dir.slice(at.length + 1), s = readJson(join(at, 'state.json')) ?? {};
  writeJson(join(at, 'state.json'), { bad: [...new Set([...(s.bad ?? []), n])].slice(-20), failed: { id: buildOf(dir)?.id, why, at: Date.now() } });
}
// 받아 둔 묶음이 있으면 서명을 보고 푼다. 맞으면 그것을 쓰기로 적고 true. 지금 쓰는 것보다 오래된 것은 서명이 맞아도 쓰지 않는다
export function takeNext(root, bundle, { pub = PUBKEY } = {}) {
  const at = codeRoot(root), sig = join(at, 'next.sig'), tar = join(at, 'next.tar.gz'); if (!existsSync(sig)) return false;
  const tmp = join(at, `new-${process.pid}`), no = why => { const s = readJson(join(at, 'state.json')) ?? {}; writeJson(join(at, 'state.json'), { ...s, failed: { why, at: Date.now() } }); return false; };
  try {
    const buf = readFileSync(tar), text = readFileSync(sig, 'utf8'); rmSync(sig); rmSync(tar);
    if (!signed(buf, text, pub)) return no('signature');
    rmSync(tmp, { recursive: true, force: true }); mkdirSync(tmp, { recursive: true, mode: 0o700 });
    execFileSync('/usr/bin/tar', ['-xzf', '-', '-C', tmp], { input: buf, stdio: ['pipe', 'ignore', 'ignore'] }); // 확인한 바로 그 내용을 푼다
    const b = buildOf(tmp), now = pickCode(root, bundle);
    if (!b || b.plat !== PLAT || !existsSync(join(tmp, 'ui/server.mjs'))) return no('contents');
    if (b.at <= (buildOf(now)?.at ?? Infinity)) return no('old');
    const n = `${b.at}-${b.id}`; rmSync(join(at, n), { recursive: true, force: true }); renameSync(tmp, join(at, n));
    writeJson(join(at, 'use.json'), { now: n, before: now === bundle ? null : now.slice(at.length + 1) });
    const s = readJson(join(at, 'state.json')); if (s) writeJson(join(at, 'state.json'), { bad: (s.bad ?? []).filter(x => x !== n) });
    return true;
  } catch (e) { rmSync(sig, { force: true }); return no(e.message); } finally { rmSync(tmp, { recursive: true, force: true }); }
}
// 쓰지 않는 앞 코드를 지운다. 작업 중인 채팅이나 터미널 데몬이 그 폴더의 코드로 돌고 있으면(args = ps가 준 글) 둔다
export function cleanCode(root, args) {
  const at = codeRoot(root), use = readJson(join(at, 'use.json')) ?? {}; let l = []; try { l = readdirSync(at); } catch {}
  for (const n of l) if (/^\d+-[\w.-]+$/.test(n) && n !== use.now && n !== use.before && !args.includes(`/app-code/${n}/`)) rmSync(join(at, n), { recursive: true, force: true });
}
