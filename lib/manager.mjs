// 자율 감독(Autonomous Manager): 사용자가 목표·권한선만 정해 두면,
// 감독이 허들의 완료·질문·머지 대기 대화를 감지해 스스로 판단하고 다음 지시·실행까지 이어간다.
// 기본 꺼짐(enabled: false). 켜기 전에는 AI를 스스로 부르지 않는다.
// lib/commander.mjs의 위험 행위 차단(risky)·대화 변경 감지 규칙을 그대로 유지한다.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { ROOT } from './room.mjs';
import { mergeOrAsk } from './conflict.mjs';
import {
  risky, readTalk, think, sendTo, jobs, busyWord,
  addJob, putJob, trackJob, untrackJob, acquireSlot, releaseSlot,
} from './commander.mjs';
import { configured, modelFor, nameOf } from './models.mjs';
import { tt, currentLocale, startsWithAny, SUPPORTED_LOCALES } from './i18n.mjs';
import { prompt, promptText, talkText, words } from './prompts.mjs';

export const MANAGER_MODES = {
  off: '꺼짐',
  approve: '승인',
  semi: '반자동',
  full: '자동',
};

export const ALLOW_OPTIONS = {
  commit: '커밋',
  merge: '머지',
};

const FILE = (root = ROOT) => join(root, 'manager.json');
const DEFAULT_CFG = () => ({
  mode: 'off',
  enabled: false,
  policy: '',
  projects: [],
  allow: [],
  maxTurns: 3,
  lastTick: 0,
  handled: {},
  guides: {}, // 사용자가 고친 감독 프롬프트 { 언어: { text, base: 고칠 때 기본 글의 지문 } }
});

const clip = (s, n) => {
  s = String(s ?? '').trim();
  return s.length > n ? `${s.slice(0, n / 4)}\n${words().cut}\n${s.slice(-n * 3 / 4)}` : s;
};

// 감독 프롬프트에서 사용자가 고칠 수 있는 부분(manager-guide.md). 안전 규칙·대화 자리·출력 모양은 manager.md에 고정돼 있다
export const GUIDE_MAX = 6000;
const guideHash = locale => createHash('sha256').update(promptText('manager-guide', locale)).digest('hex').slice(0, 16);
const readGuides = raw => Object.fromEntries(SUPPORTED_LOCALES.map(l => [l.code, raw?.[l.code]])
  .filter(([, g]) => typeof g?.text === 'string' && g.text.trim())
  .map(([code, g]) => [code, { text: g.text.slice(0, GUIDE_MAX), base: String(g.base ?? '') }]));
// 그 언어의 글을 고친다(locale은 설정 창을 연 언어. 그사이 다른 탭에서 언어를 바꿔도 연 언어에 저장한다). 비우거나 기본 글과 같으면 기본값으로 돌아간다
function withGuide(guides, text, locale = currentLocale()) {
  if (!SUPPORTED_LOCALES.some(l => l.code === locale)) throw new Error(tt('err.unsupportedLocale', { locale: String(locale) }));
  const next = { ...guides };
  text = String(text ?? '').replace(/\r\n/g, '\n').trim();
  if (text.length > GUIDE_MAX) throw new Error(tt('err.guideTooLong', { n: GUIDE_MAX }));
  if (!text || text === promptText('manager-guide', locale)) delete next[locale];
  else if (text !== next[locale]?.text) next[locale] = { text, base: guideHash(locale) };
  return next;
}

const hasOwn = (obj, k) => typeof k === 'string' && Object.hasOwn(obj, k);

// by = 감독이 쓸 모델. 여기 저장하지 않고 설정의 기능별 모델(lib/models.mjs)에서 읽는다
export function loadManager(root = ROOT) {
  const by = modelFor('manager', root);
  try {
    const raw = JSON.parse(readFileSync(FILE(root), 'utf8'));
    const d = DEFAULT_CFG();
    const mode = hasOwn(MANAGER_MODES, raw.mode) ? raw.mode : (raw.enabled ? 'semi' : 'off');
    return {
      mode,
      enabled: mode !== 'off',
      by,
      policy: typeof raw.policy === 'string' ? raw.policy.slice(0, 2000) : '',
      projects: Array.isArray(raw.projects) ? [...new Set(raw.projects.filter(x => typeof x === 'string' && x.trim()))] : [],
      allow: Array.isArray(raw.allow) ? [...new Set(raw.allow.filter(x => hasOwn(ALLOW_OPTIONS, x)))] : [],
      maxTurns: Math.min(20, Math.max(1, Number(raw.maxTurns) || d.maxTurns)),
      lastTick: Number(raw.lastTick) || 0,
      handled: raw.handled && typeof raw.handled === 'object' ? raw.handled : {},
      guides: readGuides(raw.guides),
    };
  } catch {
    return { ...DEFAULT_CFG(), by };
  }
}

