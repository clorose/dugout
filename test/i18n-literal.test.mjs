// 번역을 거치지 않은 한국어가 코드에 새로 들어오면 실패한다   node --test
// 근거: 사용자가 정한 것: 새 기능은 처음부터 네 언어로 만든다. 나중에 번역을 다시 하는 일이 없게 한다
// 실패하면: 화면·기록·오류에 나오는 말이면 locales/*.json 네 개에 넣고 tr()(화면)·tt()(엔진)로 쓴다. 사용자에게 안 보이는 값(기록에 저장하는 이름, 알아듣는 낱말)일 때만 아래 목록에 더한다
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const HANGUL = /[가-힣]/, files = (d, re = /\.m?js$/) => readdirSync(d).filter(f => re.test(f)).map(f => `${d}/${f}`);
// 주석을 뺀 코드에서 따옴표·백틱 글과 정규식을 하나씩 꺼낸다. ${…} 안은 코드로 다시 본다
function literals(src) {
  const out = []; let i = 0, prev = '';
  const text = q => { let s = ''; i++; while (i < src.length && src[i] !== q) { if (src[i] === '\\') { s += src[i++] + src[i++]; continue; } if (q === '`' && src.startsWith('${', i)) { out.push(['글', s]); s = ''; i += 2; prev = '{'; code('}'); i++; continue; } s += src[i++]; } i++; out.push(['글', s]); prev = q; };
  const regex = () => { let s = '', box = false; i++; while (i < src.length && (box || src[i] !== '/')) { if (src[i] === '\\') s += src[i++]; else if (src[i] === '[') box = true; else if (src[i] === ']') box = false; s += src[i++]; } i++; out.push(['정규식', s]); prev = '/'; };
  function code(end) {
    for (let deep = 0; i < src.length;) { const c = src[i];
      if (src.startsWith('//', i)) { while (i < src.length && src[i] !== '\n') i++; continue; }
      if (src.startsWith('/*', i)) { i = src.indexOf('*/', i) + 2; continue; }
      if (c === "'" || c === '"' || c === '`') { text(c); continue; }
      if (c === '/' && (/[=(,:;!&|?{}[+\n>]/.test(prev) || prev === '' || /\b(?:return|typeof|of|in)\s*$/.test(src.slice(Math.max(0, i - 10), i)))) { regex(); continue; }
      if (c === '}' && end && !deep) return; if (c === '{') deep++; if (c === '}') deep--;
      if (!/\s/.test(c)) prev = c;
      i++;
    }
  }
  code(); return out;
}
const texts = f => literals(readFileSync(f, 'utf8')).filter(([k, s]) => k === '글' && HANGUL.test(s)).map(x => x[1]);

test('찾는 도구: 주석과 정규식은 빼고, 글과 ${} 안의 글은 찾는다', () => {
  const src = "// 주석\nconst a = '하나', b = `둘 ${x ? '셋' : y / 2} 넷`; /* 다섯 */ if (/여섯['\"/]/.test(a)) t('ok'); // 일곱\nf(\"여덟\");";
  assert.deepEqual(literals(src).filter(([k, s]) => k === '글' && HANGUL.test(s)).map(x => x[1].trim()).sort(), ['넷', '둘', '셋', '여덟', '하나'].sort());
});

// 기록에 저장하는 이름과 엔진 명령 이름. 화면에는 이것을 tr()로 바꿔 보여 준다
const UI_OK = new Set(['코드리뷰', '의장 결론', '제안', '찬성', '반대', '변호', '검사', '공격', '토론', '기타', '서버', '백엔드 + 화면', '빌드 미리보기']);
test('화면 코드(ui/app)에 번역 안 된 한국어가 없다', () => {
  const bad = files('ui/app').flatMap(f => texts(f).filter(s => !UI_OK.has(s)).map(s => `${f}: ${s.slice(0, 80)}`)); assert.deepEqual(bad, [], 'locales 네 개에 넣고 tr()로 쓰세요');
});

const bare = l => { for (let was; was !== l;) { was = l; l = l.replace(/\$\{[^{}]*\}/g, ''); } return l; }; // ${} 안은 견주는 값이라 뺀다
test('엔진이 던지는 오류와 기록에 적는 말은 tt()를 거친다', () => {
  const bad = [...files('lib').filter(f => f !== 'lib/roles.mjs') /* 토론 방식의 이름. 화면에 나올 때 바꾸고 i18n-runtime.test.mjs가 확인한다 */, ...files('adapters'), ...files('discord'), 'debate.mjs', 'ui/server.mjs'].flatMap(f => readFileSync(f, 'utf8').split('\n').flatMap((l, i) => /^\s*(?:\/\/|\*)/.test(l) ? [] : [...bare(l).matchAll(/(?:Error\(|\b(?:text|error|msg|message|title|label):)\s*(['"`])((?:(?!\1).)*[가-힣](?:(?!\1).)*)\1/g)].filter(m => m[2] !== '의장').map(m => `${f}:${i + 1}: ${m[2].slice(0, 80)}`)));
  assert.deepEqual(bad, [], 'locales 네 개에 넣고 tt()로 쓰세요');
});

test('코드가 부르는 문구 이름은 모두 locales에 있다', () => {
  const ko = JSON.parse(readFileSync('locales/ko.json', 'utf8')), bad = [];
  for (const f of [...files('ui/app'), ...files('lib'), ...files('discord'), 'debate.mjs', 'ui/server.mjs']) for (const m of readFileSync(f, 'utf8').matchAll(/\b(?:tr|tt)\(\s*'([\w.-]+)'/g)) if (!Object.hasOwn(ko, m[1])) bad.push(`${f}: ${m[1]}`);
  assert.deepEqual(bad, []);
});
