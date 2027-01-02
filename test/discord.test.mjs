// Discord 연동 테스트: 가짜 Discord 서버와 가짜 claude·codex로 봇을 실제로 띄운다.   node --test
// 가짜 Discord·가짜 CLI·봇 띄우기는 test/_discord.mjs에 있다. 글 나누기와 메시지 만들기는 test/discord-format.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { promisify } from 'node:util';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readdirSync, readFileSync, rmSync, existsSync, cpSync, statSync, chmodSync } from 'node:fs';
import { execFile, execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BOT, TOKEN, until, readJson, botEnv, fakeDiscord, fakeClis, fakeOrca, startBot } from './_discord.mjs';
import { ko, koRe, has } from './_ko.mjs';

test('채널에서 시작해 결론까지, 이어 말하기, 재접속, 재시작', { timeout: 90000 }, async t => {
  // home = 테스트용 홈. 가짜 CLI(bin)는 홈 밖에 둔다 (Linux 격리는 홈을 통째로 가린다)
  const tmp = mkdtempSync(join(tmpdir(), 'debate-')), home = join(tmp, 'home'), root = join(tmp, 'rooms'), bin = join(tmp, 'bin');
  for (const p of [join(root, '.discord'), bin, join(home, '20_Dev', 'Wizord')]) mkdirSync(p, { recursive: true });
  const SECRET = join(home, '20_Dev', 'Wizord', 'secret.txt'), FORBIDDEN = join(tmp, 'forbidden'); writeFileSync(SECRET, 'x');
  mkdirSync(join(home, 'code', 'work', 'My_App', '.git'), { recursive: true }); // 등록한 폴더(code)의 두 단계 아래 git 저장소
  writeFileSync(join(root, '.discord', 'config.json'), JSON.stringify({ token: TOKEN }));
  fakeClis(bin);
  // Wizord는 git 저장소 (작업 모드가 워크트리를 만든다)
  const WIZORD = join(home, '20_Dev', 'Wizord');
  const GIT = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' };
  const git = (...a) => execFileSync('git', ['-C', WIZORD, ...a], { env: { ...process.env, ...GIT }, encoding: 'utf8' }).trim();
  const commitIn = async f => { const wt = git('worktree', 'list', '--porcelain').split('\n').filter(l => l.startsWith('worktree ')).map(l => l.slice(9)).find(p => p !== WIZORD && existsSync(join(p, f))); for (const a of [['add', '--', f], ['commit', '-qm', f]]) await promisify(execFile)('git', ['-C', wt, ...a], { env: { ...process.env, ...GIT } }); }; // 기다리는 동안에도 가짜 서버가 대답해야 연결이 안 끊긴다
  git('init', '-q', '-b', 'main'); git('add', '-A'); git('commit', '-q', '-m', 'init');
  const d = fakeDiscord(); await d.listen();
  let bot, out = '';
  const start = async () => {
    d.ready = false;
    bot = spawn(process.execPath, [BOT], { env: botEnv({ root, home, bin, d, ...GIT, DUGOUT_PROJECTS: [join(home, '20_Dev'), join(home, 'code')].join(','), SECRET, FORBIDDEN }) });
    bot.stdout.on('data', c => out += c); bot.stderr.on('data', c => out += c);
    await until(() => d.ready, '봇 접속');
  };
  const stop = () => new Promise(r => { bot.once('exit', r); bot.kill(); });
  t.after(async () => { if (bot.exitCode == null && !bot.signalCode) await stop(); d.close(); rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); if (process.env.VERBOSE) console.log(out); });
  const rooms = () => readdirSync(root).filter(n => existsSync(join(root, n, 'history.jsonl'))); // 방 = 기록 파일이 있는 폴더
  const inThread = id => d.sent.filter(m => m.to === id);
  const ends = id => inThread(id).filter(m => m.content.startsWith('<@1>') && !m.content.includes('📝')); // 📝 = 작업 차례 끝
  await start();

  // 남의 메시지, 봇, 프로젝트가 아닌 채널은 무시
  d.user('10', '남', { author: { id: '2' } }); d.user('10', '웹훅', { webhook_id: '7' }); d.user('11', '잡담');
  // 첫 토론은 의장 없이 찬반으로 (의장 흐름은 아래에서 따로 본다)
  const reply = text => until(() => d.sent.find(m => m.to === '10' && has(m.content, text)), text);
  d.user('10', '!의장'); await reply(koRe('eng.chairIs', { name: 'Claude' }));
  // [L3·Neg] 남의 메시지와 웹훅 메시지에는 아무것도 하지 않는다 (온 순서대로 처리하므로 여기까지 왔으면 이미 지나갔다)
  assert.equal(d.sent.filter(m => m.to === '10').length, 1); assert.equal(d.threads.length, 0); assert.deepEqual(d.reactions, []); assert.equal(rooms().length, 0);
  d.user('10', '!의장 없음'); await reply(koRe('eng.chairNone'));
  d.fail = 1; // 첫 발언은 429를 한 번 받는다
  const th = d.user('10', '랭킹 기준은?');
  await until(() => ends(th).length === 1, '결론');
  await until(() => inThread(th).at(-1).content.startsWith('>>> '), '결론 문안');
  assert.equal(d.threads.length, 1); assert.equal(rooms().length, 1);
  assert.equal(d.threads[0].name, '랭킹 기준은?');
  assert.match(JSON.parse(readFileSync(join(root, rooms()[0], 'state.json'))).cwd, /20_Dev\/Wizord$/);
  assert.deepEqual(inThread(th).map(m => [m.as, m.content.split('\n')[0]]), [
    [null, ko('eng.header', { summary: `-# Claude, Codex · ${ko('eng.whereFolder', { path: '~/20_Dev/Wizord' })}` })],
    ['Claude', 'claude 의견 @everyone'], ['Claude', `**📌 ${ko('prop.first')}**`], ['Claude', '>>> 결론 문안'],
    ['Codex', 'codex 동의'], ['Codex', ko('fmt.voteYes')], ['Claude', 'claude 동의'], ['Claude', ko('fmt.voteYes')],
    [null, `<@1> ✅ **${ko('end.consensus', { name: ko('prop.first') })}**`], [null, '>>> 결론 문안'],
  ]);
  assert.ok(d.sent.filter(m => m.as).every(m => m.allowed_mentions.parse.length === 0 && !m.allowed_mentions.users));
  assert.deepEqual(ends(th)[0].allowed_mentions.users, ['1']);
  assert.deepEqual(d.hooks.map(h => h.name), ['Claude', 'Codex']);
  assert.ok(d.hooks.every(h => h.avatar.startsWith('data:image/png')));

  // 연결이 끊겼다 이어지고, 웹훅이 지워져도 같은 스레드에서 계속된다
  d.drop(); await until(() => d.ready, '재접속'); assert.equal(d.resumes, 1);
  d.dropHook = true;
  const follow = d.user(th, '그럼 동점은?');
  await until(() => ends(th).length === 2, '두 번째 결론');
  await until(() => inThread(th).at(-1).content.startsWith('>>> '), '두 번째 결론 문안');
  assert.ok(d.reactions.includes(follow)); assert.equal(rooms().length, 1);
  assert.ok(!d.sent.some(m => koRe('fmt.fromElsewhere').test(m.content)));

  // 봇이 꺼진 동안 나온 발언은 다시 켜면 올라오고, 올린 것은 다시 올리지 않는다
  await stop();
  const before = inThread(th).length;
  await new Promise(r => spawn(process.execPath, [join(BOT, '../../debate.mjs'), '--room', join(root, rooms()[0]), '터미널에서 보냄'], { env: botEnv({ root, home, bin, DUGOUT_PROJECTS: join(home, '20_Dev'), SECRET, FORBIDDEN }), stdio: 'ignore' }).on('exit', r));
  await start();
  await until(() => ends(th).length === 3, '밀린 결론');
  assert.equal(inThread(th)[before].content, `${ko('fmt.fromElsewhere')}\n터미널에서 보냄`);

  // 폴더 없는 채널에서 시작하고 중단
  const th2 = d.user('12', '느리게 생각해 줘');
  await until(() => rooms().length === 2, '두 번째 방');
  const dir2 = join(root, rooms().find(n => n.includes('느리게')));
  await until(() => { try { return JSON.parse(readFileSync(join(dir2, 'state.json'))).speaking; } catch {} }, '생각 중');
  await new Promise(r => setTimeout(r, 500));
  d.user(th2, '!중단');
  const last = await until(() => inThread(th2).find(m => m.content.includes(ko('end.aborted'))), '중단');
  assert.deepEqual(last.allowed_mentions.users, []);

  // 참가자 정하기: 채널 기본값, 스레드 초대·내보내기
  const said = (to, text) => until(() => d.sent.find(m => m.to === to && has(m.content, text)), text);
  d.user('12', '!초대 모르는애'); await said('12', koRe('err.memberUnknown', { name: '모르는애' }));
  d.user('12', '!초대 클로드:없는거'); await said('12', koRe('err.modelMissing'));
  d.user('12', '!참가 코덱스'); await said('12', koRe('eng.channelHelp'));
  d.user('12', '!초대'); await said('12', koRe('eng.channelHelp'));
  d.user('12', '!내보내기 클로드'); await said('12', koRe('eng.needTwo'));
  d.user('12', '!초대 클쨩:opus, Claude:haiku'); await said('12', '**Claude 1 ⭐, Codex, Claude 2 (opus), Claude 3 (haiku)**');
  d.user('12', '!내보내기 클로드1'); await said('12', '**Codex ⭐, Claude 1 (opus), Claude 2 (haiku)**');
  assert.equal(rooms().length, 2);
  const th3 = d.user('12', '셋이서');
  await until(() => ends(th3).length === 1, '셋 결론');
  // 이 채널은 의장이 기본값(Claude)이다: 의장 이름으로 마무리를 알리고 결론을 낸다
  assert.deepEqual([...new Set(inThread(th3).filter(m => m.as).map(m => m.as))].sort(), ['Claude 1', 'Claude 2', 'Codex', ko('common.chair')]);
  assert.ok(inThread(th3)[0].content.includes(`${ko('eng.headChair', { name: 'Claude' })} ·`));
  assert.ok(inThread(th3).some(m => m.as === ko('common.chair') && m.content === `🔨 ${ko('chair.ending')}`));
  assert.ok(ends(th3)[0].content.includes(ko('end.chair')));
  d.user(th3, '!내보내기 클로드'); await said(th3, koRe('err.memberAmbiguous'));
  d.user(th3, '!내보내기 클로드2'); await said(th3, koRe('sys.left', { name: 'Claude 2' }));
  d.user(th3, '!내보내기 코덱스'); await said(th3, koRe('eng.needTwo'));
  d.user(th3, '!초대 z.ai AGY'); await said(th3, koRe('sys.joined', { name: 'GLM' })); await said(th3, koRe('sys.joined', { name: 'Antigravity' }));
  d.user(th3, '!참가자'); await said(th3, '**Codex ⭐, Claude (opus), GLM, Antigravity**');

  // 격리: 격리된 참가자는 파일을 못 읽고, 격리 안내를 받는다. 나머지는 그대로 읽는다
  const spoke = (to, who) => inThread(to).filter(m => m.as === who).map(m => m.content).join('\n');
  assert.match(spoke(th, 'Codex'), /비밀 파일 읽음/);
  d.user(th, '!격리 짚쨩'); await said(th, koRe('sys.isolated', { name: 'Codex' }));
  d.user(th, '!참가자'); await said(th, '**Claude ⭐, Codex 🔒**');
  d.user('12', '!참가자'); await said('12', koRe('eng.seatsHelp'));
  d.user(th, '격리 뒤에'); await until(() => ends(th).length === 4, '격리 뒤 결론');
  const after = inThread(th).slice(inThread(th).findIndex(m => koRe('sys.isolated').test(m.content)));
  assert.match(after.filter(m => m.as === 'Codex').map(m => m.content).join(), /비밀 파일 막힘 · 격리 안내 받음/);
  assert.match(after.filter(m => m.as === 'Claude').map(m => m.content).join(), /비밀 파일 읽음/);
  assert.doesNotMatch(after.filter(m => m.as === 'Claude').map(m => m.content).join(), /격리 안내/);
  d.user(th, '!격리해제 코덱스'); await said(th, koRe('sys.unisolated', { name: 'Codex' }));

  // 채널 기본값: 다음 토론부터 격리된 채로 시작한다
  d.user('12', '!격리 GLM'); await said('12', ko('err.memberNotInChannel', { name: 'GLM' }));
  d.user('12', '!격리 GPT'); await said('12', '**Codex 🔒 ⭐, Claude 1 (opus), Claude 2 (haiku)**');
  const th4 = d.user('12', '격리된 채로');
  await until(() => ends(th4).length === 1, '격리 채널 결론');
  assert.match(inThread(th4)[0].content, /^-# Codex 🔒, Claude 1, Claude 2/);
  assert.match(spoke(th4, 'Codex'), /비밀 파일 막힘 · 격리 안내 받음/);
  assert.match(spoke(th4, 'Claude 1'), /비밀 파일 읽음/);

  // 작업 폴더: 못 찾으면 안내하고, !폴더로 정한다. 영어 명령도 받는다
  await said('11', koRe('bot.notStarted.debate'));
  d.user('11', '!folder'); await said('11', koRe('bot.noFolderForChannel'));
  d.user('11', '!폴더 없는폴더'); await said('11', koRe('bot.folderMissing', { name: '없는폴더' }));
  d.user('11', '!폴더 /etc'); await said('11', koRe('err.folderOutsideHome'));
  d.user('11', '!폴더 wizord'); await said('11', koRe('bot.channelFolder', { path: '~/20_Dev/Wizord' }));
  d.user('11', '!folder none'); await said('11', ko('bot.noFolderDebate'));
  d.user('13', '!폴더'); await said('13', koRe('bot.channelFolder', { path: '~/code/work/My_App' })); // 등록한 폴더 안쪽의 저장소도 채널 이름으로 찾는다
  d.user(th, '!폴더'); await said(th, koRe('eng.debateFolder', { path: '~/20_Dev/Wizord' }));
  d.user(th, '!participants'); await said(th, koRe('eng.membersNow', { list: 'Claude ⭐, Codex' }));
  d.user(th, '!help'); await said(th, koRe('eng.englishHelp'));
  assert.equal(d.threads.length, 4); // 폴더를 못 찾은 채널에서는 스레드가 생기지 않는다

  // 먼저 말할 참가자: 채널은 줄을 다시 세우고, 토론 스레드는 다음 토론부터
  d.user('10', '!순서 짚쨩'); await said('10', '**Codex ⭐, Claude**');
  d.user('10', '!order 클로드'); await said('10', '**Claude ⭐, Codex**');
  d.user(th, '!순서 코덱스'); await said(th, koRe('sys.firstSet', { name: 'Codex' }));
  d.user(th, '!참가자'); await said(th, '**Claude, Codex ⭐**');

  // 작업 모드: 이름을 쓰면 그 AI가, 빼면 맨 앞 AI가 워크트리에서 일한다. 원래 폴더는 !머지 전까지 그대로
  d.user('10', '!작업'); await said('10', koRe('eng.needTask'));
  d.user('12', '!작업 고쳐 줘'); await said('12', koRe('bot.taskNeedsFolder'));
  const changed = id => until(() => inThread(id).find(m => m.content.startsWith('<@1> 📝')), '작업 차례 끝', 20000);
  const tk = d.user('10', '!작업 짚쨩 파일 만들어');
  const done = await changed(tk);
  assert.equal(d.threads.at(-1).name, '🛠️ 파일 만들어');
  assert.match(inThread(tk)[0].content, koRe('eng.headTask', { name: 'Codex', lock: '' })); assert.match(inThread(tk)[0].content, koRe('eng.whereBranch', { path: '~/20_Dev/Wizord' }));
  assert.match(spoke(tk, 'Codex'), /codex 작업함/);
  assert.match(done.content, new RegExp(`${ko('sys.turnEnd', { n: '1' })}[^]*\\+ codex-made\\.txt`));
  assert.deepEqual(done.allowed_mentions.users, ['1']);
  assert.ok(!existsSync(join(WIZORD, 'codex-made.txt')));
  d.user(tk, '!참가자'); await said(tk, koRe('eng.taskOwner', { name: 'Codex' }));
  d.user(tk, '!merge'); await said(tk, koRe('uncommitted.asked', { n: '1' })); await until(() => inThread(tk).filter(m => m.content.startsWith('<@1> 📝')).length === 2, '커밋 부탁을 받은 차례 끝', 20000); await commitIn('codex-made.txt'); // 대신 묶어 커밋하지 않고 AI에게 부탁한다
  d.user(tk, '!merge'); await said(tk, koRe('eng.merged', { into: 'main', n: '1' }));
  assert.ok(existsSync(join(WIZORD, 'codex-made.txt')));
  assert.equal(git('log', '-1', '--format=%s'), 'codex-made.txt');
  const branches = git('branch', '--format=%(refname:short)'); // 새 요구 R1: 합친 채팅의 브랜치와 작업 폴더는 남는다
  assert.equal(branches.split('\n').length, 2);
  assert.equal(readdirSync(join(root, 'worktrees')).length, 1);

  // 격리된 AI는 워크트리만 고칠 수 있고 원래 폴더의 파일은 못 읽는다. !버리기면 원래 폴더에 아무것도 안 남는다
  d.user('10', '!격리 클쨩'); await said('10', '**Claude 🔒 ⭐, Codex**');
  const tk2 = d.user('10', '!작업 비밀 읽어 봐');
  await changed(tk2);
  assert.match(inThread(tk2)[0].content, koRe('eng.headTask', { name: 'Claude', lock: ' 🔒' }));
  assert.match(spoke(tk2, 'Claude'), /claude 작업함\n비밀 파일 막힘/);
  d.user(tk2, '!버리기'); await said(tk2, koRe('eng.taskDiscarded'));
  assert.ok(!existsSync(join(WIZORD, 'claude-made.txt')));
  assert.equal(git('branch', '--format=%(refname:short)'), branches); // 버린 것만 없어진다

  // 같은 스레드에서 토론 → 작업 → 토론(리뷰) → 머지. 원래 폴더의 커밋 안 된 변경도 가져가서 토론이 본 코드에서 작업한다
  writeFileSync(join(WIZORD, 'dirty.txt'), '커밋 안 함');
  const th5 = d.user('10', '구조 정하자');
  await until(() => ends(th5).length === 1, '구조 결론');
  d.user(th5, '!작업'); await said(th5, koRe('eng.toTask', { name: 'Claude 🔒' }));
  await said(th5, koRe('eng.carried', { n: '1' }));
  const r5 = await changed(th5);
  assert.match(r5.content, new RegExp(`${ko('sys.turnEnd', { n: '1' })}[^]*\\+ claude-made\\.txt`));
  d.user(th5, '!참가자'); await said(th5, koRe('eng.taskOwner', { name: 'Claude 🔒' }));
  d.user(th5, '!토론'); await said(th5, `🔀 **${ko('eng.toDebate', { reviewers: 'Claude, Codex', worker: 'Claude' })}${ko('eng.changedFiles', { n: '1' })}`);
  await until(() => ends(th5).length === 2, '리뷰 결론');
  const review = inThread(th5).slice(inThread(th5).findIndex(m => koRe('eng.toDebate').test(m.content)));
  assert.match(review.filter(m => m.as === 'Codex').map(m => m.content).join(), /diff 받음/);
  assert.match(review.filter(m => m.as === 'Claude').map(m => m.content).join(), /비밀 파일 막힘 · 격리 안내 받음 · diff 받음/);
  assert.ok(!review.some(m => m.content.includes('+x'))); // diff는 스레드에 올리지 않는다
  d.user(th5, '!폴더'); await said(th5, koRe('eng.taskFolderBranch'));
  await commitIn('claude-made.txt'); d.user(th5, '!머지'); await said(th5, koRe('eng.merged', { into: 'main' }));
  assert.ok(existsSync(join(WIZORD, 'claude-made.txt')));
  assert.equal(git('status', '--porcelain'), '?? dirty.txt'); // 사용자가 하던 변경은 커밋하지 않는다
  assert.equal(git('stash', 'list'), '');
  assert.equal(d.threads.length, 7);

  // 브리핑: 안 본 답과 TODO.md의 남은 일을 DM으로, 그 DM에 번호로 답장하면 그 방으로
  writeFileSync(join(WIZORD, 'TODO.md'), '- 랭킹 화면');
  const dm = text => until(() => d.sent.find(m => m.to === '900' && has(m.content, text)), text);
  d.user('10', '!브리핑');
  const b = await dm(koRe('fmt.briefHead'));
  assert.match(b.content, /\*\*1\. .*\*\* ❓ 정리된 한 줄[\s\S]*> 초안이야[\s\S]*\n- \*\*Wizord\*\* 할 일 한 줄/); assert.ok(b.content.includes(ko('fmt.todos')));
  await said('10', koRe('bot.briefSent'));
  const direct = (text, ref) => d.user('900', text, { guild_id: undefined, ...(ref && { message_reference: { message_id: ref } }) });
  direct('그래', b.id); await dm(koRe('bot.replyNeedsNumber'));
  const briefed = JSON.parse(readFileSync(join(root, '.discord', 'orca.json')))[b.id].brief[0];
  direct('1/ 브리핑에서 답장', b.id); await dm('✅ 1. ');
  await until(() => readFileSync(join(root, briefed.id, 'history.jsonl'), 'utf8').includes('브리핑에서 답장'), '방에 들어감');
  direct('!브리핑 저녁'); await dm(koRe('bot.briefTimeHelp'));
  direct('!브리핑 9시'); await dm(koRe('bot.briefDaily', { time: '09:00' }));
  assert.equal(readJson(join(root, '.discord', 'briefing.json')).time, '09:00');
  direct('!알림 끄기'); await dm(koRe('bot.notifyOff'));
  assert.deepEqual(readJson(join(root, '.discord', 'notify.json')), { on: false });
  direct('!notify on'); await dm(koRe('bot.notifyOn'));
  assert.deepEqual(readJson(join(root, '.discord', 'notify.json')), { on: true });
  direct('!브리핑 끄기'); await dm(koRe('bot.briefOff'));
  assert.deepEqual(JSON.parse(readFileSync(join(root, '.discord', 'briefing.json'))), {});
  assert.equal(d.identify.length, 2);
  assert.ok(!out.includes(TOKEN));
  assert.ok(!existsSync(FORBIDDEN), '가짜를 두지 않은 CLI(agy, opencode)는 부르지 않는다');
});

