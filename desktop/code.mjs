// 코드 묶음을 만든다: node desktop/code.mjs --out <폴더> [--url <내려받을 주소의 앞부분>]
//   결과: <폴더>/lycao_code_<기기>.tar.gz와 안내 파일 code.json { version, id, at, shell, files: { <기기>: { url, sig } } }
//   앱 전체와 같은 서명 키(~/.tauri/lycao.key, 다른 곳이면 TAURI_SIGNING_PRIVATE_KEY)로 서명한다. 앱은 서명이 맞지 않으면 쓰지 않는다
//   릴리스용은 desktop/build.mjs가 부른다. 이 맥에서 머지할 때마다 만드는 것은 lib/update.mjs의 watchSource가 부른다
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gather } from './gather.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export function packCode({ root = ROOT, out, url = '', plat = `${process.platform}-${process.arch}`, key = process.env.TAURI_SIGNING_PRIVATE_KEY || join(homedir(), '.tauri', 'lycao.key'), password = process.env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD ?? '' }) {
  const tmp = mkdtempSync(join(tmpdir(), 'lycao-code-'));
  try {
    const b = gather(root, join(tmp, 'app'), plat), name = `lycao_code_${plat}.tar.gz`, tar = join(tmp, name);
    execFileSync('/usr/bin/tar', ['-czf', tar, '-C', join(tmp, 'app'), '.'], { env: { ...process.env, COPYFILE_DISABLE: '1' } });
    const { TAURI_SIGNING_PRIVATE_KEY, TAURI_SIGNING_PRIVATE_KEY_PASSWORD, ...env } = process.env;
    execFileSync(process.execPath, [join(root, 'node_modules/@tauri-apps/cli/tauri.js'), 'signer', 'sign', '-f', key, '-p', password, tar], { env, stdio: ['ignore', 'ignore', 'pipe'] });
    const { plat: _, ...head } = b, info = { ...head, files: { [plat]: { url: url ? `${url}/${name}` : '', sig: readFileSync(`${tar}.sig`, 'utf8').trim() } } };
    mkdirSync(out, { recursive: true }); writeFileSync(join(out, `${name}.tmp`), readFileSync(tar)); renameSync(join(out, `${name}.tmp`), join(out, name));
    writeFileSync(join(out, 'code.json.tmp'), JSON.stringify(info, null, 2)); renameSync(join(out, 'code.json.tmp'), join(out, 'code.json')); // 안내 파일이 마지막이다. 이것이 바뀌면 묶음도 다 된 것이다
    return info;
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) { // 링크를 거친 경로로 불러도 된다
  const arg = n => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };
  if (!arg('--out')) { console.error('node desktop/code.mjs --out <폴더> [--url <주소>]'); process.exit(2); }
  const b = packCode({ out: arg('--out'), url: arg('--url') }); console.log(`코드 묶음: v${b.version} ${b.id}`);
}