function writeManager(cfg, root = ROOT) {
  mkdirSync(root, { recursive: true });
  // handled는 최근 200개 대화만 유지
  const entries = Object.entries(cfg.handled || {});
  if (entries.length > 200) {
    entries.sort((a, b) => (b[1]?.ts ?? 0) - (a[1]?.ts ?? 0));
    cfg = { ...cfg, handled: Object.fromEntries(entries.slice(0, 200)) };
  }
  const f = FILE(root);
  const { by, ...rest } = cfg; // 전에 여기 저장한 감독 모델은 설정(models.json)이 생길 때까지만 남겨 둔다
  writeFileSync(f + '.tmp', JSON.stringify(configured(root) ? rest : cfg, null, 2), { mode: 0o600 });
  renameSync(f + '.tmp', f);
  return cfg;
}

export function saveManager(patch = {}, root = ROOT) {
  const cur = loadManager(root);
  let mode = cur.mode;
  if (patch.mode !== undefined) {
    if (!hasOwn(MANAGER_MODES, patch.mode)) throw new Error(tt('err.unknownManagerMode'));
    mode = patch.mode;
  } else if (patch.enabled !== undefined) {
    mode = patch.enabled ? (cur.mode === 'off' ? 'semi' : cur.mode) : 'off';
  }
  const next = {
    ...cur,
    mode,
    enabled: mode !== 'off',
    ...(patch.policy !== undefined ? { policy: String(patch.policy ?? '').trim().slice(0, 2000) } : {}),
    ...(patch.projects !== undefined ? { projects: Array.isArray(patch.projects) ? [...new Set(patch.projects.filter(x => typeof x === 'string' && x.trim()))] : [] } : {}),
    ...(patch.allow !== undefined ? { allow: Array.isArray(patch.allow) ? [...new Set(patch.allow.filter(x => hasOwn(ALLOW_OPTIONS, x)))] : [] } : {}),
    ...(patch.maxTurns !== undefined ? { maxTurns: Math.min(20, Math.max(1, Math.round(Number(patch.maxTurns) || 3))) } : {}),
    ...(patch.guide !== undefined ? { guides: withGuide(cur.guides, patch.guide, patch.guideLocale) } : {}),
    ...(patch.resetHandled ? { handled: {} } : {}),
  };
  return writeManager(next, root);
}

export function managerState(root = ROOT) {
  const { handled, guides, ...pub } = loadManager(root);
  return { ...pub, who: nameOf(pub.by, root), handledCount: Object.keys(handled || {}).length };
}
// 설정 창이 여는 값. 감독 프롬프트는 길어서 5초마다 받는 managerState에는 넣지 않는다
export function managerSettings(root = ROOT) {
  const locale = currentLocale(), mine = loadManager(root).guides[locale];
  return { ...managerState(root), guide: { locale, text: mine?.text ?? promptText('manager-guide', locale), default: promptText('manager-guide', locale), custom: !!mine, outdated: !!mine && mine.base !== guideHash(locale), max: GUIDE_MAX } };
}

const isAuto = text => startsWithAny(text, 'mgr.signAuto'); // 언어를 바꿔도 앞서 보낸 자율 지시를 센다

const AUTO_PROMPT = ({ project, mode = 'semi', policy, allow, talkStatus, turns, guide }) => prompt('manager', {
  project, policy, noPolicy: !policy,
  approve: mode === 'approve', full: mode === 'full', semi: mode !== 'approve' && mode !== 'full',
  allow: allow.map(k => words()[k]).join(', '), noAllow: !allow.length,
  merging: talkStatus === 'merge', waiting: talkStatus !== 'merge',
  guide: guide || promptText('manager-guide'),
  talk: talkText(turns, clip),
});

function markHandled(targetId, info, root = ROOT) {
  const cur = loadManager(root);
  cur.handled = { ...cur.handled, [targetId]: { ...info, ts: Date.now() } };
  cur.lastTick = Date.now();
  writeManager(cur, root);
}

