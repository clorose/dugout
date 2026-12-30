// 테스트가 화면·엔진의 문구를 정답으로 적어 두지 않는지 본다. 적어 두면 문구를 고칠 때마다 기능과 상관없이 테스트가 깨진다.
// 걸리면 test/_ko.mjs의 ko('키')·koRe('키')·promptRe('이름', '부분')으로 번역 파일에서 불러오거나, data-* 값이나 상태로 확인한다
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const at = p => new URL(`../${p}`, import.meta.url), hangul = s => s.match(/[가-힣]/g)?.length ?? 0;
const words = Object.values(JSON.parse(readFileSync(at('locales/ko.json'), 'utf8'))).filter(v => typeof v === 'string' && hangul(v)), exact = new Set(words);
const guides = readdirSync(at('locales/prompts/ko')).map(f => readFileSync(at(`locales/prompts/ko/${f}`), 'utf8')); // AI에게 보내는 글
const LITERAL = /'((?:\\.|[^'\\\n])*)'|`((?:\\.|[^`\\])*)`|\/((?:\\.|[^/\\\n])+)\//g;
const SCREEN = /(?:toHaveText|toContainText|getByText|getByLabel|getByTitle|hasText:|name:|toHaveAttribute\([^,]*,)\s*\(?\[?\s*$/; // 이 바로 뒤에 온 글은 화면에서 찾는 글이다
// 문구 자체를 보는 시험
const SKIP = new Set(['ui-words.test.mjs', 'i18n.test.mjs', 'i18n-runtime.test.mjs', 'i18n.spec.mjs']);
// 사용자가 치는 말이나 지어낸 글인데 사용법의 예시와 겹친 것
const TYPED = new Set([
  '로그인 버그 고쳐', '테스트 추가해', '테스트 돌려 줘', '1/ 응 그렇게 해 2/ 머지해', '7번 끝나면 8번에 이어서 해', '코덱스, 클로드2', '어디까지 됐어?', '머지해 주세요', '!역할 클로드2 없음', '클로드2 크리틱',
  '클로드2 비용이 얼마나 드는지 따진다', '비용이 얼마나 드는지 따진다', '꼭 해야 하는지 따진다', '반대한다. 꼭 해야 하는지 따진다',
  '로그인이 필요합니다', '중단했습니다', '커밋했습니다', '모르겠습니다', '하지 않았습니다.', '터미널에서 보냄', '작업 모드로 바꿨습니다', '쟁점이 정리돼 토론을 마칩니다.', '원래 폴더는 그대로',
  '커밋 내용 확인하고 답해', '1번에 커밋하라 하고', '마지막 말이 커밋할지 묻고 있음', '통과하면 개수만', '2번은 비용도 보게 해', '무시하는 파일',
  '초록', '다음', '검색', '릴리스 노트', '분기했습니다', // 지어낸 대화·문서 속 글
  '이 계획 괜찮아?', '이 코드 괜찮아?', '뭘 할지 모르겠어', // 번역하기 전의 기준 값
]);
// 글 하나가 번역 문구에 기대는가: 여섯 글자 넘게 겹치거나, 화면에서 찾는 글이 문구와 똑같다
const leans = (text, screen) => !TYPED.has(text) && (hangul(text) >= 6 ? [...words, ...guides].some(w => w.includes(text)) : screen && exact.has(text));

function found(src, e2e) {
  const out = [];
  src.split('\n').forEach((line, i) => {
    if (/^\s*\/\//.test(line) || !/\bassert[.(]|\bexpect[.(]|getBy|hasText|\b(?:said|reply|dm|until|says)\(/.test(line)) return;
    for (const m of line.matchAll(LITERAL)) {
      const text = (m[1] ?? m[2] ?? m[3].replace(/^\^|\$$/g, '')).replace(/\\n/g, '\n').replace(/\\(.)/g, '$1').trim();
      if (hangul(text) && leans(text, e2e && SCREEN.test(line.slice(0, m.index)))) out.push(`${i + 1}: ${text}`);
    }
  });
  return out;
}

test('테스트에 화면·엔진 문구를 정답으로 적지 않는다', () => {
  const bad = ['test', 'e2e'].flatMap(d => readdirSync(at(d)).filter(f => /\.mjs$/.test(f) && !SKIP.has(f)).flatMap(f => found(readFileSync(at(`${d}/${f}`), 'utf8'), d === 'e2e').map(x => `${d}/${f}:${x}`)));
  assert.deepEqual(bad, [], `test/_ko.mjs로 번역 파일에서 불러오세요\n${bad.join('\n')}`);
});
