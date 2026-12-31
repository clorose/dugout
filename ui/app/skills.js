// ---------- 설정의 스킬 (lib/skills.mjs) ----------
// 스킬마다 어느 AI에서 쓸지 표로 고른다. 추가와 업데이트는 받은 파일을 보여 준 뒤 누르면 한다
let SK = null, skBox = null, skArm = '', skErr = '', skSay = ''; // SK = 목록(null이면 아직), skBox = 추가하는 중 { step: 'url' | 'pick' | 'check', url, repo, skills, skill, got, ais, busy }
const SK_AIS = ['claude', 'codex', 'agy', 'opencode'], skDraw = () => { if ($('#setDlg').open) renderSet(true); };
const skAsk = json => api('/api/skills', json && { json }).then(x => x.json()).catch(() => ({ error: tr('common.netError') }));
const skAis = b => b.ais ?? new Set(SK_AIS.filter(a => aiUsable(aiOf(a)))); // 고르기 전에는 연결된 AI 모두. 연결 확인이 늦게 끝나도 맞게 다시 센다
async function loadSkills() { const r = await skAsk(); if (r.skills) SK = r.skills; else { skErr = r.error; SK ??= []; } skDraw(); }
async function skDo(json) { skErr = skSay = ''; const r = await skAsk(json); if (r.skills) SK = r.skills; if (r.error) skErr = r.error; return r; }
const skCell = (s, a) => { const st = s.on[a], name = aiOf(a).label; return `<label class="sk-c${st === 'shared' ? ' shared' : ''}"${st === 'shared' ? ` title="${esc(tr('skill.shared'))}"` : ''}><input type="checkbox" data-skon="${esc(`${a}:${s.name}`)}" aria-label="${esc(`${s.name} · ${name}`)}" ${st === 'off' ? '' : 'checked'} ${st === 'shared' ? 'disabled' : ''}><span>${esc(name)}</span></label>`; };
const skRow = s => `<div class="sk-row${skArm === s.name ? ' armed' : ''}" data-skill="${esc(s.name)}"><div class="sk-n"><b>${esc(s.name)}</b><small title="${esc(s.desc)}">${esc(skArm === s.name ? tr('skill.removeNote') : s.desc)}</small></div>${SK_AIS.map(a => skCell(s, a)).join('')}<div class="sk-a">${s.repo && skArm !== s.name ? `<button type="button" class="btn ghost sm" data-skup="${esc(s.name)}" title="${esc(s.repo)}" ${skBox?.busy ? 'disabled' : ''}>${esc(tr('aiupd.go'))}</button>` : ''}<button type="button" class="btn ghost sm${skArm === s.name ? ' armed' : ''}" data-skdel="${esc(s.name)}">${esc(tr(skArm === s.name ? 'skill.removeSure' : 'act.delete'))}</button></div></div>`;
function skBoxHtml() {
  const b = skBox; if (!b) return ''; const go = (k, word, off) => `<button type="button" class="btn sm" data-sk${k} ${off || b.busy ? 'disabled' : ''}>${esc(tr(b.busy ? 'common.loading' : word))}</button>`;
  if (b.step === 'url') return `<div class="sk-box"><label for="skUrl">${esc(tr('skill.url'))}</label><div class="sk-r"><input id="skUrl" class="set-sel" value="${esc(b.url)}" placeholder="github.com/owner/repo" autocomplete="off" spellcheck="false">${go('look', 'skill.look')}</div></div>`;
  if (b.step === 'pick') return `<div class="sk-box"><label for="skPick">${esc(tr('skill.pick', { repo: b.repo }))}</label><div class="sk-r"><select id="skPick" class="set-sel">${b.skills.map(s => `<option value="${esc(s.name)}" ${s.name === b.skill ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select>${go('get', 'skill.look')}</div><p>${esc(b.skills.find(s => s.name === b.skill)?.desc ?? '')}</p></div>`;
  const g = b.got, runs = g.files.filter(f => f.run), rest = g.files.filter(f => !f.run);
  return `<div class="sk-box" data-skcheck="${esc(g.name)}"><b>${esc(g.name)}</b><p>${esc(g.desc)}</p><p class="sk-warn">${esc(tr(runs.length ? 'skill.checkRun' : 'skill.check', { n: runs.length }))}</p><ul>${[...runs, ...rest].map(f => `<li${f.run ? ' class="run"' : ''}>${esc(f.path)}${f.run ? ` · ${esc(tr('skill.runs'))}` : ''}</li>`).join('')}</ul>${b.update ? '' : `<div class="sk-w">${SK_AIS.map(a => `<label><input type="checkbox" data-skai="${a}" ${skAis(b).has(a) ? 'checked' : ''}> ${esc(aiOf(a).label)}</label>`).join('')}</div>`}<div class="sk-r">${go('put', b.update ? 'aiupd.go' : 'skill.install')}</div></div>`;
}
const setSkills = () => `<div class="set-top"><p class="set-lead">${esc(tr('skill.lead'))}${SK?.some(s => Object.values(s.on).includes('shared')) ? ` ${esc(tr('skill.sharedNote'))}` : ''}</p><button type="button" class="btn ${skBox ? 'ghost ' : ''}sm" data-skadd>${esc(tr(skBox ? 'common.cancel' : 'skill.add'))}</button></div>${skErr ? `<p class="err-text" role="alert">${esc(skErr)}</p>` : ''}${skSay ? `<p class="set-lead" role="status">${esc(skSay)}</p>` : ''}${skBoxHtml()}`
  + (!SK ? `<p class="ai-none">${esc(tr('common.loading'))}</p>` : !SK.length ? `<p class="ai-none">${esc(tr('skill.none'))}</p>` : `<div class="sk-row sk-head" aria-hidden="true"><span></span>${SK_AIS.map(a => `<span>${esc(aiOf(a).label)}</span>`).join('')}<span></span></div>${SK.map(skRow).join('')}`);
async function skStep(json, next) { const b = skBox; if (!b || b.busy) return; b.busy = true; renderSet(); const r = await skDo(json); b.busy = false; if (skBox !== b) return; if (!r.error) next(r, b); renderSet(); }
const skGet = () => skStep({ op: 'get', repo: skBox.repo, skill: skBox.skill }, (r, b) => { Object.assign(b, { step: 'check', got: r.got }); });
$('#setPane-skills').addEventListener('click', e => {
  const b = e.target.closest('button'), d = b?.dataset; if (skArm && !d?.skdel) { skArm = ''; if (!d) return renderSet(); } if (!d) return;
  if ('skadd' in d) { skErr = skSay = ''; skBox = skBox ? null : { step: 'url', url: '', ais: null }; renderSet(); $('#skUrl')?.focus(); }
  else if ('sklook' in d) skStep({ op: 'look', url: skBox.url }, (r, x) => { Object.assign(x, { step: 'pick', repo: r.repo, skills: r.list, skill: r.list[0].name }); if (r.list.length === 1) setTimeout(skGet); });
  else if ('skget' in d) skGet();
  else if ('skput' in d) skStep({ op: 'put', token: skBox.got.token, ais: [...skAis(skBox)] }, (r, x) => { skSay = tr(x.update ? 'skill.updated' : 'skill.installed', { name: x.got.name }); skBox = null; });
  else if (d.skup) { skBox = { step: 'url', url: '', ais: null, update: d.skup }; skStep({ op: 'get', update: d.skup }, (r, x) => { if (r.got.same) { skSay = tr('skill.latest', { name: d.skup }); skBox = null; } else Object.assign(x, { step: 'check', got: r.got }); }).then(() => { if (skErr) { skBox = null; renderSet(); } else if (skBox) $('#setBody').scrollTop = 0; }); }
  else if (d.skdel) { if (skArm !== d.skdel) { skArm = d.skdel; return renderSet(); } skArm = ''; skDo({ op: 'remove', name: d.skdel }).then(() => renderSet()); }
});
$('#setPane-skills').addEventListener('input', e => { if (e.target.id === 'skUrl') skBox.url = e.target.value; });
$('#setPane-skills').addEventListener('change', e => {
  const t = e.target, d = t.dataset; if (t.id === 'skPick') { skBox.skill = t.value; renderSet(); } else if (d.skai) { skBox.ais = skAis(skBox); t.checked ? skBox.ais.add(d.skai) : skBox.ais.delete(d.skai); }
  else if (d.skon) { const i = d.skon.indexOf(':'); skDo({ op: 'set', ai: d.skon.slice(0, i), name: d.skon.slice(i + 1), on: t.checked }).then(() => { drawn.delete($('#setPane-skills')); renderSet(); }); } // 실패하면 표를 원래대로
});
$('#setPane-skills').addEventListener('keydown', e => { if (e.target.id === 'skUrl' && e.key === 'Enter' && !e.isComposing) { e.preventDefault(); $('[data-sklook]').click(); } });
