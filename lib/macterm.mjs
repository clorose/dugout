// 맥 iTerm2·Terminal.app에서 그냥 `claude`로 켠 세션에 답장한다. 앱의 공식 자동화(AppleScript)로 그 탭에 입력을 넣는다
//   Claude 프로세스의 터미널(tty)과 탭의 tty를 맞춰서 찾는다. 앱이 꺼져 있으면 켜지 않는다
//   처음 한 번 macOS가 "iTerm2(Terminal) 제어 허용"을 묻는다 (시스템 설정 > 개인정보 보호 및 보안 > 자동화)
//   글은 붙여 넣기(bracketed paste)로 감싸서 넣고 Enter를 따로 보낸다. 여러 줄이어도 중간에 보내지지 않는다
import { execFile } from 'node:child_process';
import { tt } from './i18n.mjs';

const osa = (script, args = []) => new Promise((resolve, reject) => {
  execFile('osascript', ['-', ...args], { timeout: 8000 }, (err, out, stderr) => {
    if (err) { err.stderrText = String(stderr ?? ''); return reject(err); }
    resolve(String(out).trim());
  }).stdin.end(script);
});

// 지금 열린 iTerm2 세션·Terminal.app 탭의 tty → 앱 ('iterm' | 'terminal'). 2초 동안은 지난 결과를 준다 (화면이 자주 묻는다)
//   앱이 꺼져 있으면 묻지 않는다 (tell application이 앱을 켜 버린다)
let cache = { at: 0, map: new Map() };
const TTYS = `set AppleScript's text item delimiters to ","
set r to ""
if application "iTerm2" is running then
  tell application "iTerm2" to set l to tty of every session of every tab of every window
  set r to r & "iterm:" & (l as text) & linefeed
end if
if application "Terminal" is running then
  tell application "Terminal" to set l to tty of every tab of every window
  set r to r & "terminal:" & (l as text) & linefeed
end if
return r`;
export async function termTtys() {
  if (process.platform !== 'darwin') return new Map();
  if (Date.now() - cache.at < 2000) return cache.map;
  let out = '';
  try { out = await osa(TTYS); } catch {}
  const map = new Map();
  for (const line of out.split('\n')) { const m = line.match(/^(iterm|terminal):(.*)$/); if (m) for (const t of m[2].split(/,\s*/).map(x => x.trim())) if (/^\/dev\/ttys\d+$/.test(t)) map.set(t, m[1]); }
  cache = { at: Date.now(), map };
  return map;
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
// 그 pid가 iTerm2·Terminal.app 안에 있으면 { tty, app }
export async function termOf(pid) {
  const tty = (await ttysOf([pid])).get(pid), app = tty && (await termTtys()).get(tty);
  return app ? { tty, app } : null;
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
// Terminal.app은 탭에 글을 넣으면 Enter가 늘 따라온다 (do script). 그래서 Enter 말고 다른 키는 못 보낸다
const TERM_WRITE = `on run argv
  set t to item 1 of argv
  tell application "Terminal"
    repeat with w in windows
      repeat with b in tabs of w
        if tty of b is t then
          do script (item 2 of argv) in b
          return "ok"
        end if
      end repeat
    end repeat
  end tell
  return "none"
end run`;
const APP = { iterm: 'iTerm2', terminal: 'Terminal' };
async function write({ tty, app }, parts) {
  if (!/^\/dev\/ttys\d+$/.test(tty) || !APP[app]) throw new Error(tt('err.termNotFound'));
  let args = [tty, ...parts.flatMap(([text, enter]) => [text, enter ? '1' : '0'])], script = WRITE;
  if (app === 'terminal') {
    // 마지막이 Enter 하나인 것만 된다: 글(붙여 넣기) + Enter, 또는 Enter만
    const [last, ...rest] = [...parts].reverse();
    if (!last?.[1] || last[0] !== '' || rest.some(([, e]) => e) || rest.length > 1) throw new Error(tt('err.terminalAppKeys'));
    args = [tty, rest[0]?.[0] ?? '']; script = TERM_WRITE;
  }
  const r = await osa(script, args).catch(e => { throw new Error(/-1743|not allowed|허용/i.test(e.stderrText ?? '') ? tt('err.termNoPermission', { app: APP[app] }) : tt('err.termSendFailed', { app: APP[app] })); });
  if (r !== 'ok') throw new Error(tt('err.termWindowGone', { app: APP[app] }));
  return { ok: true };
}
const ESC = '\x1b';
export const termSend = (term, text) => write(term, [[`${ESC}[200~${String(text).replace(/\r\n?/g, '\n')}${ESC}[201~`, false], ['', true]]);
const KEYS = { Enter: ['', true], Escape: [ESC, false], Tab: ['\t', false], Up: [`${ESC}[A`, false], Down: [`${ESC}[B`, false] };
export function termKey(term, key) {
  if (!KEYS[key]) throw new Error(tt('err.unknownKey'));
  return write(term, [KEYS[key]]);
}
