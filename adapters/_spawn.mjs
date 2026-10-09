// 공용: 자식 프로세스 실행. stdin으로 프롬프트를 넘기고 stdout/stderr를 모은다.
import { spawn } from 'node:child_process';

export function run(cmd, args, { cwd, stdin = '', timeoutMs, env } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd, env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = '';
    let killed = false;
    const timer = timeoutMs ? setTimeout(() => { killed = true; child.kill('SIGTERM'); }, timeoutMs) : null;
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { err += d; });
    child.on('error', e => { if (timer) clearTimeout(timer); reject(e); });
    child.on('close', code => {
      if (timer) clearTimeout(timer);
      if (killed) return reject(Object.assign(new Error(`${cmd} 시간 초과 (${timeoutMs / 1000}s)`), { timeout: true }));
      resolve({ code, out, err });
    });
    run.current = child;
    child.stdin.end(stdin);
  });
}
run.current = null;
