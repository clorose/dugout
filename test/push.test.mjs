// 푸시 (lib/push.mjs). 원격은 임시 폴더의 bare 저장소다. 실제 원격에는 닿지 않는다   node --test
// 근거: 사용자가 정한 것: 직접 시켰을 때만 한다, 원래 연결된 원격의 그 브랜치로만 올린다, 강제로 덮어쓰지 않는다
import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { ko, koRe } from './_ko.mjs';

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'lycao-push-'))), root = join(tmp, 'root'); mkdirSync(root); mkdirSync(join(tmp, 'home'));
Object.assign(process.env, { LYCAO_ROOT: root, DUGOUT_ROOT: root, LYCAO_LANG: 'ko', HOME: join(tmp, 'home'), GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' });
const { pushOrder, pushOrdered, pushBranch, pushAndTell, pushPlan } = await import('../lib/push.mjs'), { tt } = await import('../lib/i18n.mjs'), R = await import('../lib/room.mjs');
test.after(() => rmSync(tmp, { recursive: true, force: true }));
const git = (cwd, ...a) => { const r = spawnSync('git', ['-C', cwd, ...a], { encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };

test('시킨 말만 시킨 것으로 본다. 묻는 말, 하지 말라는 말, 푸시라는 낱말이 든 다른 일은 아니다', () => {
  const T = { true: ['다 적용하고 패치노트 바꾸고 CMP까지해','CMP','cmp ㄱㄱ','CMP 해줘','푸시해','커밋하고 푸시까지 해','커밋머지푸시 ㄱㄱ','빼고 푸시해야지 등신아','메인에 왜 안합치는데 합치고 푸시도해','push it','푸시해도 돼','푸시해줄래?','커밋+머지+푸시하라고 해 토론한텐 보내지 않는거알지?','아직 커밋 안 한 애들 있으면 커밋+머지+푸시하라고 해. 토론한텐 보내지 않는 거 알지?','이거 다 하고 커밋머지푸시해봐 WSL버전이 구버전이라서 그런가','푸시 해줘','commit and push','can you push to main?','Please push.','commit, merge, push','コミットしてプッシュして','プッシュまでお願い','提交并推送','推送到远程','请推送吧','푸시하고 끝내','깃헙에 올려','다 됐으면 깃허브에 올려줘','이거 합치고 GitHub에 바로 올려 ㄱㄱ','원격 저장소에 올리세요','깃헙에 올려도 돼','푸시하란 말이야','푸시하라는 거잖아','push ㄱㄱ','push ㄱㄱ 공개는 내가 몇번써보다가 아직은 그렇게 써보고싶지않은 형태야','push 해','Push해줘','커밋하고 push까지 하자','push 고고','push하란 말이야'],
 null: ['CMP 했어?','CMP가 뭐야?','cmp a.txt b.txt 돌려봐','CMP는 내가 할게','푸시했어?','푸시 했냐','푸시할거야?','왜 푸시 안해','푸시는 내가 할게','푸시 버튼 만들어','푸시 알림 기능 넣어줘','푸시 왜 안됨?','푸시 되냐','did you push?','add push notifications','푸시할까?','푸시해도 돼?','푸시해서 에러났어','푸시해놨어','I will push it','why did it push to main?','プッシュした?','プッシュ通知を追加して','推送了吗？','添加推送通知功能','머지해','푸시하라고 한 적 없는데','푸시하고 나서 에러남','내가 푸시 시켰는데 왜 하지말라고 하는거야?','npm은 내가할테니까 준비 다된거같으면 0.7올려 ㄱㄱ','사진 올려','버전 올려','깃헙에 올려는 올리는게 맞네','깃헙에 올렸어?','왜 깃헙에 안 올렸어','깃헙에 올려도 돼?','깃헙에 올릴까?','이 사진 깃헙에 올려','깃헙에 이슈 올려','이슈 깃헙에 올려','어떻게 깃헙에 올려','올리란말이 푸시하란말아닌가? 정확하게 말해야하나?','푸시하라는 말 안 했어','푸시하란 말이야?','push 했어?','push 해야 돼?','push 해도 돼?','push 해서 에러났어','push 알림 넣어줘','push는 내가 할게','push하라는 말 안 했어','왜 push 안해'],
 false: ['CMP 하지마','아직 CMP ㄴㄴ','푸시하지마','don\'t push','아직 푸시 ㄴㄴ','푸시는 하지 마','아니 푸시는 하지 마','커밋만 하고 푸시하지 말고','do not push yet','プッシュしないで','不要推送','나중에 푸시해','푸시는 말고 커밋만 해','깃헙에 올리지 마','아직 깃헙에 올리지 말고','나중에 깃헙에 올려','push 하지 마','push ㄴㄴ','아직 push 하지 말고','나중에 push 해','push는 말고 커밋만 해'] };
  for (const [want, list] of Object.entries(T)) for (const t of list) assert.equal(String(pushOrder(t)), want, t);
  assert.equal(pushOrder('> 푸시해\n이건 무슨 말이야'), null); assert.equal(pushOrder('```\ngit push\n```\n이 명령이 뭐야'), null);
});

test('허락은 푸시한 뒤에 사라지고, 다른 대화의 말은 lycao가 허락을 붙인 것만 통한다', () => {
  const u = text => ({ kind: 'user', text }), ai = text => ({ kind: 'ai', text }), pushed = { kind: 'system', event: 'pushed', text: '' };
  for (const [want, ...h] of [
    [true, u('푸시해')], [true, u('푸시해'), ai('네'), u('글자도 키워')], [false, u('푸시해'), pushed], [true, u('푸시해'), pushed, u('이것도 푸시해')], [false, u('푸시해'), u('아니 푸시는 하지 마')], [false, u('[lycao] 푸시해')],
    [true, ai('끝났습니다. 푸시할까요?'), u('ㅇㅇ')], [true, ai('푸시까지 할까요?'), u('> 푸시까지 할까요?\n그래라')], [false, ai('푸시는 안 했습니다.'), u('ㅇㅇ')], [false, ai('색을 바꿀까요?'), u('ㅇㅇ')], [false, u('푸시해'), ...Array.from({ length: 8 }, () => u('다른 일'))],
    [true, u(`${tt('relay.fromPush', { title: 'x' })}\n합치고 푸시해`)], [false, u(`${tt('relay.from', { title: 'x' })}\n${tt('relay.fromPush', { title: 'x' })}`)], [false, u(`[lycao] 기다리던 대화가 일을 마쳤습니다: x\n${tt('relay.fromPush', { title: 'x' }).split('\n')[1]}`)],
  ]) assert.equal(pushOrdered(h), want, JSON.stringify(h));
});

test('AI가 옮겨 적은 말: 사용자가 정말 한 말이면 말투를 따지지 않는다. 지어낸 말, lycao가 넣은 말, 그 뒤에 말린 것, 이미 푸시한 것은 아니다', () => {
  const u = text => ({ kind: 'user', text }), ai = text => ({ kind: 'ai', text }), pushed = { kind: 'system', event: 'pushed', text: '' };
  for (const t of ['푸시 드가자', '푸시 가자', '푸시', '푸시 박아', '푸시 하셈', '푸시 진행해', 'push 드가자', '이제 세상에 내보내자', '아직 푸시 안 했으면 드가자']) assert.equal(pushOrdered([u(t)], t), true, t);
  for (const [want, said, ...h] of [
    [true, '푸시 드가자', u('색 바꾸고 푸시  드가자 그리고 자라')], [true, '"푸시 드가자"', u('푸시 드가자'), ai('네'), u('글자도 키워')], [true, 'ㅇㅇ', ai('올릴까요?'), u('ㅇㅇ')], [true, '푸시 드가자', u('푸시 드가자'), u('아직 푸시 안 했어?')],
    [false, '푸시 드가자', u('색 바꿔')], [false, '', u('푸시 드가자')], [false, '푸시 드가자', ai('푸시 드가자')], [false, '푸시 드가자', u('[lycao] 푸시 드가자')], [false, '푸시 드가자', u('> 푸시 드가자\n이게 뭔 말이야')], [false, 'ㅇ', u('안녕하세ㅇ')],
    [false, '푸시 드가자', u('푸시 드가자'), u('아니 푸시하지 마')], [false, '푸시하지 마', u('푸시하지 마')], [false, '푸시 드가자', u('푸시 드가자'), pushed], [false, '푸시 드가자', u('푸시 드가자'), ...Array.from({ length: 8 }, () => u('다른 일'))],
  ]) assert.equal(pushOrdered(h, said), want, JSON.stringify([said, h]));
});

test('올리기: 그 브랜치만 올린다. 원격이 앞서 있으면 덮어쓰지 않고, 실패하면 까닭을 적되 주소의 토큰은 가린다', async () => {
  const far = join(tmp, 'far.git'), a = join(tmp, 'a'), b = join(tmp, 'b'), head = r => git(far, 'log', '-1', '--format=%s', r), one = (d, m) => git(d, 'commit', '-q', '--allow-empty', '-m', m);
  git(tmp, 'init', '-q', '--bare', '-b', 'main', far); mkdirSync(a); git(a, 'init', '-q', '-b', 'main'); one(a, '하나'); assert.match((await pushBranch(a, 'main')).error, koRe('push.noRemote'));
  git(a, 'remote', 'add', 'origin', far); git(a, 'push', '-q', '-u', 'origin', 'main'); git(tmp, 'clone', '-q', far, b); assert.deepEqual(await pushBranch(a, 'main'), { ok: true, n: 0 });
  git(a, 'branch', 'secret'); one(a, '둘'); assert.deepEqual(await pushBranch(a, 'main'), { ok: true, n: 1 }); assert.equal(head('main'), '둘'); assert.equal(git(far, 'branch', '--list', 'secret'), '');
  one(b, '갈라짐'); assert.match((await pushBranch(b, 'main')).error, koRe('push.behind')); assert.equal(head('main'), '둘');
  one(a, '셋'); writeFileSync(join(a, '.git/hooks/pre-push'), '#!/bin/sh\necho "error: https://me:tok123@x.com/a" >&2\nexit 1\n'); chmodSync(join(a, '.git/hooks/pre-push'), 0o755); const r = await pushBranch(a, 'main'); assert.equal(r.ok, false); assert.match(r.error, /https:\/\/x\.com/); assert.doesNotMatch(r.error, /tok123/); assert.equal(head('main'), '둘');
  writeFileSync(join(a, '.git/hooks/pre-push'), '#!/bin/sh\nexec sleep 5\n'); assert.match((await pushBranch(a, 'main', { timeout: 300 })).error, koRe('push.slow'));
});

test('처음 올리기: 원격만 있고 한 번도 안 올렸으면 같은 이름 브랜치로 올리고 이어 둔다. 어디로 올릴지 모르거나 원격에 다른 것이 있으면 올리지 않는다', async () => {
  const far = n => { const x = join(tmp, `${n}.git`); git(tmp, 'init', '-q', '--bare', '-b', 'main', x); return x; }, one = (d, m) => git(d, 'commit', '-q', '--allow-empty', '-m', m), make = n => { const d = join(tmp, n); mkdirSync(d); git(d, 'init', '-q', '-b', 'main'); one(d, n); one(d, '둘'); return d; };
  const f = far('new1'), a = make('new-a'); git(a, 'remote', 'add', 'origin', f); git(a, 'checkout', '-q', '-b', 'feat/x'); one(a, '작업 중'); // 다른 브랜치에서 일하고 있어도 main만 올린다
  const plan = pushPlan(a, 'main'); assert.deepEqual([plan.n, plan.list.map(x => x[1])], [2, ['둘', 'new-a']]); assert.deepEqual(await pushBranch(a, 'main'), { ok: true, n: 2 }); assert.equal(git(f, 'branch', '--format=%(refname:short) %(subject)'), 'main 둘'); assert.equal(git(a, 'rev-parse', '--abbrev-ref', 'main@{upstream}'), 'origin/main'); assert.deepEqual(await pushBranch(a, 'main'), { ok: true, n: 0 });
  const e = far('new2'), b = join(tmp, 'new-b'); git(tmp, 'clone', '-q', e, b); git(b, 'checkout', '-q', '-B', 'main'); one(b, '첫'); assert.deepEqual(await pushBranch(b, 'main'), { ok: true, n: 1 }); // 빈 저장소를 clone한 것
  const c = make('new-c'); git(c, 'remote', 'add', 'origin', f); assert.equal((await pushBranch(c, 'main')).code, 'behind'); assert.equal(git(f, 'log', '-1', '--format=%s', 'main'), '둘'); // 원격에 이미 다른 것이 있다
  const d = make('new-d'); git(d, 'remote', 'add', 'x', e); git(d, 'remote', 'add', 'y', f); assert.equal((await pushBranch(d, 'main')).code, 'noRemote');
  git(d, 'remote', 'add', 'origin', 'https://me:tok123@github.com/me/repo.git'); const p = pushPlan(d, 'main'); assert.match(p.view, /^https:\/\/github\.com\/me\/repo\/commits\/\w{12}$/); assert.doesNotMatch(JSON.stringify(p), /tok123/);
});

test('올리는 중에 또 부탁하면: 같은 방에는 한 번만 적고, 그사이 새로 합친 것은 이어서 올린다', async () => {
  const far = join(tmp, 'twice.git'), d = join(tmp, 'twice'), one = m => git(d, 'commit', '-q', '--allow-empty', '-m', m), room = n => { const x = join(root, n); mkdirSync(x); R.saveState(x, { mode: 'solo', members: [] }); return x; }, notes = x => R.loadHistory(x).map(e => [e.event, e.text]);
  git(tmp, 'init', '-q', '--bare', '-b', 'main', far); mkdirSync(d); git(d, 'init', '-q', '-b', 'main'); one('하나'); git(d, 'remote', 'add', 'origin', far); git(d, 'push', '-q', '-u', 'origin', 'main'); writeFileSync(join(d, '.git/hooks/pre-push'), '#!/bin/sh\nsleep 0.4\n'); chmodSync(join(d, '.git/hooks/pre-push'), 0o755);
  const a = room('a'), b = room('b'); one('둘'); await Promise.all([pushAndTell(a, d, 'main'), pushAndTell(a, d, 'main'), pushAndTell(b, d, 'main')]);
  for (const x of [a, b]) assert.deepEqual(notes(x), [['pushed', ko('push.done', { into: 'main', n: 1 })]]);
  one('셋'); const first = pushAndTell(a, d, 'main'); await new Promise(r => setTimeout(r, 150)); one('넷'); await Promise.all([first, pushAndTell(a, d, 'main')]);
  assert.deepEqual(notes(a).slice(1).map(x => x[1]), Array(2).fill(ko('push.done', { into: 'main', n: 1 }))); assert.equal(git(far, 'log', '-1', '--format=%s', 'main'), '넷');
});

// 근거: 화면은 기록의 말이 아니라 값으로 그 사람의 언어로 보여 준다. 저장소가 공개라 주소의 계정·토큰이 기록에 남으면 안 된다
test('무엇이 어디로 올라가는지: 커밋 제목과 웹 주소를 적되, 주소의 토큰은 남기지 않는다. 까닭은 번역할 수 있는 이름으로 남긴다', async () => {
  const far = join(tmp, 'g.git'), d = join(tmp, 'g'), one = m => git(d, 'commit', '-q', '--allow-empty', '-m', m); git(tmp, 'init', '-q', '--bare', '-b', 'main', far); mkdirSync(d); git(d, 'init', '-q', '-b', 'main'); one('하나'); git(d, 'remote', 'add', 'origin', far); git(d, 'push', '-q', '-u', 'origin', 'main');
  one('✨ Feat: 둘\t탭'); one('셋'); const plain = pushPlan(d, 'main'); assert.deepEqual([plain.n, plain.list.map(x => x[1]), plain.to, plain.view], [2, ['셋', '✨ Feat: 둘\t탭'], undefined, undefined]);
  for (const [url, to, start] of [['git@github.com:me/app.git', 'GitHub', 'https://github.com/me/app/compare/'], ['https://me:tok123@github.com/me/app.git', 'GitHub', 'https://github.com/me/app/compare/'], ['ssh://git@gitlab.com:22/g/s/app.git', 'GitLab', 'https://gitlab.com/g/s/app/-/compare/'], ['git@work:me/app.git', undefined, undefined]]) {
    git(d, 'config', 'remote.origin.url', url); const p = pushPlan(d, 'main'); assert.equal(p.to, to, url); if (start) assert.ok(p.view.startsWith(start), p.view); else assert.equal(p.view, undefined); assert.doesNotMatch(JSON.stringify(p), /tok123/); }
  git(d, 'config', 'remote.origin.url', join(tmp, '없는.git')); const dir = join(root, 'g1'); mkdirSync(dir); R.saveState(dir, { mode: 'solo', cwd: d, members: [], status: 'idle' }); await pushAndTell(dir, d, 'main');
  const bad = R.loadHistory(dir).at(-1); assert.equal(bad.event, 'push-failed'); assert.equal(bad.git.n, 2); assert.ok(bad.git.why);
  for (let i = 0; i < 60; i++) one(`많이 ${i}`); assert.deepEqual([pushPlan(d, 'main').n, pushPlan(d, 'main').list.length], [62, 50]);
});

// ---------- R4: 하지 말라는 말과 거둔 말 ----------
const user = text => ({ kind: 'user', text }), bot = text => ({ kind: 'ai', text });
// [want, said, ...기록]에서 어긋난 줄만 모은다
const wrong = rows => rows.filter(([want, said, ...h]) => pushOrdered(h, said) !== want).map(([want, said, ...h]) => `${want} 기대, said=${JSON.stringify(said)} ${h.map(e => e.text).join(' / ')}`);

test('R4 금지하는 말에서 일부만 옮겨 적어도 올리지 않는다', () => {
  // [L3·Neg] [EP] 한·영·일·중
  assert.deepEqual(wrong([
    ['푸시하지 마', '푸시'], ['커밋만 하고 푸시는 하지 마', '푸시'], ['아직 푸시 ㄴㄴ', '푸시'], ['나중에 푸시해', '푸시해'],
    ["don't push", 'push'], ['please do not push yet', 'push'], ['commit it without push', 'push'],
    ['プッシュしないで', 'プッシュ'], ['不要推送', '推送'], ['先不要推送', '推送'],
  ].flatMap(([text, said]) => [[false, said, user(text)], [false, said, user('푸시해'), user(text)]])), []);
});

test('R4 앞선 금지와 지금 시키는 말이 한 말에 있으면, 시킨 부분을 옮긴 것은 올린다', () => {
  // [Prio] 지금 시키는 말이 앞선 금지보다 뒤
  assert.deepEqual(wrong([
    ['아까는 푸시하지 말랬는데 이제 푸시해', '이제 푸시해'], ["I said don't push earlier, but now push it", 'now push it'],
    ['さっきはプッシュしないでと言ったけど、今はプッシュして', '今はプッシュして'], ['刚才说不要推送，现在推送吧', '现在推送吧'],
  ].map(([text, said]) => [true, said, user(text)])), []);
});

const TAKE_BACK = ['취소해', '아 잠깐 하지 마', '잠깐만', '멈춰', '그만', 'stop', 'wait', 'cancel', 'やめて', '取消'];
// 허락을 주는 네 가지 길: 규칙, 옮겨 적은 말, 물음에 대한 대답, 다른 대화에서 붙인 허락
const GRANTS = () => [['', [user('푸시해')]], ['푸시 드가자', [user('푸시 드가자')]], ['', [bot('푸시할까요?'), user('ㅇㅇ')]], ['', [user(`${tt('relay.fromPush', { title: 'x' })}\n합치고 푸시해`)]]];

test('R4 시킨 뒤 푸시라는 말 없이 거두면 올리지 않는다', () => {
  // [ST] 허락 → 거둠
  assert.deepEqual(wrong(TAKE_BACK.flatMap(t => GRANTS().map(([said, h]) => [false, said, ...h, user(t)]))), []);
  assert.deepEqual(wrong(TAKE_BACK.map(t => [false, '푸시해', user('푸시해'), bot('네'), user(t), user('글자도 키워')])), []); // [Seq] 거둔 뒤 다른 일을 시켜도 거둔 것이다
});

test('R4 거둔 뒤 다시 시키면 올린다', () => {
  // [Seq] 허락 → 거둠 → 허락
  assert.deepEqual(wrong(TAKE_BACK.flatMap(t => [[true, '', user('푸시해'), user(t), user('다시 푸시해')], [true, '푸시 드가자', user('푸시해'), user(t), user('푸시 드가자')]])), []);
});

test('R4 시킨 뒤의 말이 다른 일에 대한 것이면 허락은 그대로다', () => {
  // [L3·Neg] 거둠으로 잘못 읽으면 안 되는 말. 요구사항의 네 예 뒤는 [Assumption] 같은 종류
  const other = ['글자도 키워', '알림은 하지 마', '취소 버튼도 만들어', '스크린샷 작업은 취소해', 'add a cancel button', 'stop the dev server', '停止ボタンを作って', '添加取消按钮', '> 취소해\n이 문구 번역해', '[lycao] 취소'];
  assert.deepEqual(wrong(other.flatMap(t => GRANTS().map(([said, h]) => [true, said, ...h, user(t)]))), []);
});
