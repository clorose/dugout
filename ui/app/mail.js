// ---------- 다른 채팅과 주고받은 것 ----------
// 기록의 mail(lib/mail.mjs)로 그린다. 받은 것도 보낸 것도 한 줄로 접어 두고, 누르면 상대의 글과 lycao가 알리는 말이 따로 나온다
// lycao만 말한 것(note)은 감독 채팅에서만 오고, 가운데 한 줄로 둔다
function mailHtml(e) {
  const m = e.mail, k = `n${e.ts}`, open = openPatch.has(k) ? ' open' : '', sent = e.kind !== 'user';
  if (m.kind === 'note') return `<details class="cnote" data-patch="${k}"${open}><summary>${esc(m.head)}</summary><div>${md(m.notes)}</div></details>`;
  const text = m.at ? e.text.slice(...m.at).trim() : '', part = (name, key, s) => s ? `<div class="mpart" data-part="${name}"><span>${esc(tr(key))}</span><div class="text">${md(s)}</div></div>` : '';
  const flat = (text || m.head || '').replace(/^\s*(?:#+|>|[-*])\s+/gm, '').replace(/[`*]/g, '').replace(/\s+/g, ' ').trim().slice(0, 300);
  return `<details class="mline" data-patch="${k}" data-said-at="${e.ts}" data-mail="${sent ? 'sent' : esc(m.kind)}"${open}><summary>${av(m.face?.cli ?? '', m.face?.label ?? m.title, 'sm')}<b>${esc(tr(sent ? 'relay.sentTo' : 'relay.gotFrom', { title: m.title }))}</b><span class="mpv">${esc(flat)}</span><span class="time">${hm(e.ts)}</span></summary>${part('text', sent || m.kind === 'tell' ? 'relay.partAsk' : 'relay.partAnswer', text)}${part('notes', 'relay.partNotes', [!text && m.head, m.notes].filter(Boolean).join('\n\n'))}</details>`;
}