/**
 * 허들 행(hqRows)에서 자율 감독이 이번에 판단할 대상 목록을 고른다.
 * 브리핑의 왼쪽 목록에 나오는 채팅(listed)만 본다. 읽고 넘어간 채팅까지 보면 이미 끝난 일에 말을 보태고 토큰을 쓴다.
 */
export function selectTargets({ hqRows = [], config, activeJobs = [] }) {
  const activeIds = new Set(activeJobs.filter(j => j.status === 'working').map(j => j.target?.id));
  const out = [];
  for (const row of hqRows) {
    if (!row?.name) continue;
    if (config.projects.length && !config.projects.includes(row.name)) continue;
    for (const talk of row.talks ?? []) {
      if (!talk?.canReply || talk.debate || talk.listed === false) continue;
      if (!['waiting', 'merge'].includes(talk.status)) continue;
      if (activeIds.has(talk.id)) continue;
      const prev = config.handled?.[talk.id];
      if (prev && prev.at === talk.at) continue;
      out.push({ project: row.name, talk });
    }
  }
  return out;
}

const allowedAskText = allow => allow.map(k => ALLOW_OPTIONS[k]).filter(Boolean).join(' ');
const autoSigned = (by, text) => `${tt('mgr.signAuto', { by: nameOf(by) })}\n${text}`;

