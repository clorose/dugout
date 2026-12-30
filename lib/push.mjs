// 푸시. 사용자가 시켰을 때만 lycao가 직접 한다. AI를 거치지 않는다: `편집 허용` 권한의 AI는 작업 폴더 안에 갇혀 있어 GitHub에 로그인할 열쇠를 읽지 못한다
//   코치: 시킨 채팅의 커밋·머지가 다 끝나면 올린다 (lib/commit-ask.mjs). 채팅: 답 끝의 [[push: 사용자가 한 말]] (lib/relay.mjs)
//   올리는 것은 합칠 브랜치 하나를 git에 연결된 원격의 그 브랜치로뿐이다. 강제로 덮어쓰지 않는다
import { execFile, spawnSync } from 'node:child_process';
import { appendHistory, loadHistory } from './room.mjs';
import { unpushed, commitList, leftRange, remoteOf } from './worktree.mjs';
import { newHead, ours } from './marks.mjs';
import { tt } from './i18n.mjs';

// ---------- 사용자가 푸시를 시켰는지 ----------
// 뜻은 그 채팅의 AI가 판단한다. 푸시를 시킨 말을 그대로 옮겨 적게 하고([[push: 사용자가 한 말]]), lycao는 정말 한 말인지와 그 뒤에 말렸는지만 본다 (pushOrdered의 said)
//   말투는 끝이 없어서 아래 규칙으로는 다 알아듣지 못한다. 규칙은 AI가 옮겨 적지 않았을 때와 말리는 말을 가릴 때 쓴다
// 푸시를 말하기만 한 것(물음, 푸시 알림 기능, 내가 하겠다는 말)은 시킨 것이 아니다. 헷갈리면 시키지 않은 것으로 본다. 그러면 AI가 사용자에게 묻는다
// 어디에 올리는지 말했으면("깃헙에 올려") 푸시로 본다. 그냥 "올려"는 버전·사진·글일 수도 있어 시킨 것으로 보지 않는다
const PLACE = String.raw`(?:깃\s*(?:헙|허브)|git\s*hub|원격|리모트|remote|origin)\s*(?:저장소)?\s*(?:에다가?|에도|에|로|까지)\s*(?:좀|다|바로|같이|이제|꼭|이거|그거|main|메인|커밋)?\s*`;
export const PUSH = new RegExp(String.raw`푸시|푸쉬|push|プッシュ|推送|\bcmp\b|${PLACE}올[려리릴]`, 'i'); // CMP = 커밋·머지·푸시
const UP = new RegExp(String.raw`${PLACE}(?:올려(?!\s*라고|서|는|놨|놓|둔|뒀|봤|본|졌|진|줬|주셨)|올리(?:자|세요|고(?!\s*나)|라(?!는|고\s*(?:한\s*적|안|하지))|면\s*(?:돼|된다)))`, 'i');
const UP_NO = new RegExp(String.raw`${PLACE}올리(?:지\s*(?:마|말|않)|면\s*안)|(?:아직|나중에|이따)\s*${PLACE}올`, 'i');
const UP_ELSE = /이슈|댓글|코멘트|릴리[스즈]|사진|이미지|그림|스크린샷|영상|태그|위키|gist|dmg|\bpr\b|왜|어떻게|언제|누가/i; // 코드가 아닌 것을 올리라는 말이거나 묻는 말
const ORDER = [
  /^\s*cmp\s*[.!~]*\s*$/i,
  /(?:푸[시쉬]|\bcmp|\bpush)\s*(?:까지|도|만|는|를|을)?\s*(?:좀|다|바로|같이|이제|꼭)?\s*(?:해(?!서|놨|놓|뒀|둔|봤|본|\s*야\s*(?:돼|되|하|할|한)|\s*야\s*\?|\s*줬|\s*주셨)|하자|하라(?!고\s*(?:한\s*적|안|하지)|는\s*(?:말|거|게|뜻|얘기))|하세요|하고(?!\s*나)|하면\s*(?:돼|된다)|ㄱ|고고|부탁|시켜|시키(?:자|라|세요))/i,
  /(?:푸[시쉬]|\bpush)\s*하(?:란|라는)\s*(?:말|거|뜻|얘기)\s*(?:이?야|이?잖아|이라고|이지)(?!\s*(?:뭐|아니))/i,
  /\bpush(?=\s*(?:$|[,.!\n]|(?:it|this|that|them|everything|all|to|main|master|now|too|up|please|origin|and)\b))/i,
  /プッシュ\s*(?:まで|も|を)?\s*(?:して(?!も|い|る|から|しま|あ)|しよう|しといて|お願い|頼む|頼みます)/,
  /推送(?=\s*(?:$|[,.!，。！\n]|吧|一下|到|上去|main|master))/,
];
const NO = /(?:푸[시쉬]|\bcmp|\bpush)[^.!?\n]{0,6}?(?:하지|(?<!하(?:란|라는|라고)\s*)말|안\s*[돼되]|금지|ㄴㄴ|취소|빼)|(?:아직|나중에|이따|안)\s*(?:푸[시쉬]|cmp\b|push\b)|(?:don['’]?t|do not|never|not|without|no)\s+(?:\w+\s+){0,2}?push|プッシュ\s*(?:は|を)?\s*(?:しない|するな|せず|禁止|まだ)|(?:不要|别|先不|不准|不能|不用|还没)[^。！？\n]{0,6}?推送/i;
const no = t => { const s = t.replace(/(?:푸[시쉬]|\bpush|\bcmp)\s*(?:는|를|도)?\s*안\s*[했한]/gi, ''); return NO.test(s) || UP_NO.test(s); }; // "아직 푸시 안 했으면 해"는 말리는 말이 아니다
const NOT_ME = /\b(?:did|didn['’]?t|has|have|was|when|why|if|should|i|i['’]?ll|let me)\s+(?:\w+\s+){0,3}$/i; // "did you push", "I'll push"
const ASKING = /^[^.!?？\n]{0,10}[?？]/, PLEASE = /^\s*(?:해)?\s*(?:줘|줄|주[세실])|くれ|もらえ|\b(?:can|could|would|will) you\b/i;
export const own = text => String(text ?? '').replace(/```[\s\S]*?(?:```|$)/g, '').replace(/^[ \t]*>.*$/gm, '').trim(); // 인용하거나 붙여 넣은 코드는 사용자가 시킨 말이 아니다
export function pushOrder(text) { // → true 시켰다, false 하지 말라고 했다, null 시킨 것도 말린 것도 아니다
  const t = own(text); if (!PUSH.test(t)) return null;
  if (no(t)) return false;
  for (const re of [...ORDER, UP]) for (const m of t.matchAll(new RegExp(re, re.flags.includes('g') ? re.flags : re.flags + 'g'))) {
    const after = t.slice(m.index + m[0].length), before = t.slice(0, m.index).split(/[.!?\n]/).pop();
    if (re === UP && UP_ELSE.test(before)) continue;
    if (NOT_ME.test(before) && !PLEASE.test(before)) continue;
    if (ASKING.test(after) && !PLEASE.test(after) && !PLEASE.test(before)) continue;
    return true;
  }
  return null;
}
export const YES = /^(?:ㅇㅇ|ㅇㅋ|응|어|네|넵|예|그래|그래라|ㄱㄱ|고고|좋아|해|해라|해줘|하자|ok|okay|yes|yep|yeah|sure|go|go ahead|do it|はい|うん|お願い|いいよ|好|好的|可以|行|是|嗯)(?:요|해|해줘|ㄱㄱ|[\s.!~,])*$/i;
const ASKED = /(?:할까요|올릴까요|될까요|하시겠|괜찮|[?？])/;
const RECENT = 8; // 오래전에 시킨 것으로 지금 올리지 않는다
// 마지막으로 푸시한 뒤에 사용자가 시켰는지. 다른 대화에서 넘어온 말은 거기에 허락이 붙어 있을 때만 (relay.fromPush. 시킨 대화에서 사용자가 푸시를 시켰을 때만 lycao가 붙인다)
//   said = AI가 옮겨 적은 사용자의 말. 띄어쓰기와 따옴표는 달라도 된다. 한 글자면 그 말 전체와 같아야 한다
//   하지 말라는 말에서 "푸시"만 떼어 옮긴 것은 시킨 말이 아니다. 말리는 말이 섞여 있으면, 말리는 데와 겹치지 않고 그 안에 올리라는 말이 있어야 한다 ("아까는 푸시하지 말랬는데 이제 푸시해"의 "이제 푸시해")
const SKIP = /[\s"'`“”‘’「」『』«»…]/u, UPLOAD = /올[려리릴]/;
export const flat = s => [...String(s ?? '').toLowerCase()].filter(c => !SKIP.test(c)).join('');
const NOT_YET = /(?:푸[시쉬]|\bpush|\bcmp)\s*(?:는|를|도)?\s*안\s*[했한]/gi; // "아직 푸시 안 했으면 해"는 말리는 말이 아니다
const banned = t => { const s = t.replace(NOT_YET, m => '\0'.repeat(m.length)); return [NO, UP_NO].flatMap(re => [...s.matchAll(new RegExp(re, re.flags + 'g'))].map(m => [flat(s.slice(0, m.index)).length, flat(s.slice(0, m.index + m[0].length)).length])); }; // 말리는 데들 [처음, 끝] (flat으로 센 자리)
function quoted(said, text) {
  const q = flat(said), raw = own(text), t = flat(raw); if (!q || no(said) || (q.length > 1 ? !t.includes(q) : t !== q)) return false;
  const bans = banned(raw); if (!bans.length) return true;
  if (!PUSH.test(said) && !UPLOAD.test(said)) return false;
  for (let i = t.indexOf(q); i >= 0; i = t.indexOf(q, i + 1)) if (bans.some(([a, b]) => i < b && a < i + q.length)) return false;
  return true;
}
// 푸시라는 말 없이 거둔 말("취소해", "아 잠깐 하지 마"). 문장 하나가 통째로 그 말일 때만 본다. 무엇을 하지 말라고 했으면("알림은 하지 마") 다른 일이다
//   그 뒤에 다시 올리라고 했으면 거둔 것이 아니다. 헷갈리면 거둔 것으로 보고, 그러면 AI가 사용자에게 묻는다
const HUH = String.raw`(?:아+|어+|야|엇|헉|잠깐만?|잠시만?|아니(?:다|야|요)?|아냐|아뇨|일단|그냥|그거|그건|이거|이건|방금\s*(?:거|건|그거|말|한\s*말)?|역시|다시\s*생각해\s*보니|미안|no|oh|ah|hey|please|sorry|actually|just|ok|okay|あ|え|いや|ごめん|やっぱり?|ちょっと|啊|哎|不|不对|等等|先)`;
const HALT = String.raw`(?:(?:하지|올리지)\s*(?:마(?:라|세요|요|봐)?|말(?:자|아|고|아\s*줘|아\s*주세요|라고)?)|취소(?:해(?:\s*줘|\s*주세요|라|요)?|하자|할게|요|ㄱㄱ)?|잠깐(?:만요?)?|잠시(?:만요?)?|기다려(?:\s*봐|\s*줘|\s*주세요)?|멈춰(?:\s*봐|\s*줘|\s*주세요)?|그만(?:해|두자|둬|하자)?|중[지단](?:해(?:\s*줘|라)?|하자)?|스[톱탑]|보류(?:해|하자)?|(?:나중에|이따가?|내일)\s*(?:하자|해|할래|할게)|안\s*할래|ㄴㄴ|(?:stop|wait|cancel|abort|hold)(?:\s+(?:it|that|this|on|up|a\s+(?:sec|second|minute|moment)))?|never\s*mind|nvm|not\s+(?:yet|now)|do(?:n['’]?t|\s+not)(?:\s+do\s+(?:it|that))?|やめて(?:ください|おいて|おこう)?|やめ(?:よう|る)?|待って(?:ください)?|ストップ|中止(?:して)?|キャンセル(?:して)?|取り消して|しないで|取消(?:吧|掉)?|停(?:下|一下|止)?|等(?:一下|等|下)|算了|先?(?:别|不要)(?:做|弄|了)?)`;
const STOP = new RegExp(String.raw`^(?:${HUH}[\s,~]*)*${HALT}(?:[\s,~]*(?:${HUH}|${HALT}))*[\s~ㅋㅎㅠㅜ]*$`, 'i'), TAIL = new RegExp(String.raw`(?:^|\s)(\S+)\s+(?:하지\s*(?:마(?:라|세요|요|봐)?|말(?:자|아)?)|취소해(?:\s*줘)?)\s*$`), ABOUT = /(?:은|는|을|를|도|만|이|가|까지|처럼|으로|로)$/;
const halts = s => STOP.test(s) || (m => !!m && m.index + m[0].length === s.length && s.length <= 40 && !ABOUT.test(m[1]) && /(?:어|아|네|음|데|까|고|서|야|지|요|다|만)$/.test(m[1]))(s.match(TAIL)); // "아 그거 버그 있어 하지 마"
function halted(text) {
  const parts = own(text).split(/[.!?？。！\n,，、]+/).map(s => s.trim()).filter(Boolean), at = parts.findLastIndex(halts);
  return at >= 0 && !parts.slice(at + 1).some(s => PUSH.test(s) || UPLOAD.test(s));
}
export function pushOrdered(history, said = '') {
  const h = history.slice(history.findLastIndex(e => e.event === 'pushed') + 1), [head, pass] = tt('relay.fromPush', { title: '\0' }).split('\n'), start = head.split('\0')[0]; let n = 0;
  for (let i = h.length - 1; i >= 0 && n < RECENT; i--) {
    const e = h[i]; if (e.kind !== 'user') continue;
    if (ours(e.text)) { if (newHead(e.text).startsWith(start) && e.text.split('\n')[1] === pass) return true; continue; }
    n++; if (halted(e.text)) return false; if (quoted(said, e.text)) return true; const o = pushOrder(e.text); if (o !== null) return o;
    if (YES.test(own(e.text))) { const q = h.slice(0, i).findLast(x => x.kind === 'ai')?.text.trim().split('\n').slice(-3).join('\n') ?? ''; if (PUSH.test(q) && ASKED.test(q)) return true; }
  }
  return false;
}

// ---------- 올리기 ----------
const git = (cwd, ...a) => { const r = spawnSync('git', ['-C', cwd, ...a], { encoding: 'utf8' }); return r.status === 0 ? r.stdout.trim() : ''; };
const clean = s => s.replace(/\/\/[^/@\s]+@/g, '//'); // 주소에 든 토큰을 화면과 기록에 남기지 않는다
const code = err => /non-fast-forward|fetch first|\[rejected\]/i.test(err) ? 'behind' : /permission denied|authentication failed|could not read (?:username|password)|terminal prompts disabled|host key verification/i.test(err) ? 'auth' : null;
const why = err => code(err) ? tt(`push.${code(err)}`)
  : clean(err.split('\n').map(l => l.trim()).filter(Boolean).find(l => /^(?:error|fatal|remote: error)/i.test(l)) ?? err.trim().split('\n').at(-1) ?? '').slice(0, 300);
// top = 저장소 안의 아무 폴더, into = 올릴 브랜치 → { ok, n } | { ok: false, error, code }. code = 까닭의 문구 이름(push.<code>). 화면이 보는 사람의 언어로 바꿔 보여 준다. git이 한 말이면 없다
const tip = (top, into) => git(top, 'rev-parse', `refs/heads/${into}`);
export function pushBranch(top, into, { timeout = 600_000 } = {}) {
  const conf = k => git(top, 'config', k), at = remoteOf(top, into), { remote, to } = at ?? {}, n = unpushed(top, into), sha = tip(top, into);
  if (!at || n === null) return Promise.resolve({ ok: false, error: tt('push.noRemote', { into }), code: 'noRemote' });
  if (!n) return Promise.resolve({ ok: true, n: 0 });
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0' }; if (!env.GIT_SSH_COMMAND && !conf('core.sshCommand')) env.GIT_SSH_COMMAND = 'ssh -o BatchMode=yes'; // 터미널에서 켠 서버면 비밀번호를 물으며 멈춘다
  return new Promise(done => execFile('git', ['-C', top, 'push', '--no-force', remote, `${sha}:${to}`], { timeout, encoding: 'utf8', maxBuffer: 16e6, env }, (e, out, err) => {
    if (!e && !at.linked) git(top, 'branch', `--set-upstream-to=${remote}/${into}`, into); // 처음 올렸으면 원격과 이어 둔다. 사용자가 터미널에서 git push·pull을 그냥 쓸 수 있다
    const { base } = remoteOf(top, into) ?? {}, got = base ? git(top, 'rev-list', '--count', `${base}..${sha}`) === '0' : !e; // 됐는지는 git이 한 말이 아니라 남은 커밋 수로 본다. 올리는 동안 새로 합친 것은 세지 않는다
    done(!e && got ? { ok: true, n } : { ok: false, error: e?.killed ? tt('push.slow') : why(err || out || e?.message || ''), code: e?.killed ? 'slow' : code(err || out || '') });
  }));
}
// 어디에 무엇을 올리는지 → { into, n, list, to: 이름, view: 웹 주소 }. 이름과 주소는 아는 곳만 (모르면 화면이 '원격 저장소'라고 한다). 주소에는 계정이나 토큰을 넣지 않는다
const HOSTS = { 'github.com': ['GitHub', (u, a, b) => a ? `${u}/compare/${a}...${b}` : `${u}/commits/${b}`], 'gitlab.com': ['GitLab', (u, a, b) => a ? `${u}/-/compare/${a}...${b}` : `${u}/-/commits/${b}`], 'bitbucket.org': ['Bitbucket', (u, a, b) => `${u}/commits/${b}`] };
export function pushPlan(top, into) {
  const to = remoteOf(top, into), n = unpushed(top, into) || 0, url = git(top, 'remote', 'get-url', to?.remote ?? 'origin'), m = url.match(/^(?:\w+:\/\/)?(?:[^@/\s]*@)?([\w.-]+)(?::\d+(?=\/))?[:/]([\w.~-]+(?:\/[\w.~-]+)+)\/?$/), h = Object.hasOwn(HOSTS, m?.[1] ?? '') ? HOSTS[m[1]] : null;
  const at = r => git(top, 'rev-parse', '--short=12', r);
  return { into, n, list: n ? commitList(top, leftRange(to, into)) : [], ...(h && { to: h[0], ...(n && { view: h[1](`https://${m[1]}/${m[2].replace(/\.git$/, '')}`, to.base && at(to.base), at(into)) }) }) };
}
// 올리고 그 방에 한 줄 적는다. 오래 걸리면(pre-push 훅) 올리는 중이라고 먼저 적는다
//   같은 커밋을 올리는 중이면 또 올리지 않고 그 결과를 같이 쓴다. 한 방이 두 번 부탁했으면 한 번만 적는다. 그사이 새로 합친 것이 있으면 끝난 뒤에 이어서 올린다
const going = new Map(), telling = new Map();
export const pushing = () => going.size + telling.size > 0;
async function pushTip(key, sha, top, into) {
  while (going.has(key) && going.get(key).sha !== sha) await going.get(key).run;
  if (!going.has(key)) going.set(key, { sha, run: pushBranch(top, into).catch(e => ({ ok: false, error: e.message })).finally(() => going.delete(key)) });
  return going.get(key).run;
}
export function pushAndTell(dir, top, into) {
  const key = `${git(top, 'rev-parse', '--path-format=absolute', '--git-common-dir')} ${into}`, sha = tip(top, into), mine = `${dir} ${key} ${sha}`; if (telling.has(mine)) return telling.get(mine);
  const plan = pushPlan(top, into), note = (event, text, git = plan) => appendHistory(dir, loadHistory(dir), { kind: 'system', event, text, git });
  const run = (async () => { // 앞의 푸시를 기다린 사이 올라간 것은 뺀다 (r.n)
    const slow = setTimeout(() => note('pushing', tt('push.going', { into }), { ...plan, view: undefined }), 4000), r = await pushTip(key, sha, top, into); clearTimeout(slow);
    note(r.ok ? 'pushed' : 'push-failed', r.ok ? tt(r.n ? 'push.done' : 'push.none', { into, n: r.n }) : tt('push.failed', { into, msg: r.error }), r.ok ? { ...plan, n: r.n, list: plan.list.slice(0, r.n), ...(!r.n && { view: undefined }) } : { ...plan, view: undefined, code: r.code ?? undefined, why: r.error }); return r;
  })().finally(() => telling.delete(mine));
  telling.set(mine, run); return run;
}
