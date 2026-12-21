// duggle pair / join / peers / unpair: duggle끼리 짝 짓기 (lib/peers.mjs)
import { pair, join, unjoin, loadPeers, loadPeerConf, unpairSelf, call } from './peers.mjs';
import { tt } from './i18n.mjs';

const help = () => tt('peer.help');

const opt = (a, k) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : undefined; };

export async function peerCli([cmd, ...a]) {
  try {
    if (a.includes('-h') || a.includes('--help')) { console.log(help()); return 0; }
    if (cmd === 'pair') {
      const r = pair({ bind: opt(a, '--bind'), address: opt(a, '--address'), port: opt(a, '--port'), rotate: a.includes('--rotate') });
      console.log(tt('peer.pairing', { bind: r.conf.bind, port: r.conf.port, code: r.code }));
      if (r.loopback) console.log(tt('peer.loopback'));
      return 0;
    }
    if (cmd === 'join') {
      const code = a.find(x => x.startsWith('dugout1:'));
      if (!code) { console.error(help()); return 2; }
      const r = await join(code, { name: opt(a, '--name') });
      console.log(tt('peer.joined', { name: r.name, where: `${r.url}${r.os ? `, ${r.os}` : ''}` }));
      return 0;
    }
    if (cmd === 'unpair') {
      if (a[0]) { unjoin(a[0]); console.log(tt('peer.unjoined', { name: a[0] })); }
      else { unpairSelf(); console.log(tt('peer.stopped')); }
      return 0;
    }
    if (cmd === 'peers') {
      const c = loadPeerConf();
      console.log(c ? tt('peer.selfListening', { bind: c.bind, port: c.port }) : tt('peer.selfOff'));
      const l = loadPeers();
      if (!l.length) console.log(tt('peer.noPeers'));
      for (const p of l) {
        const ok = await call(p, 'GET', '/peer/ping', null, 3000).then(r => tt('peer.reachable', { os: r.os }), e => tt('peer.unreachable', { msg: e.message }));
        console.log(tt('peer.peerLine', { name: p.name, url: p.url, ok }));
      }
      return 0;
    }
  } catch (e) { console.error(e.message); return 1; }
  console.error(help()); return 2;
}
