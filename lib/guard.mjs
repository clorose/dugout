// 웹 서버로 온 요청이 lycao 화면에서 온 것인지 가린다. 로그인이 없어서, 이게 없으면 사용자가 연 다른 웹페이지가
// 사용자의 브라우저를 시켜 AI에게 지시를 보낼 수 있다.
import { tt } from './i18n.mjs';

const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]']);
const extra = () => (process.env.DUGOUT_HOSTS ?? '').split(/[\s,]+/).filter(Boolean).map(h => h.toLowerCase());
const parse = u => { try { return new URL(u); } catch { return null; } };

// 막을 이유(글)를 돌려준다. 괜찮으면 null
export function blocked(req) {
  const h = req.headers, host = parse(`http://${h.host ?? ''}`);
  // 1. 접속한 주소: 공격자 도메인을 127.0.0.1로 돌려놓고 같은 사이트인 척하는 것(DNS rebinding)을 막는다.
  //    *.ts.net은 Tailscale이 관리해서 남이 127.0.0.1로 돌릴 수 없다
  const name = host?.hostname.toLowerCase();
  if (!name || !(LOCAL.has(name) || name.endsWith('.ts.net') || extra().includes(name))) return tt('err.hostNotAllowed', { host: h.host ?? tt('common.none') });
  // 2. 보낸 화면: 브라우저는 다른 페이지가 보낸 요청에 그 페이지 주소를 붙인다. 포트까지 같아야 한다 (다른 localhost 서버도 남이다)
  if (h.origin !== undefined && parse(h.origin)?.host !== h.host.toLowerCase()) return tt('err.crossSite');
  // 3. 주소를 안 붙이는 요청(이미지 태그 등)은 브라우저가 붙이는 Sec-Fetch-Site로 가린다. 링크로 첫 화면을 여는 것은 괜찮다
  const site = h['sec-fetch-site'];
  if (site && site !== 'same-origin' && site !== 'none' && !(req.method === 'GET' && req.url.split('?')[0] === '/')) return tt('err.crossSite');
  return null;
}
// 이 컴퓨터의 화면에서 온 요청인지. 폰처럼 다른 기기에서 누르면 거기서는 안 보이고 이 컴퓨터에 창이 뜨는 일을 가린다
export const fromHere = req => LOCAL.has(parse(`http://${req.headers.host ?? ''}`)?.hostname.toLowerCase());
