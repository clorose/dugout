// AI CLI 설치·로그인 상태 점검 (공통 엔진: 웹 GET /api/setup, CLI `duggle doctor`가 함께 쓴다).
// - CLI 목록·bin·확인 방법·설치/로그인 명령은 adapters/*.mjs 한 곳에서만 읽는다 (Cursor 제외: setup 없음).
// - AI를 호출하거나 토큰·인증 파일을 직접 읽지 않고, 각 CLI의 상태 명령만 실행한다.
// - 상태 명령 출력(이메일 등 계정 정보)은 판정에만 쓰고 반환값·로그·오류에 절대 넣지 않는다.
import { spawn } from 'node:child_process';
import { accessSync, constants, statSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { adapters } from '../adapters/index.mjs';
import { tt } from './i18n.mjs';

const LOGIN_STATES = new Set(['yes', 'no', 'unknown']);
export const DEFAULT_TIMEOUT_MS = 5000;

// PATH에서 실행 가능한 바이너리가 있는지 확인한다 (셸을 거치지 않아 안전하고 빠르다)
export function findOnPath(bin, pathEnv = process.env.PATH ?? '') {
  if (!bin || typeof bin !== 'string') return false;
  for (const dir of String(pathEnv).split(delimiter)) {
    if (!dir) continue;
    const p = join(dir, bin);
    try {
      if (!statSync(p).isFile()) continue;
      accessSync(p, constants.X_OK);
      return true;
    } catch {}
  }
  return false;
}

// 상태 명령을 제한 시간(기본 5초) 안에 실행한다. 멈추면 종료시키고 null을 돌려준다.
function runStatus(bin, args, { timeoutMs = DEFAULT_TIMEOUT_MS, env = process.env } = {}) {
  return new Promise(resolve => {
    let settled = false, out = '', err = '', killTimer = null;
    const done = val => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (killTimer) clearTimeout(killTimer);
      resolve(val);
    };
    let child;
    try {
      child = spawn(bin, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch {
      return done(null);
    }
    const timer = setTimeout(() => {
      try { child.kill('SIGTERM'); } catch {}
      killTimer = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} }, 200);
      killTimer.unref?.();
      done(null);
    }, timeoutMs);
    timer.unref?.();
    child.stdout.on('data', d => { if (out.length < 65536) out += d; });
    child.stderr.on('data', d => { if (err.length < 65536) err += d; });
    child.on('error', () => done(null));
    child.on('close', code => done({ code, out, err }));
  });
}

async function checkAdapter(ad, { timeoutMs = DEFAULT_TIMEOUT_MS, env = process.env } = {}) {
  const { installs, loginCmd, statusArgs, parseLogin } = ad.setup, install = Object.values(installs)[0]; // 맨 앞이 추천하는 방법 (brew나 npm이 없어도 된다)
  const base = { id: ad.name, label: ad.label, installed: false, login: 'no', install, installs, loginCmd };
  if (!findOnPath(ad.bin, env?.PATH ?? '')) return base;

  let login = 'unknown';
  if (Array.isArray(statusArgs) && typeof parseLogin === 'function') {
    const res = await runStatus(ad.bin, statusArgs, { timeoutMs, env });
    if (res) {
      try {
        const parsed = parseLogin(res.code, res.out, res.err);
        if (LOGIN_STATES.has(parsed)) login = parsed;
      } catch {
        login = 'unknown';
      }
    }
  }
  return { ...base, installed: true, login };
}

// 등록된 어댑터 중 setup 메타데이터가 있는 참가자만 동시에 확인한다 (Cursor는 제외).
export async function checkSetup({ timeoutMs = DEFAULT_TIMEOUT_MS, env = process.env } = {}) {
  const targets = Object.values(adapters).filter(ad => ad?.setup);
  return Promise.all(targets.map(ad => checkAdapter(ad, { timeoutMs, env })));
}

export function formatDoctor(items) {
  const lines = [tt('setup.title'), ''];
  const width = Math.max(...items.map(i => i.label.length), 8);
  for (const it of items) {
    const name = it.label.padEnd(width);
    if (!it.installed) {
      lines.push(`  ✗ ${name}  ${tt('setup.notInstalled')}`);
      if (it.install) lines.push(`      ${tt('setup.installHint', { cmd: it.install })}`);
      if (it.loginCmd) lines.push(`      ${tt('setup.loginHint', { cmd: it.loginCmd })}`);
    } else if (it.login === 'yes') {
      lines.push(`  ✔ ${name}  ${tt('setup.ready')}`);
    } else if (it.login === 'no') {
      lines.push(`  ! ${name}  ${tt('setup.needLogin')}`);
      if (it.loginCmd) lines.push(`      ${tt('setup.loginHint', { cmd: it.loginCmd })}`);
    } else {
      lines.push(`  ? ${name}  ${tt('setup.loginUnknown')}`);
      if (it.loginCmd) lines.push(`      ${tt('setup.loginHint', { cmd: it.loginCmd })}`);
    }
  }
  const ready = items.filter(i => i.installed && i.login === 'yes').length;
  lines.push('', ready ? tt('setup.summaryReady', { n: ready }) : tt('setup.summaryNone'));
  return lines.join('\n');
}

export async function doctorCli(argv = []) {
  const items = await checkSetup();
  if (argv.includes('--json')) console.log(JSON.stringify(items, null, 2));
  else console.log(formatDoctor(items));
  return 0;
}
