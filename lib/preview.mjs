// 목록 줄에 보일 한 줄. 붙인 그림의 경로("[이미지: /…/uploads/이름]", lib/uploads.mjs)는 "그림"으로 줄이고 그 뒤에 쓴 말을 보인다
import { tt } from './i18n.mjs';

const IMG = /\[(?:이미지|Image|画像|图片): [^\]\n]*\/uploads\/\d{8}-\d{6}-[0-9a-f]{8}\.(?:png|jpg|gif|webp)\]/g;
const ORCA = /^\s*::orca-visual\{([^}\n]*)\}\s*$/gm; // Orca의 AI가 띄운 HTML. 제목만 남긴다
const LINK = /\[([^\]\n]+)\]\((?:[^()\n]|\([^()\n]*\))*(?:\)|$)/gm; // 링크는 글자만 남긴다. 주소가 길면 정작 할 말이 줄에서 잘린다 (받을 때 이미 잘려 닫는 괄호가 없는 것도)
export function firstLine(s, n = 140) {
  const all = String(s ?? ''), imgs = all.match(IMG)?.length ?? 0;
  const line = (all.replace(IMG, '').replace(ORCA, (_, a) => a.match(/title="([^"]*)"/)?.[1] ?? '').replace(LINK, '$1').split('\n').map(x => x.trim()).find(Boolean) ?? '').replace(/\*\*|`/g, '').replace(/^#+\s*/, '');
  const l = [imgs && tt(imgs > 1 ? 'list.images' : 'list.image', { n: imgs }), line].filter(Boolean).join(' · ');
  return l.length > n ? l.slice(0, n) + '…' : l;
}
