// 공용: 자식 프로세스 실행. stdin으로 프롬프트를 넘기고 stdout/stderr를 모은다.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { tt } from '../lib/i18n.mjs';

// sandbox = 감싸서 실행할 명령 (격리된 참가자, lib/sandbox.mjs). 예: ['bwrap', ..., '--']
export function run(cmd, args, { cwd, stdin = '', timeoutMs, env, sandbox, onLine } = {}) {
  if (sandbox) { args = [...sandbox.slice(1), cmd, ...args]; cmd = sandbox[0]; }
  return new Promise((resolve, reject) => {
    // PWD도 맞춘다. 물려받은 PWD로 다시 이동하는 CLI가 있다 (OpenCode: 격리 폴더 대신 원래 폴더로 가려다 실패)
    const child = spawn(cmd, args, { cwd, env: { ...process.env, ...(cwd && { PWD: cwd }), ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = '';
    let killed = false;
    const timer = timeoutMs ? setTimeout(() => { killed = true; child.kill('SIGTERM'); }, timeoutMs) : null;
    child.stdout.on('data', d => { out += d; });
    if (onLine) createInterface({ input: child.stdout }).on('line', onLine); // 다 끝나기 전에 한 줄씩 본다
    child.stderr.on('data', d => { err += d; });
    child.on('error', e => { if (timer) clearTimeout(timer); reject(e); });
    child.on('close', code => {
      if (timer) clearTimeout(timer);
      if (killed) return reject(Object.assign(new Error(tt('err.aiTimeout', { cmd, sec: timeoutMs / 1000 })), { timeout: true }));
      resolve({ code, out, err });
    });
    run.current = child;
    child.stdin.end(stdin);
  });
}
run.current = null;
