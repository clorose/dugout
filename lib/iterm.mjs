// 맥 iTerm2에서 그냥 `claude`로 켠 세션에 답장한다. iTerm2의 공식 자동화(AppleScript)로 그 세션에 입력을 넣는다
//   Claude 프로세스의 터미널(tty)과 iTerm2 세션의 tty를 맞춰서 찾는다. iTerm2가 꺼져 있으면 켜지 않는다
//   처음 한 번 macOS가 "iTerm2 제어 허용"을 묻는다 (시스템 설정 > 개인정보 보호 및 보안 > 자동화)
//   글은 붙여 넣기(bracketed paste)로 감싸서 넣고 Enter를 따로 보낸다. 여러 줄이어도 중간에 보내지지 않는다
import { execFile } from 'node:child_process';

const osa = (script, args = []) => new Promise((resolve, reject) => {
  execFile('osascript', ['-', ...args], { timeout: 8000 }, (err, out) => err ? reject(err) : resolve(String(out).trim())).stdin.end(script);
});

// 지금 iTerm2에 열린 세션들의 tty. 2초 동안은 지난 결과를 준다 (화면이 자주 묻는다)
let cache = { at: 0, set: new Set() };
export async function itermTtys() {
  if (process.platform !== 'darwin') return new Set();
  if (Date.now() - cache.at < 2000) return cache.set;
  let out = '';
  try { out = await osa('if application "iTerm2" is running then\ntell application "iTerm2" to return tty of every session of every tab of every window\nend if\nreturn ""'); } catch {}
  const set = new Set(out.split(/,\s*/).map(x => x.trim()).filter(x => /^\/dev\/ttys\d+$/.test(x)));
  cache = { at: Date.now(), set };
  return set;
}

// pid → '/dev/ttysNNN'
export function ttysOf(pids) {
  if (!pids.length) return Promise.resolve(new Map());
  return new Promise(resolve => execFile('ps', ['-o', 'pid=,tty=', '-p', pids.join(',')], (err, out) => {
    const m = new Map();
    if (!err) for (const l of String(out).split('\n')) { const x = l.trim().match(/^(\d+)\s+(ttys\d+)$/); if (x) m.set(Number(x[1]), `/dev/${x[2]}`); }
    resolve(m);
  }));
}
// 그 pid가 iTerm2 세션 안에 있으면 그 tty
export async function itermTtyOf(pid) {
  const tty = (await ttysOf([pid])).get(pid);
  return tty && (await itermTtys()).has(tty) ? tty : null;
}

// 그 tty의 세션에 쓴다. parts: [[글, Enter를 붙일지]...] 사이에 잠깐 쉰다
const WRITE = `on run argv
  set t to item 1 of argv
  tell application "iTerm2"
    repeat with w in windows
      repeat with b in tabs of w
        repeat with s in sessions of b
          if tty of s is t then
            set i to 2
            repeat while i < (count of argv)
              if item (i + 1) of argv is "1" then
                tell s to write text (item i of argv)
              else
                tell s to write text (item i of argv) newline NO
              end if
              delay 0.2
              set i to i + 2
            end repeat
            return "ok"
          end if
        end repeat
      end repeat
    end repeat
  end tell
  return "none"
end run`;
async function write(tty, parts) {
  if (!/^\/dev\/ttys\d+$/.test(tty)) throw new Error('터미널을 찾지 못했습니다.');
  const r = await osa(WRITE, [tty, ...parts.flatMap(([text, enter]) => [text, enter ? '1' : '0'])]).catch(e => { throw new Error(/-1743|not allowed|허용/i.test(e.message) ? 'iTerm2를 제어할 권한이 없습니다. 시스템 설정 > 개인정보 보호 및 보안 > 자동화에서 허용해 주세요.' : 'iTerm2에 보내지 못했습니다.'); });
  if (r !== 'ok') throw new Error('그 iTerm2 세션을 찾지 못했습니다. 닫혔을 수 있습니다.');
  return { ok: true };
}
const ESC = '\x1b';
export const itermSend = (tty, text) => write(tty, [[`${ESC}[200~${String(text).replace(/\r\n?/g, '\n')}${ESC}[201~`, false], ['', true]]);
const KEYS = { Enter: ['', true], Escape: [ESC, false], Tab: ['\t', false], Up: [`${ESC}[A`, false], Down: [`${ESC}[B`, false] };
export function itermKey(tty, key) {
  if (!KEYS[key]) throw new Error('모르는 키입니다.');
  return write(tty, [KEYS[key]]);
}