export function runAutoJob(
  { project, talk, config },
  { ai = think, read = readTalk, send = sendTo, merge = null, root = ROOT, asked = false } = {},
) {
  const by = config.by;
  const target = { kind: talk.kind, id: talk.id, title: talk.title ?? '' };
  const job = addJob({
    id: randomBytes(6).toString('hex'),
    project,
    target,
    ask: config.policy || tt('mgr.autoAsk'),
    by,
    auto: true,
    talkAt: talk.at, // 어느 답을 보고 판단했는지. 그 뒤에 새 답이 오면 지난 판단이다 (화면의 상태 줄)
    ...(asked && { asked }), // 사용자가 [점검]을 눌렀다. 시킬 것이 없어도 결과를 보여 준다
    status: 'working',
    at: Date.now(),
  });

  // 같은 대화의 같은 at을 중복 실행하지 않도록 시작 시점에 먼저 표기한다
  const prev = config.handled?.[talk.id];
  const prevTurns = prev?.turns ?? 0;

  const promise = (async () => {
    await acquireSlot();
    try {
      const data = await read(target);
      if (data.busy) {
        putJob(job.id, { status: 'sent', action: 'done', skipped: true, reply: '', report: tt('mgr.leftAlone', { state: busyWord(data.busy) }), at: Date.now() });
        markHandled(talk.id, { at: talk.at, mark: data.mark, turns: prevTurns }, root);
        return;
      }

      // 사용자가 직접 답장했으면 연속 자율 턴 수를 1로 리셋, 감독의 자율 지시 직후면 +1
      const lastUser = data.turns.findLast(t => t.role === 'user')?.text ?? '';
      const nextTurns = isAuto(lastUser) ? prevTurns + 1 : 1;

      if (nextTurns > config.maxTurns) {
        putJob(job.id, {
          status: 'held',
          action: 'escalate',
          reply: '',
          mark: data.mark,
          report: tt('mgr.maxTurns', { n: config.maxTurns }),
          at: Date.now(),
        });
        markHandled(talk.id, { at: talk.at, mark: data.mark, turns: prevTurns }, root);
        return;
      }

      const mode = config.mode && config.mode !== 'off' ? config.mode : 'semi';
      const effectiveAllow = mode === 'full' ? [...new Set([...(config.allow ?? []), 'commit', 'merge'])] : (config.allow ?? []);
      const t0 = Date.now();
      const out = await ai(by, AUTO_PROMPT({
        project,
        mode,
        policy: config.policy,
        guide: config.guides?.[currentLocale()]?.text,
        allow: effectiveAllow,
        talkStatus: talk.files || talk.commits ? 'merge' : talk.status, // 합칠 것이 있으면 합칠지도 판단한다
        turns: data.turns,
      }), data.cwd);
      const cost = { took: Math.round((Date.now() - t0) / 1000), usage: out?.usage ?? null };
      putJob(job.id, cost);

      const m = String(out?.text ?? out).match(/\{[\s\S]*\}/);
      let o;
      try { o = JSON.parse(m[0]); } catch { throw new Error(tt('mgr.unreadable')); }

      const action = ['reply', 'merge', 'done', 'escalate'].includes(o.action) ? o.action : 'escalate';
      const reply = String(o.reply ?? '').trim();
      const report = String(o.report ?? '').trim() || tt('cmd.noReason');
      const base = { action, reply, report, mode, mark: data.mark, at: Date.now(), ...cost };

      if (action === 'done' || (action === 'reply' && !reply)) {
        putJob(job.id, { ...base, action: 'done', reply: '', status: 'sent' });
        markHandled(talk.id, { at: talk.at, mark: data.mark, turns: nextTurns }, root);
        return;
      }

      if (action === 'escalate') {
        putJob(job.id, { ...base, status: 'held', risk: [] });
        markHandled(talk.id, { at: talk.at, mark: data.mark, turns: prevTurns }, root);
        return;
      }

      // 승인 모드(approve): 모든 실행(reply/merge)을 직접 보내지 않고 승인 대기에 올린다
      if (mode === 'approve') {
        const risk = action === 'merge' ? ['머지'] : risky(allowedAskText(effectiveAllow), data.answer, reply);
        putJob(job.id, { ...base, status: 'held', risk });
        markHandled(talk.id, { at: talk.at, mark: data.mark, turns: prevTurns }, root);
        return;
      }

      if (action === 'merge') {
        if (target.kind !== 'room') {
          putJob(job.id, { ...base, status: 'held', risk: ['머지'], report: `${report} ${tt('mgr.sessionNoAutoMerge')}` });
          markHandled(talk.id, { at: talk.at, mark: data.mark, turns: prevTurns }, root);
          return;
        }
        if (!effectiveAllow.includes('merge')) {
          putJob(job.id, { ...base, status: 'held', risk: ['머지'] });
          markHandled(talk.id, { at: talk.at, mark: data.mark, turns: prevTurns }, root);
          return;
        }
        const now = await read(target);
        if (now.busy || now.mark !== data.mark) {
          putJob(job.id, { ...base, status: 'held', risk: [], report: `${report} ${tt('mgr.notMergedChanged')}` });
          markHandled(talk.id, { at: talk.at, mark: now.mark, turns: prevTurns }, root);
          return;
        }
        const doMerge = merge || (async dir => { const r = await mergeOrAsk(dir, {}, { by: 'manager' }); return r.ok ? { done: true, asked: r.asked } : { text: r.error }; });
        const r = await doMerge(join(root, target.id));
        if (!r?.closed && !r?.done) throw new Error(r?.text ?? tt('mgr.mergeFailed'));
        putJob(job.id, { ...base, status: 'sent', merged: !r.asked });
        markHandled(talk.id, { at: talk.at, mark: data.mark, turns: nextTurns }, root);
        return;
      }

      // action === 'reply'
      const risk = risky(allowedAskText(effectiveAllow), data.answer, reply);
      if (risk.length) {
        putJob(job.id, { ...base, status: 'held', risk });
        markHandled(talk.id, { at: talk.at, mark: data.mark, turns: prevTurns }, root);
        return;
      }
      const now = await read(target);
      if (now.busy || now.mark !== data.mark) {
        putJob(job.id, { ...base, status: 'held', risk: [], report: `${report} ${now.busy ? tt('cmd.notSentBusy', { state: busyWord(now.busy) }) : tt('cmd.notSentChanged')}` });
        markHandled(talk.id, { at: talk.at, mark: now.mark, turns: prevTurns }, root);
        return;
      }
      const r = await send(target, autoSigned(by, reply));
      putJob(job.id, { ...base, status: 'sent', queued: !!r?.queued });
      markHandled(talk.id, { at: talk.at, mark: data.mark, turns: nextTurns }, root);
    } catch (e) {
      putJob(job.id, { status: 'failed', report: e.message, at: Date.now() });
      markHandled(talk.id, { at: talk.at, turns: prevTurns }, root);
    } finally {
      releaseSlot();
      untrackJob(job.id);
    }
  })();

  trackJob(job.id, promise);
  return job;
}

const MAX_PER_TICK = 2;

export function tickManager({ hqRows = [], force = false } = {}, deps = {}) {
  const root = deps.root ?? ROOT;
  const config = loadManager(root);
  if (!force && !config.enabled) return { skipped: true, started: [] };
  const targets = selectTargets({ hqRows, config, activeJobs: jobs() }).slice(0, MAX_PER_TICK);
  const started = targets.map(({ project, talk }) => runAutoJob({ project, talk, config }, { ...deps, root, asked: force }));
  writeManager({ ...config, lastTick: Date.now() }, root); // 화면의 '방금 점검'. 읽기 시작한 것이 있어도 점검은 한 것이다
  return { skipped: false, started };
}