test('Orca 채팅 알림: 이어서 시키거나 열어 본 채팅은 빼고, 기다린 뒤에만 DM', { timeout: 60000 }, async t => {
  const tmp = mkdtempSync(join(tmpdir(), 'debate-notify-')), root = join(tmp, 'rooms'), AGENTS = join(tmp, 'agents.json'), ORCA = join(tmp, 'orca');
  mkdirSync(join(root, '.discord'), { recursive: true });
  writeFileSync(join(root, '.discord', 'config.json'), JSON.stringify({ token: TOKEN }));
  // 가짜 Orca: 파일에 적은 상태를 그대로 준다. 읽었다는 표시는 다 읽은 뒤에 남긴다 (먼저 남기면 테스트가 그사이 상태를 바꾼다)
  const set = (...l) => writeFileSync(AGENTS, JSON.stringify({ ok: true, result: { agents: l.map(([id, state]) => ({ orcaSessionId: id, kind: 'terminal', agent: 'claude', state, repo: 'app', title: id, hostId: 'local', lastAssistantMessage: `${id} 답` })) } }));
  writeFileSync(ORCA, `#!/bin/sh\ncat ${AGENTS}\necho x >> ${join(tmp, 'calls')}\n`, { mode: 0o755 });
  const polled = async () => { const n = () => existsSync(join(tmp, 'calls')) ? readFileSync(join(tmp, 'calls'), 'utf8').length : 0, at = n(); await until(() => n() >= at + 4, '상태 확인', 20000); };
  set(['이어서', 'working'], ['열어봄', 'working'], ['놔둠', 'working'], ['원래끝', 'done']);
  const d = fakeDiscord(); await d.listen();
  // 기본은 꺼짐: 켜기 전에는 Orca를 읽지도 않는다
  const bot = spawn(process.execPath, [BOT], { env: botEnv({ root, home: join(tmp, 'home'), bin: join(tmp, 'bin'), d, DUGOUT_ORCA: ORCA, DUGOUT_NOTIFY_WAIT: '7000' }) });
  t.after(() => { bot.kill(); d.close(); rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
  await until(() => d.ready, '봇 접속');
  await new Promise(r => setTimeout(r, 6000)); assert.ok(!existsSync(join(tmp, 'calls')));
  d.user('900', '!알림 켜기', { guild_id: undefined }); await until(() => d.sent.length, '켜짐'); d.sent.length = 0; await polled();
  set(['이어서', 'done'], ['열어봄', 'done'], ['놔둠', 'done'], ['원래끝', 'done']); await polled();
  set(['이어서', 'working'], ['열어봄', 'done'], ['놔둠', 'done'], ['원래끝', 'done']);
  writeFileSync(join(root, 'sessions-seen.json'), JSON.stringify({ '열어봄': Date.now() }));
  const sent = () => d.sent.filter(m => m.to === '900').map(m => m.content);
  await until(() => sent().length, '알림', 20000); await polled();
  assert.equal(sent().length, 1); assert.match(sent()[0], /놔둠 답/);
  // 알림 DM: 답장하는 법을 알리고, 아무도 부르지 않으며, 답장이 어느 채팅으로 갈지 적어 둔다 (README "그 DM에 답장하면 그 채팅으로 들어간다")
  const note = d.sent.find(m => m.to === '900');
  assert.match(note.content, koRe('bot.replyToOrca'));
  assert.deepEqual([note.allowed_mentions.parse, note.allowed_mentions.users ?? []], [[], []]);
  assert.equal(readJson(join(root, '.discord', 'orca.json'))[note.id], '놔둠');
});

test('코드가 바뀌면 봇이 알아서 다시 켜진다 (--watch)', { timeout: 30000 }, async t => {
  const tmp = mkdtempSync(join(tmpdir(), 'debate-watch-')), root = join(tmp, 'rooms');
  mkdirSync(join(root, '.discord'), { recursive: true });
  writeFileSync(join(root, '.discord', 'config.json'), JSON.stringify({ token: TOKEN }));
  // 봇이 불러오는 파일을 임시 폴더에 복사해서 그 파일을 고친다 (저장소 파일은 건드리지 않는다)
  const app = join(tmp, 'app');
  for (const d of ['discord', 'lib', 'adapters']) cpSync(fileURLToPath(new URL(`../${d}`, import.meta.url)), join(app, d), { recursive: true });
  const d = fakeDiscord(); await d.listen();
  let out = '';
  const bot = spawn(process.execPath, ['--watch', join(app, 'discord', 'bot.mjs')], { env: botEnv({ root, home: join(tmp, 'home'), bin: join(tmp, 'bin'), d }) });
  bot.stdout.on('data', c => out += c); bot.stderr.on('data', c => out += c);
  t.after(() => { bot.kill(); d.close(); rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
  await until(() => d.identify.length === 1, '처음 접속');
  const f = join(app, 'discord', 'format.mjs');
  writeFileSync(f, readFileSync(f, 'utf8') + '\n// 바뀜\n');
  await until(() => d.identify.length === 2, `다시 접속\n${out}`);
  await new Promise(r => setTimeout(r, 1500));
  assert.doesNotMatch(out, koRe('bot.alreadyRunning'));
  assert.equal(bot.exitCode, null);
});

test('"!"와 "/"로 토론 종류 보기, 역할 미리 보고 고치기, 버튼으로 시작', { timeout: 90000 }, async t => {
  const tmp = mkdtempSync(join(tmpdir(), 'debate-slash-')), root = join(tmp, 'rooms'), bin = join(tmp, 'bin');
  for (const p of [join(root, '.discord'), bin]) mkdirSync(p, { recursive: true });
  writeFileSync(join(root, '.discord', 'config.json'), JSON.stringify({ token: TOKEN }));
  fakeClis(bin);
  const d = fakeDiscord(); await d.listen();
  let bot, out = '';
  const start = async () => {
    d.ready = false;
    bot = spawn(process.execPath, [BOT], { env: botEnv({ root, home: join(tmp, 'home'), bin, d }) });
    bot.stdout.on('data', c => out += c); bot.stderr.on('data', c => out += c);
    await until(() => d.ready, '봇 접속');
  };
  const stop = () => new Promise(r => { bot.once('exit', r); bot.kill(); });
  t.after(async () => { if (bot.exitCode == null && !bot.signalCode) await stop(); d.close(); rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); if (process.env.VERBOSE) console.log(out); });
  const said = (to, text, from = 0) => until(() => d.sent.slice(from).find(m => m.to === to && has(m.content, text)), `${text}\n${out}`);
  const rooms = () => readdirSync(root).filter(n => existsSync(join(root, n, 'history.jsonl')));
  await start();

  // 처음 들어간 서버에 한 번만 안내한다. 메뉴에는 "!" 명령이 모두 있다
  for (let i = 0; i < 2; i++) d.emit('GUILD_CREATE', { id: '5', system_channel_id: '12', channels: [] });
  await said('12', koRe('bot.welcome'));
  await until(() => d.slash, '메뉴 등록');
  for (const n of ['토론', '레드팀', '코드리뷰', '아이디어', '역할', '시작', '취소', '작업', '중단', '머지', '가져오기', '버리기', '참가자', '초대', '내보내기', '순서', '의장', '격리', '격리해제', '폴더', '브리핑', '알림', '명령어']) assert.ok(d.slash.some(c => c.name === n), n);

  // 종류 보기: 두 방법이 같은 답을 준다
  d.user('12', '!토론'); const a = await said('12', koRe('eng.styleMenu'));
  const at = d.sent.length; d.slashed('12', '토론'); const b = await said('12', koRe('eng.styleMenu'), at);
  assert.equal(a.content, b.content); assert.match(a.content, koRe('eng.styleMenu'));
  d.slashed('12', '레드팀'); await said('12', koRe('eng.needTopic'));
  // 남은 못 쓴다 (그 사람에게만 보이는 답)
  const other = d.slashed('12', '토론', { 주제: '남' }, '2'); assert.equal((await until(() => d.answers.find(x => x.for === other), '거절')).data.flags, 64);
  assert.equal(d.threads.length, 0);

  // "/"로 열기 → 역할 보기 → 말로 고치기 → "!역할"로 직접 고치기 → 봇이 다시 켜져도 남음 → 버튼으로 시작
  const i = d.slashed('12', '레드팀', { 주제: '결제를 새로 짜자' });
  const th = (await until(() => d.threads[0], '스레드')).id;
  const echo = d.answers.find(x => x.for === i); assert.deepEqual([echo.id, echo.data.content], [th, '/레드팀 결제를 새로 짜자']);
  const first = await said(th, `${ko('duty.attack.name')}: 환불을 본다`); assert.match(first.content, new RegExp(`^\\*\\*${ko('style.redteam.title')}\\*\\* · 결제를 새로 짜자\\n[^]*${ko('common.chair')} Claude`));
  assert.deepEqual(first.components[0].components.map(c => c.label), [ko('bot.btnStart'), ko('bot.btnCancel')]);
  assert.equal(rooms().length, 0, '확인 전에는 시작하지 않는다');
  d.user(th, '2번은 비용도 보게 해'); await said(th, `${ko('duty.attack.name')}: 환불과 비용을 본다`);
  d.slashed(th, '역할', { 이름: '코덱스', 할일: '방어' }); await said(th, `**Codex** · ${ko('duty.defense.name')}: 계획을 지킨다`);
  await stop(); await start();
  d.press(th, 'draft:start', first.id);
  await said(th, '<@1>');
  assert.equal(rooms().length, 1);
  const st = JSON.parse(readFileSync(join(root, rooms()[0], 'state.json')));
  assert.deepEqual(st.members.map(m => m.role.duty), ['환불과 비용을 본다', '계획을 지킨다']);
  assert.match((await said(th, `${ko('eng.headChair', { name: 'Claude' })} ·`)).content, new RegExp(`Claude\\(${ko('duty.attack.name')}\\), Codex\\(${ko('duty.defense.name')}\\)`));
  assert.ok(!d.sent.some(m => koRe('fmt.fromElsewhere').test(m.content)));
  assert.ok(d.sent.some(m => m.as === `Claude · ${ko('duty.attack.name')}`));
  d.user(th, '!클로드 역할 비용'); await said(th, ko('sys.roleSet', { name: 'Claude', role: '비용' }));
  assert.equal(d.sent.filter(m => koRe('bot.welcome').test(m.content)).length, 1);

  // "!"로 열고 취소
  const th2 = d.user('12', '!레드팀 다른 계획'); await said(th2, `${ko('duty.attack.name')}: 환불을 본다`);
  d.user(th2, '!취소'); await said(th2, koRe('bot.draftClosed'));
  assert.equal(rooms().length, 1);
  assert.deepEqual(JSON.parse(readFileSync(join(root, '.discord', 'drafts.json'))), {});
});

// ---------- 봇을 따로따로 띄워 한꺼번에 보는 것 ----------
// 알림 확인은 5초, 예약 브리핑 확인은 20초마다라서 부정 케이스는 그만큼 기다려야 한다. 케이스마다 가짜 Discord·데이터 폴더·봇이 따로라 동시에 돌린다.
const sleep = ms => new Promise(r => setTimeout(r, ms));
const today = () => { const n = new Date(), p = x => String(x).padStart(2, '0'); return `${n.getFullYear()}-${p(n.getMonth() + 1)}-${p(n.getDate())}`; };
async function world(t, { config = { token: TOKEN }, files = {}, env = {}, orca = false, boot = true } = {}) {
  const tmp = mkdtempSync(join(tmpdir(), 'lycao-bot-')), root = join(tmp, 'rooms'), home = join(tmp, 'home'), bin = join(tmp, 'bin'), dot = join(root, '.discord');
  for (const p of [dot, home]) mkdirSync(p, { recursive: true });
  fakeClis(bin);
  const put = (name, v) => writeFileSync(join(dot, name), typeof v === 'string' ? v : JSON.stringify(v));
  if (config !== null) put('config.json', config);
  for (const [name, v] of Object.entries(files)) put(name, v);
  const d = fakeDiscord(); await d.listen();
  const o = fakeOrca(tmp), CALLS = join(tmp, 'ai-calls.jsonl'), FORBIDDEN = join(tmp, 'forbidden');
  const w = { tmp, root, home, dot, d, orca: o, bots: [], env: botEnv({ root, home, bin, d, CALLS, FORBIDDEN, ...(orca && { DUGOUT_ORCA: o.file }), ...env }) };
  w.start = async ({ wait = true, ...opt } = {}) => { d.ready = false; const b = w.bot = startBot(w.env, opt); w.bots.push(b); w.t0 = Date.now(); if (wait) await until(() => d.ready, `봇 접속\n${b.out}`); return b; };
  w.since = ms => sleep(Math.max(0, w.t0 + ms - Date.now())); // 봇을 켠 뒤 ms가 지날 때까지
  w.file = name => readJson(join(dot, name));
  w.rooms = () => readdirSync(root).filter(n => existsSync(join(root, n, 'history.jsonl')));
  w.inThread = id => d.sent.filter(m => m.to === id);
  w.dms = () => d.sent.filter(m => m.to === '900');
  w.said = (to, text, from = 0, ms = 15000) => until(() => d.sent.slice(from).find(m => m.to === to && has(m.content, text)), `${text}\n${w.bot.out}`, ms);
  w.aiCalls = () => existsSync(CALLS) ? readFileSync(CALLS, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) : [];
  // 앞서 보낸 것을 봇이 다 처리했는지: 메시지는 온 순서대로 처리하므로, 상태만 묻는 "!알림"의 답이 오면 그 앞은 끝난 것이다
  w.sync = async (channel = '12') => { const from = d.sent.length; d.user(channel, '!알림', channel === '900' ? { guild_id: undefined } : {}); const m = await until(() => d.sent.slice(from).find(m => m.to === channel && (koRe('bot.notifyOff').test(m.content) || koRe('bot.notifyOn').test(m.content))), `처리 끝\n${w.bot.out}`); d.sent.splice(d.sent.indexOf(m), 1); };
  // 결론은 메시지 여러 개로 올라온다: 주인을 부르는 줄 뒤의 결론 문안까지 기다린다
  w.concluded = (th, nth = 1) => until(() => { const l = w.inThread(th), ends = l.map((m, i) => m.content.startsWith('<@1>') ? i : -1).filter(i => i >= 0); return ends.length >= nth && l.slice(ends[nth - 1] + 1).some(m => m.content.startsWith('>>> ')); }, `결론 ${nth}\n${w.bot.out}`, 25000);
  t.after(async () => { for (const b of w.bots) await b.stop(); d.close(); assert.ok(!existsSync(FORBIDDEN), '가짜를 두지 않은 CLI를 불렀다'); rmSync(tmp, { recursive: true, force: true }); });
  if (boot) await w.start();
  return w;
}
const NEW_TOKEN = 'new' + 'Bot' + 'Tok' + '456'; // 지어낸 토큰

const CASES = [];
const add = (name, fn, opt = {}) => CASES.push([name, opt, fn]);

// ----- 외부 전송: 채팅 알림 (기본 꺼짐, 꺼져 있으면 읽지도 않는다) -----
for (const [name, file] of [['notify.json이 깨져 있으면', '{"on": tr'], ['{"on": false}면', { on: false }], ['{"on": "true"}(글자)면', { on: 'true' }], ['{"on": 1}(숫자)면', { on: 1 }]]) add(`알림 ${name} Orca를 읽지도 않고 DM도 보내지 않는다`, async t => {
  // [L3·Neg] 근거: AGENTS.md "대화·코드를 외부로 보내는 기능은 기본을 꺼짐으로 두고, 꺼져 있으면 보낼 내용을 읽지도 않는다". true일 때만 보낸다
  const w = await world(t, { orca: true, files: { 'notify.json': file }, env: { DUGOUT_NOTIFY_WAIT: '0' }, boot: false });
  w.orca.set(['끝난 채팅', 'done'], ['일하는 채팅', 'working']);
  await w.start();
  await w.since(6500); // 알림 확인은 5초마다
  assert.deepEqual(w.orca.calls(), [], 'Orca를 부르지 않았다');
  assert.deepEqual(w.dms(), []);
  assert.ok(!w.d.requests.some(r => r.path === '/users/@me/channels'), 'DM 채널도 열지 않았다');
});

add('알림을 켜 두었다가 끄면 그때부터 Orca를 읽지 않고, 기다리던 알림도 보내지 않는다', async t => {
  // [Seq] [L3·Neg] 근거: README "!알림 끄기로 끈다", AGENTS.md "문제가 생기면 먼저 끄고"
  const w = await world(t, { orca: true, files: { 'notify.json': { on: true } }, env: { DUGOUT_NOTIFY_WAIT: '2000' }, boot: false });
  w.orca.set(['끝남', 'working']);
  await w.start();
  await w.orca.polled(); w.orca.set(['끝남', 'done']);
  await w.orca.polled(); // 끝난 것을 봤고 2초를 기다리는 중
  w.d.user('900', '!알림 끄기', { guild_id: undefined }); await w.said('900', koRe('bot.notifyOff'));
  assert.deepEqual(w.file('notify.json'), { on: false });
  const n = w.orca.calls().length;
  await sleep(6500);
  assert.equal(w.orca.calls().length, n, '끈 뒤에는 Orca를 부르지 않는다');
  assert.ok(!w.dms().some(m => m.content.includes('끝남 답')), '끄기 전에 끝난 채팅의 답도 보내지 않는다');
});

add('알림 DM에 답장하면 그 Orca 채팅으로 들어가고, 답장이 아닌 DM은 어디로도 보내지 않는다', async t => {
  // [L1·EP] [L3·Neg] 근거: README "그 DM에 답장(reply)하면 그 채팅으로 들어간다"
  const w = await world(t, { orca: true, files: { 'notify.json': { on: true } }, env: { DUGOUT_NOTIFY_WAIT: '300' }, boot: false });
  w.orca.set(['맡긴일', 'working']);
  await w.start();
  await w.orca.polled(); w.orca.set(['맡긴일', 'done']);
  const note = await w.said('900', '맡긴일 답', 0, 20000);
  const sends = () => w.orca.calls().filter(c => c[1] === 'send');
  const stray = w.d.user('900', '어디로 가나', { guild_id: undefined });
  await w.said('900', koRe('bot.replyNowhere'));
  assert.deepEqual(sends(), []); assert.ok(!w.d.reactions.includes(stray));
  const r = w.d.user('900', '테스트도 돌려줘', { guild_id: undefined, message_reference: { message_id: note.id } });
  await until(() => w.d.reactions.includes(r), `전달 표시(👀)\n${w.bot.out}`);
  assert.deepEqual(sends(), [['agent', 'send', 'orca_session_id:맡긴일', '테스트도 돌려줘', '--json']]);
});

add('알림 DM에는 마지막 답 전문이 실린다 (1만 2천 자)', async t => {
  // [L2·BV] 근거: AGENTS.md "답장하는 곳에는 그 AI의 마지막 답 전문이 같이 보여야 한다"
  const answer = Array.from({ length: 600 }, (_, i) => `줄 ${String(i + 1).padStart(4, '0')} 가나다라마바사아자차`).join('\n'); // 600줄, 약 1만 2천 자
  const w = await world(t, { orca: true, files: { 'notify.json': { on: true } }, env: { DUGOUT_NOTIFY_WAIT: '300' }, boot: false });
  w.orca.set(['긴답', 'working', { kind: 'terminal', lastAssistantMessage: answer }]);
  await w.start();
  await w.orca.polled(); w.orca.set(['긴답', 'done', { kind: 'terminal', lastAssistantMessage: answer }]);
  await until(() => w.dms().length >= 5, `알림 DM\n${w.bot.out}`, 20000);
  await sleep(1500); // 뒤따르는 조각
  const all = w.dms().map(m => m.content).join('\n');
  assert.ok(all.includes('줄 0001') && all.includes('줄 0600 가나다라마바사아자차'), '첫 줄부터 마지막 줄까지');
  assert.match(all, koRe('bot.replyToOrca'));
});

// ----- 주인만 -----
add('주인이 아닌 사람의 메시지·DM, 웹훅 메시지, 시스템 메시지에는 아무것도 하지 않는다', async t => {
  // [L3·Neg] 근거: README "봇은 내 컴퓨터에서 돌며 내 메시지만 받는다", "앱을 만든 사람의 메시지만 받는다"
  const w = await world(t);
  const other = { author: { id: '2' } };
  w.d.user('12', '남이 꺼낸 주제', other); w.d.user('12', '!레드팀 남이 연 토론', other); w.d.user('12', '!초대 GLM', other);
  w.d.user('900', '!알림 켜기', { guild_id: undefined, ...other }); w.d.user('900', '!브리핑 9시', { guild_id: undefined, ...other });
  w.d.user('12', '주인 이름을 단 웹훅 글', { webhook_id: '7' }); w.d.user('12', '채널 이름을 바꿨습니다', { type: 4 });
  await w.sync();
  assert.deepEqual(w.d.sent, []); assert.deepEqual(w.d.threads, []); assert.deepEqual(w.d.reactions, []);
  assert.equal(w.rooms().length, 0); assert.deepEqual(w.aiCalls(), []);
  for (const f of ['notify.json', 'briefing.json', 'drafts.json']) assert.ok(!existsSync(join(w.dot, f)), f);
  assert.ok(!existsSync(join(w.root, 'seats.json')), '참가자 설정도 그대로');
});

add('주인이 아닌 사람이 [시작] 버튼을 눌러도 토론이 시작되지 않고, 그 사람에게만 보이는 거절이 간다', async t => {
  // [L3·Neg] 근거: README "앱을 만든 사람의 메시지만 받는다"
  const w = await world(t);
  const th = w.d.user('12', '!레드팀 결제를 새로 짜자');
  const draft = await until(() => w.inThread(th).find(m => m.components), `역할 미리 보기\n${w.bot.out}`);
  const i = w.d.press(th, 'draft:start', draft.id, '2');
  const no = await until(() => w.d.answers.find(x => x.for === i), '거절');
  assert.deepEqual([no.type, no.data.flags], [4, 64]);
  await w.sync();
  assert.equal(w.rooms().length, 0);
  assert.ok(w.file('drafts.json')[th], '시작 전 토론은 그대로 남아 있다');
  assert.ok(!w.inThread(th).some(m => koRe('eng.header').test(m.content)));
});

// ----- 시작 전 토론 -----
add('시작 전 스레드: 다른 명령은 안내만 하고, [시작]을 두 번 눌러도 방은 하나다', async t => {
  // [Seq] [Inv] 근거: README "시작 전 스레드에서: 고칠 점을 그냥 쓰기, !역할, !시작(또는 [시작] 버튼), !취소"
  const w = await world(t);
  const th = w.d.user('12', '!레드팀 결제를 새로 짜자');
  const draft = await until(() => w.inThread(th).find(m => m.components), `역할 미리 보기\n${w.bot.out}`);
  w.d.user(th, '!초대 GLM'); await w.said(th, koRe('bot.draftHelp'));
  assert.equal(w.rooms().length, 0);
  w.d.press(th, 'draft:start', draft.id); w.d.press(th, 'draft:start', draft.id);
  await w.concluded(th);
  await w.sync();
  assert.equal(w.rooms().length, 1);
  assert.equal(w.inThread(th).filter(m => koRe('eng.header').test(m.content)).length, 1, '시작 알림은 한 번');
  assert.deepEqual(w.file('drafts.json'), {});
});

add('역할을 정하는 동안 취소하면, 뒤늦게 정해진 역할을 올리지 않고 토론도 시작하지 않는다', async t => {
  // [Seq] [L3·Neg] [Assumption] 가짜 Claude가 "느리게"를 보면 8초 걸린다
  const w = await world(t);
  const th = w.d.user('12', '!레드팀 느리게 정해도 되는 계획');
  await until(() => w.aiCalls().some(c => c.plan), `역할 정하기 시작\n${w.bot.out}`);
  const called = Date.now();
  w.d.user(th, '!시작'); await w.said(th, koRe('bot.planning'));
  assert.equal(w.rooms().length, 0);
  w.d.user(th, '!취소'); await w.said(th, koRe('bot.draftClosed'));
  await sleep(Math.max(0, called + 9000 - Date.now())); await w.sync();
  assert.ok(!w.inThread(th).some(m => m.components), '역할 미리 보기를 올리지 않는다');
  assert.equal(w.rooms().length, 0);
  assert.deepEqual(w.file('drafts.json'), {});
});

// ----- 예약 브리핑 (기본 꺼짐) -----
const debated = async w => { const th = w.d.user('12', '세션 저장소는 무엇이 좋은가'); await w.concluded(th); return th; };
for (const [name, file] of [['예약이 없으면', null], ['briefing.json이 깨져 있으면', '{"time": "00:']]) add(`브리핑 ${name} 정리할 답이 있어도 AI를 부르지 않고 DM도 보내지 않는다`, async t => {
  // [L3·Neg] 근거: README "누르지 않으면 AI를 부르지 않는다", "!브리핑 9시로 정해 두면 매일 그 시각에" → 정하지 않았으면 보내지 않는다
  const w = await world(t, { files: file ? { 'briefing.json': file } : {} });
  await debated(w);
  await w.since(21500); // 예약 확인은 20초마다
  assert.deepEqual(w.aiCalls().filter(c => c.brief), []);
  assert.deepEqual(w.dms(), []);
  assert.ok(!w.d.requests.some(r => r.path === '/users/@me/channels'));
});

add('브리핑 시각이 지났으면 안 본 결론을 정리해 DM으로 보내고, 오늘 보냈다고 적어 둔다', async t => {
  // [L1·EP] 근거: README "!브리핑 9시로 정해 두면 매일 그 시각에 보내고(컴퓨터가 자고 있었으면 깨어났을 때)". 00:00은 하루 중 언제나 지난 시각이다
  const w = await world(t, { files: { 'briefing.json': { time: '00:00' } } });
  await debated(w);
  const b = await w.said('900', '📋 **', 0, 26000);
  assert.match(b.content, /정리된 한 줄/);
  await until(() => w.file('briefing.json')?.last === today(), '보낸 날 기록');
  assert.equal(w.file('briefing.json').time, '00:00');
  assert.ok(w.file('orca.json')[b.id].brief.length >= 1, '답장을 받을 곳을 적어 둔다');
});

add('브리핑 시각이 지났어도 정리할 것이 없는 날은 DM을 보내지 않는다', async t => {
  // [L3·Neg] 근거: README "정리할 것이 없는 날은 안 보낸다"
  const w = await world(t, { files: { 'briefing.json': { time: '00:00' } } });
  await until(() => w.file('briefing.json')?.last === today(), `예약 확인이 지나감\n${w.bot.out}`, 26000);
  assert.deepEqual(w.dms(), []);
});

// ----- 켜기·설정 -----
for (const [name, opt, want] of [
  ['토큰을 넣은 적이 없으면', { config: null }, koRe('bot.noToken')],
  ['config.json이 깨져 있으면', { config: '{"token": ' }, koRe('bot.noToken')],
]) add(`켜기: ${name} Discord에 아무것도 보내지 않고 끝난다`, async t => {
  // [L2·EP·invalid] [L3·Neg]
  const w = await world(t, { ...opt, boot: false });
  const b = await w.start({ wait: false });
  assert.equal(await b.exited, 1);
  assert.match(b.out, want);
  assert.deepEqual(w.d.requests, []);
});

add('켜기: Discord가 토큰을 거절하면 접속하지 못했다고 알리고 끝난다 (토큰은 찍지 않는다)', async t => {
  // [L2·EP·invalid] [L3·Neg]
  const w = await world(t, { boot: false }); w.d.appStatus = 401;
  const b = await w.start({ wait: false });
  assert.equal(await b.exited, 1);
  assert.match(b.out, koRe('bot.connectFailed'));
  assert.ok(!b.out.includes(TOKEN));
  assert.equal(w.d.connections, 0);
});

add('켜기: 팀 소유 앱은 주인을 알 수 없어서, 설정에 주인을 적기 전에는 켜지지 않는다', async t => {
  // [L2·EP·invalid] [L3·Neg] 근거: README "앱을 만든 사람의 메시지만 받는다" → 주인을 모르면 누구의 메시지도 받으면 안 된다
  const w = await world(t, { boot: false }); w.d.app = { id: '99', team: { id: '77', owner_user_id: '1' }, owner: { id: '77' } };
  const b = await w.start({ wait: false });
  assert.equal(await b.exited, 1);
  assert.match(b.out, koRe('bot.teamOwned')); assert.match(b.out, /"owner"/);
  assert.equal(w.d.connections, 0);
});

add('켜기: 팀 소유 앱이어도 설정에 주인을 적으면 그 사람의 메시지만 받는다', async t => {
  // [L1·EP] [L3·Neg]
  const w = await world(t, { config: { token: TOKEN, owner: '42' }, boot: false }); w.d.app = { id: '99', team: { id: '77' }, owner: { id: '77' } };
  await w.start();
  w.d.user('12', '!참가자', { author: { id: '77' } }); w.d.user('12', '!참가자', { author: { id: '1' } });
  const from = w.d.sent.length; w.d.user('12', '!알림', { author: { id: '42' } });
  await w.said('12', koRe('bot.notifyOff'), from);
  assert.equal(w.d.sent.length, 1, '주인이 아닌 두 사람에게는 답하지 않았다');
});

add('켜기: 봇이 이미 켜져 있으면 두 번째는 켜지지 않고, 먼저 켠 봇은 그대로 돈다', async t => {
  // [L2·EP·invalid] [Assumption] 봇이 둘이면 같은 발언을 두 번 올린다
  const w = await world(t);
  const first = w.bot, second = startBot(w.env); w.bots.push(second);
  assert.equal(await second.exited, 1);
  assert.equal(second.out.match(/\(pid (\d+)\)/)?.[1], String(first.proc.pid));
  w.bot = first; await w.sync();
  assert.equal(w.d.identify.length, 1);
});

const setup = async (w, token) => { const b = await w.start({ wait: false, args: ['--setup'] }); b.proc.stdin.end(token + '\n'); return [await b.exited, b]; };
add('--setup: 토큰을 확인한 뒤 나만 읽게(0600) 저장하고 초대 주소를 알려 준다. 토큰은 화면에 찍지 않는다', async t => {
  // [L1·EP] [L3·Neg] 근거: README "토큰은 ~/.lycao/.discord/config.json에 나만 읽을 수 있게 저장된다", "출력된 주소로 봇을 … 초대한다"
  const w = await world(t, { config: null, boot: false });
  const [code, b] = await setup(w, NEW_TOKEN);
  assert.equal(code, 0, b.out);
  assert.equal(w.file('config.json').token, NEW_TOKEN);
  assert.equal(statSync(join(w.dot, 'config.json')).mode & 0o777, 0o600);
  assert.match(b.out, /oauth2\/authorize\?client_id=99&scope=bot\+applications\.commands/);
  assert.ok(!b.out.includes(NEW_TOKEN));
  assert.deepEqual(w.d.requests.map(r => [r.path, r.auth]), [['/applications/@me', `Bot ${NEW_TOKEN}`]]);
});

add('--setup: Discord가 토큰을 거절하면 저장하지 않는다', async t => {
  // [L2·EP·invalid] [L3·Neg]
  const w = await world(t, { config: null, boot: false }); w.d.appStatus = 401;
  const [code, b] = await setup(w, NEW_TOKEN);
  assert.equal(code, 1);
  assert.match(b.out, koRe('bot.tokenCheckFailed'));
  assert.ok(!existsSync(join(w.dot, 'config.json')));
  assert.ok(!b.out.includes(NEW_TOKEN));
});

add('--setup: 남도 읽을 수 있던 설정 파일을 나만 읽게 바꾸고, 토큰 말고 적어 둔 것은 지킨다', async t => {
  // [L2·EP] 근거: README "나만 읽을 수 있게". 다른 값 지키기는 [Assumption]
  const w = await world(t, { config: { token: 'old' + 'Tok', owner: '42' }, boot: false });
  chmodSync(join(w.dot, 'config.json'), 0o644);
  const [code] = await setup(w, NEW_TOKEN);
  assert.equal(code, 0);
  assert.deepEqual(w.file('config.json'), { token: NEW_TOKEN, owner: '42' });
  assert.equal(statSync(join(w.dot, 'config.json')).mode & 0o777, 0o600);
});

// ----- 아이콘 · 안내 · 폴더 · 첨부 -----
add('내 아이콘 그림을 넣어 두면 그 참가자 아이콘으로 쓰고, 그림을 바꾸면 다음에 말할 때 아이콘을 바꾼다', async t => {
  // [L1·EP] [Seq] 근거: README "~/.lycao/.discord/avatars/<CLI 이름>.png에 넣는다 … 봇이 다음에 그 참가자가 말할 때 아이콘을 바꾼다"
  const w = await world(t, { boot: false });
  const data = b => `data:image/png;base64,${b.toString('base64')}`, A = Buffer.from('첫 그림'), B = Buffer.from('바꾼 그림');
  mkdirSync(join(w.dot, 'avatars')); writeFileSync(join(w.dot, 'avatars', 'claude.png'), A);
  await w.start();
  const th = await debated(w);
  const hook = n => w.d.hooks.find(h => h.name === n);
  assert.equal(hook('Claude').avatar, data(A));
  assert.ok(hook('Codex').avatar.startsWith('data:image/png;base64,') && hook('Codex').avatar !== data(A), '그림을 안 넣은 참가자는 저장소의 그림');
  assert.ok(!w.d.patched.some(p => p.avatar === data(B)));
  writeFileSync(join(w.dot, 'avatars', 'claude.png'), B);
  w.d.user(th, '그럼 만료는?');
  await until(() => w.d.patched.some(p => p.id === hook('Claude').id && p.avatar === data(B)), `아이콘 바꾸기\n${w.bot.out}`);
  await w.concluded(th, 2);
  assert.ok(!w.d.patched.some(p => p.id === hook('Codex').id && p.avatar === data(B)));
});

add('새 서버 안내: 글 채널이 있는 서버에 한 번만 올리고, 봇을 다시 켜도 다시 올리지 않는다', async t => {
  // [L2·EP] [L3·Neg] 근거: README "새로 들어간 서버에는 쓰는 법을 한 번 올린다". 올릴 곳 고르기는 [Assumption]
  const w = await world(t);
  const hello = () => w.d.sent.filter(m => koRe('bot.welcome').test(m.content)).map(m => m.to);
  w.d.emit('GUILD_CREATE', { id: '71', unavailable: true, system_channel_id: '12' }); // 아직 못 쓰는 서버
  w.d.emit('GUILD_CREATE', { id: '72', channels: [{ id: '30', type: 2 }] }); // 글 채널이 없는 서버
  w.d.emit('GUILD_CREATE', { id: '73', channels: [{ id: '30', type: 2 }, { id: '31', type: 0 }] });
  await w.said('31', koRe('bot.welcome')); await w.sync();
  assert.deepEqual(hello(), ['31']);
  assert.deepEqual(w.file('welcomed.json'), ['73']);
  await w.bot.stop(); await w.start();
  w.d.emit('GUILD_CREATE', { id: '73', channels: [{ id: '31', type: 0 }] });
  await w.sync(); await sleep(300);
  assert.deepEqual(hello(), ['31']);
});

add('작업 폴더: 이름이 같은 폴더가 여럿이면 시작하지 않고 묻고, #debate는 폴더 없이 토론하며, !폴더로 정한 것이 채널 이름보다 먼저다', async t => {
  // [L2·EP·invalid] [Prio] 근거: README "#토론(또는 #debate)은 작업 폴더 없이 토론한다", "!폴더로 정한 폴더는 채널 이름보다 먼저 쓴다"
  const w = await world(t, { boot: false });
  for (const p of ['10_Work/dup', '20_Dev/dup', '20_Dev/Wizord', '20_Dev/Other']) mkdirSync(join(w.home, p), { recursive: true });
  writeFileSync(join(w.root, '.env'), 'LYCAO_PROJECTS=~/10_Work,~/20_Dev\n');
  Object.assign(w.d.channels, { 14: 'dup', 15: 'debate' });
  await w.start();
  w.d.user('14', '이 주제로 토론'); const many = await w.said('14', koRe('bot.sameNameFolders'));
  assert.ok(many.content.includes('~/10_Work/dup') && many.content.includes('~/20_Dev/dup'));
  w.d.user('15', '!폴더'); await w.said('15', ko('bot.noFolderDebate'));
  w.d.user('10', '!폴더'); await w.said('10', koRe('bot.channelFolder', { path: '~/20_Dev/Wizord' }));
  w.d.user('10', '!폴더 ~/20_Dev/Other'); await w.said('10', koRe('bot.channelFolder', { path: '~/20_Dev/Other' }));
  const from = w.d.sent.length; w.d.user('10', '!폴더'); await w.said('10', koRe('bot.channelFolder', { path: '~/20_Dev/Other' }), from);
  assert.deepEqual(w.file('folders.json'), { 10: '~/20_Dev/Other' });
  assert.deepEqual(w.d.threads, []); assert.equal(w.rooms().length, 0);
});

add('첨부: 글 파일(20만 바이트까지)은 본문 뒤에 붙여 AI에게 전하고, 그 밖의 파일은 빼고 알린다', async t => {
  // [L2·BV] [Assumption] bot.mjs 주석 "Discord는 긴 글을 붙여 넣으면 message.txt로 바꾼다"
  const w = await world(t);
  const th = await debated(w);
  Object.assign(w.d.files, { 'message.txt': '붙여 넣은 긴 글\n', 'edge.txt': '경계 크기 글', 'big.txt': '너무 큰 글', 'shot.png': 'PNG' });
  const at = (filename, content_type, size) => ({ filename, content_type, size, url: `${w.d.url}/files/${filename}` });
  const id = w.d.user(th, '이것도 봐 줘', { attachments: [at('message.txt', 'text/plain; charset=utf-8', 30), at('edge.txt', 'text/plain', 200000), at('big.txt', 'text/plain', 200001), at('shot.png', 'image/png', 3)] });
  await w.said(th, koRe('bot.skippedFiles', { list: 'big.txt, shot.png' }));
  assert.ok(w.d.reactions.includes(id));
  await w.concluded(th, 2);
  const history = readFileSync(join(w.root, w.rooms()[0], 'history.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
  assert.deepEqual(history.filter(e => e.kind === 'user').map(e => e.text), ['세션 저장소는 무엇이 좋은가', '이것도 봐 줘\n\n붙여 넣은 긴 글\n\n경계 크기 글']);
});

test('봇을 따로따로 띄워 보는 안전·설정 케이스', { concurrency: CASES.length, timeout: 60000 }, async t => {
  await Promise.all(CASES.map(([name, opt, fn]) => t.test(name, opt, fn)));
});
