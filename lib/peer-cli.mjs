// duggle pair / join / peers / unpair: duggle끼리 짝 짓기 (lib/peers.mjs)
import { pair, join, unjoin, loadPeers, loadPeerConf, unpairSelf, call } from './peers.mjs';

const HELP = `duggle끼리 짝 짓기: 다른 기기(WSL, 다른 맥)의 duggle 세션을 이 기기 웹에서 보고 답장합니다.
길은 Tailscale(두 기기 모두 같은 계정으로 로그인)이고, 중계 서버는 없습니다.

  세션이 있는 기기에서:
    duggle pair [--bind 주소] [--address 주소] [--port 4748] [--rotate]
        Tailscale 주소로 듣기 시작하고 짝 코드(dugout1:…)를 보여 줍니다. 그 기기에서 duggle-ui가 켜져 있어야 합니다
        --rotate: 새 비밀 값을 만듭니다 (전에 붙은 기기는 다시 join 해야 합니다)
    duggle unpair              듣기를 끕니다
  보는 기기에서:
    duggle join <코드> [--name 이름]   붙습니다. 그 기기의 세션이 웹의 열린 세션에 "이름" 표로 나옵니다
    duggle unpair <이름>               떼어 냅니다
    duggle peers                       붙은 기기와 닿는지`;

const opt = (a, k) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : undefined; };

export async function peerCli([cmd, ...a]) {
  try {
    if (a.includes('-h') || a.includes('--help')) { console.log(HELP); return 0; }
    if (cmd === 'pair') {
      const r = pair({ bind: opt(a, '--bind'), address: opt(a, '--address'), port: opt(a, '--port'), rotate: a.includes('--rotate') });
      console.log(`${r.conf.bind}:${r.conf.port}에서 듣습니다 (이 기기에서 duggle-ui가 켜져 있어야 합니다).\n\n보는 기기에서 실행하세요:\n\n  duggle join ${r.code}\n\n이 코드는 비밀번호와 같습니다. 이 기기의 AI 세션에 답장할 수 있으니 내 기기에만 붙여 넣으세요.`);
      if (r.loopback) console.log('\n(주소가 이 기기 안(127.0.0.1)이라 다른 기기에서는 닿지 않습니다. 시험용입니다.)');
      return 0;
    }
    if (cmd === 'join') {
      const code = a.find(x => x.startsWith('dugout1:'));
      if (!code) { console.error(HELP); return 2; }
      const r = await join(code, { name: opt(a, '--name') });
      console.log(`붙었습니다: ${r.name} (${r.url}${r.os ? `, ${r.os}` : ''}). 웹의 열린 세션에 ${r.name} 표로 나옵니다.`);
      return 0;
    }
    if (cmd === 'unpair') {
      if (a[0]) { unjoin(a[0]); console.log(`떼어 냈습니다: ${a[0]}`); }
      else { unpairSelf(); console.log('듣기를 껐습니다. 5초 안에 duggle-ui가 닫습니다.'); }
      return 0;
    }
    if (cmd === 'peers') {
      const c = loadPeerConf();
      console.log(c ? `이 기기: ${c.bind}:${c.port}에서 듣는 중` : '이 기기: 듣지 않음 (duggle pair로 켭니다)');
      const l = loadPeers();
      if (!l.length) console.log('붙은 기기: 없음 (duggle join <코드>)');
      for (const p of l) {
        const ok = await call(p, 'GET', '/peer/ping', null, 3000).then(r => `닿음 (${r.os})`, e => `안 닿음: ${e.message}`);
        console.log(`붙은 기기: ${p.name}  ${p.url}  ${ok}`);
      }
      return 0;
    }
  } catch (e) { console.error(e.message); return 1; }
  console.error(HELP); return 2;
}
