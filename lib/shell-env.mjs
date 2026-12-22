// 앱 아이콘으로 켜면 PATH가 /usr/bin:/bin뿐이라 brew·mise 등으로 설치한 AI CLI를 못 찾는다. 로그인 셸을 한 번 돌려 터미널과 같은 환경을 얻는다.
//   값은 자식 프로세스에 넘기기만 하고 기록하지 않는다 (API 키가 들어 있을 수 있다). 못 읽으면 지금 환경 그대로 쓴다
import { spawn } from 'node:child_process';
import { delimiter } from 'node:path';

const MARK = '__DUGGLE_ENV__';
// 셸 설정이 화면에 찍는 글과 섞이지 않게 표시 사이만 읽는다
export function parseEnv(out) {
  const from = out.indexOf(MARK), to = out.lastIndexOf(MARK);
  if (from < 0 || to <= from) return null;
  const env = {};
  for (const kv of out.slice(from + MARK.length, to).split('\0')) { const i = kv.indexOf('='); if (i > 0) env[kv.slice(0, i)] = kv.slice(i + 1); }
  return env.PATH ? env : null;
}

// 이미 정해 준 값이 이긴다. PATH만 셸 것을 앞에 두고 합친다. SHLVL·PWD·_ 는 그 셸만의 값이라 뺀다
export function mergeEnv(base, shell) {
  if (!shell) return { ...base };
  const { SHLVL, PWD, OLDPWD, _, ...rest } = shell;
  return { ...rest, ...base, PATH: [...new Set(`${shell.PATH}${delimiter}${base.PATH ?? ''}`.split(delimiter).filter(Boolean))].join(delimiter) };
}

export function loginEnv({ env = process.env, timeoutMs = 8000 } = {}) {
  if (process.platform === 'win32') return Promise.resolve({ ...env });
  return new Promise(resolve => {
    let out = '', done = false;
    const end = v => { if (done) return; done = true; clearTimeout(t); resolve(mergeEnv(env, v)); };
    let p; const t = setTimeout(() => { try { process.kill(-p.pid, 'SIGKILL'); } catch {} end(null); }, timeoutMs);
    // detached: 대화형 셸이 부모의 터미널을 가져가지 않게 하고, 멈추면 딸린 것까지 함께 끝낸다
    try { p = spawn(env.SHELL || '/bin/zsh', ['-ilc', `printf %s ${MARK}; /usr/bin/env -0; printf %s ${MARK}`], { env, detached: true, stdio: ['ignore', 'pipe', 'ignore'] }); }
    catch { return end(null); }
    p.stdout.setEncoding('utf8'); p.stdout.on('data', d => { out += d; if (out.split(MARK).length > 2) end(parseEnv(out)); });
    p.on('error', () => end(null)); p.on('close', () => end(parseEnv(out)));
  });
}
