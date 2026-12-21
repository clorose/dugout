// duggle run / attach / ls: 터미널에서 duggle 터미널을 다룬다 (lib/pty.mjs)
//   duggle run [--] claude --resume …   지금 폴더·환경 변수 그대로 AI를 띄우고 이 터미널에 붙인다. 웹에서 보고 답장할 수 있다
//   duggle attach [ID]                  떠 있는 세션에 이 터미널을 붙인다 (하나뿐이면 ID 없이)
//   duggle ls                           떠 있는 세션 목록
// 붙어 있는 동안 Ctrl+] 를 누르면 떼어 낸다. 세션은 계속 돌고, 웹에서도 계속 보인다
import { request, ptyList, attachHere, cliOf, ptyProblem } from './pty.mjs';
import { tilde } from './folders.mjs';
import { tt } from './i18n.mjs';

const help = () => tt('pty.help');

export async function ptyCli([cmd, ...rest]) {
  try {
    if (rest[0] === '-h' || rest[0] === '--help') { console.log(help()); return 0; }
    if (ptyProblem()) { console.error(ptyProblem()); return 1; }
    if (cmd === 'ls') {
      const l = await ptyList();
      if (!l.length) { console.log(tt('pty.noSessions')); return 0; }
      for (const t of l) console.log(`${t.id}  ${[t.cmd, ...t.args].join(' ').slice(0, 60)}  ${tilde(t.cwd)}`);
      return 0;
    }
    if (cmd === 'attach') {
      let id = rest[0];
      if (!id) {
        const l = await ptyList();
        if (l.length !== 1) { console.error(l.length ? tt('pty.pickOne', { n: l.length }) : tt('pty.noSessions')); return 1; }
        id = l[0].id;
      }
      return await attachHere(id);
    }
    if (cmd === 'run') {
      const argv = rest[0] === '--' ? rest.slice(1) : rest;
      if (!argv.length) { console.error(help()); return 2; }
      const [c, ...args] = argv;
      const t = await request({ op: 'spawn', cli: cliOf(c, args), cmd: c, args, cwd: process.cwd(), env: process.env, cols: process.stdout.columns || 120, rows: process.stdout.rows || 40 });
      if (!process.stdout.isTTY) { console.log(t.id); return 0; } // 터미널이 아니면 띄우기만 하고 ID를 알려 준다
      return await attachHere(t.id);
    }
  } catch (e) { console.error(e.message); return 1; }
  console.error(help()); return 2;
}
