// PropCall AI — Pratik Yap: kitapçık senaryoları ("İtirazlar Scriptleri Temmuz 2026").
// Danışman tarayıcıdan mikrofonla, AI'ın canlandırdığı satıcıyla LİSTELEME MASASI pratiği yapar;
// görüşme bitince hakem (Claude) rubriğe göre puanlar ve sonuç kartı gelir (SSE practice-evaluated).
// Sunucu: src/practice/{scenarios,eval,routes}.ts. Vapi Web SDK script-tag sürümü (settings "Sesli Test" ile aynı).

// startMode: 'itiraz' = müşteri görüşmeyi hazır itiraz cümlesiyle açar (varsayılan, Mustafa 2026-12-02);
// 'giris' = danışman konuşmayı açar, itiraz konu masaya gelince gelir. panelPersonaId: açık paneldeki senaryo (📋 Senaryo butonu).
const roleplayState = { scenarios: [], sections: [], overall: null, activeVapi: null, activePersonaId: null, panelPersonaId: null, isStarting: false, selectedSection: null, pendingEvalCallId: null, view: 'sections', startMode: 'itiraz' };
try { const m = localStorage.getItem('rpStartMode'); if (m === 'giris' || m === 'itiraz') roleplayState.startMode = m; } catch (_) {}
function setRoleplayStartMode(mode) {
  roleplayState.startMode = mode;
  try { localStorage.setItem('rpStartMode', mode); } catch (_) {}
  document.querySelectorAll('.rp-start-mode .rp-seg button').forEach(b => b.classList.toggle('on', b.dataset.mode === mode));
  const note = document.querySelector('.rp-start-mode .rp-start-note');
  if (note) note.textContent = mode === 'itiraz'
    ? 'Müşteri görüşmeyi itiraz cümlesiyle açar; siz doğrudan itirazı karşılarsınız.'
    : 'Siz konuşmayı açarsınız; konuyu masaya getirdiğinizde itiraz gelir (kitaptaki tam akış).';
}

const RP_SECTION_ICON = { dogru_fiyat: '🏷️', hizmet_bedeli: '💼', tek_yetki: '📝', kapanis: '🤝' };

function loadRoleplaySdk() {
  return new Promise((resolve, reject) => {
    if (window.vapiSDK) { resolve(); return; }
    const script = document.createElement('script');
    script.src = 'https://cdn.jsdelivr.net/gh/VapiAI/html-script-tag@latest/dist/assets/index.js';
    script.defer = true; script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('Vapi SDK yüklenemedi (ağ/CDN erişimi kontrol edin)'));
    document.body.appendChild(script);
  });
}

async function loadRoleplayTab() {
  const wrap = $('roleplayCards');
  wrap.innerHTML = '<div class="drawer-loading">⏳ Yükleniyor...</div>';
  try {
    const r = await fetch('/api/practice/scenarios');
    const j = await r.json();
    if (!j.success) throw new Error(j.error || 'Senaryolar yüklenemedi');
    roleplayState.scenarios = j.data.scenarios;
    roleplayState.sections = j.data.sections;
    roleplayState.overall = j.data.overall;
    if (roleplayState.view === 'history') renderPracticeHistory();
    else if (roleplayState.selectedSection) renderScenarioCards();
    else renderSectionCards();
  } catch (err) {
    wrap.innerHTML = `<div class="drawer-error">✗ ${err.message}</div>`;
  }
}

function rpScoreBadge(stats) {
  if (!stats || stats.last == null) return '<span class="rp-badge rp-badge-none">Denenmedi</span>';
  const cls = stats.lastPassed ? 'rp-badge-pass' : 'rp-badge-fail';
  return `<span class="rp-badge ${cls}">${stats.lastPassed ? 'Geçti' : 'Geçmedi'} · ${Math.round(stats.last)}</span>`;
}

function rpTrend(trend) {
  if (!trend || trend.length < 2) return '';
  const w = 60, h = 18, n = trend.length;
  const pts = trend.map((v, i) => `${(i / (n - 1) * w).toFixed(1)},${(h - v / 100 * h).toFixed(1)}`).join(' ');
  return `<svg class="rp-trend" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"><polyline points="${pts}" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>`;
}

// ─── Aşama 1: bölüm kartları ─────────────────────────────────────────────────
function renderSectionCards() {
  roleplayState.view = 'sections';
  const wrap = $('roleplayCards');
  const o = roleplayState.overall || {};
  $('roleplayRateNote').textContent = 'Kitapçıktaki itiraz scriptleri. Görüşme bitince hakem scripte uyumunuzu puanlar. Pratikler şimdilik ücretsiz.';
  wrap.className = 'rp-cards rp-cards-family';
  wrap.innerHTML = `
    <div class="rp-overall">
      <div><div class="rp-overall-lbl">Genel uyum</div><div class="rp-overall-val">${o.compliance != null ? o.compliance + '%' : '—'}${o.provisional && o.compliance != null ? ' <small>ön değer</small>' : ''}</div></div>
      <div><div class="rp-overall-lbl">Kapsama</div><div class="rp-overall-val">${o.coverage ?? 0} / ${o.total ?? 18}</div></div>
      <button class="rp-back-btn" id="rpHistoryBtn">📈 Pratik Geçmişim</button>
    </div>
  ` + roleplayState.sections.map(s => `
    <div class="rp-card rp-family-card" data-section="${esc(s.key)}">
      <div class="rp-family-icon">${RP_SECTION_ICON[s.key] || '🎯'}</div>
      <div class="rp-card-title">${esc(s.label)}</div>
      <div class="rp-card-desc">${s.count} senaryo · ${s.tried} denendi${s.avg != null ? ` · ortalama ${s.avg}` : ''}</div>
    </div>
  `).join('');
  wrap.querySelectorAll('.rp-family-card').forEach(card => card.addEventListener('click', () => { roleplayState.selectedSection = card.dataset.section; renderScenarioCards(); }));
  $('rpHistoryBtn').addEventListener('click', renderPracticeHistory);
}

// ─── Aşama 2: bölümün senaryo kartları ──────────────────────────────────────
function renderScenarioCards() {
  roleplayState.view = 'scenarios';
  const wrap = $('roleplayCards');
  const sec = roleplayState.sections.find(s => s.key === roleplayState.selectedSection);
  const list = roleplayState.scenarios.filter(s => s.section === roleplayState.selectedSection);
  $('roleplayRateNote').textContent = 'Senaryoyu seçin, "Detay" ile kitap sayfasını ve beklenen adımları okuyun, sonra pratiğe başlayın. Görüşme sırasında paneldeki "📋 Senaryo" ile detayları yeniden açabilirsiniz.';
  wrap.className = 'rp-cards';
  const hasObjection = list.some(p => p.supports_objection_start);
  wrap.innerHTML = `
    <button class="rp-back-btn" id="rpBackToFamilies">← Bölümlere Dön</button>
    <div class="rp-difficulty-heading">${RP_SECTION_ICON[sec?.key] || ''} ${esc(sec?.label || '')}</div>
    ${hasObjection ? `<div class="rp-start-mode"><span>Başlangıç:</span><span class="rp-seg">
      <button type="button" data-mode="itiraz" class="${roleplayState.startMode === 'itiraz' ? 'on' : ''}">⚡ İtirazdan başla</button>
      <button type="button" data-mode="giris" class="${roleplayState.startMode === 'giris' ? 'on' : ''}">🗣️ Girişten başla</button>
    </span><span class="rp-start-note"></span></div>` : ''}
  ` + list.map(p => `
    <div class="rp-card" data-persona-id="${p.id}">
      <div class="rp-card-head"><div class="rp-card-badge">${esc(p.book_ref)}</div>${rpScoreBadge(p.stats)}${rpTrend(p.stats?.trend)}</div>
      <div class="rp-card-title">${esc(p.title)}</div>
      <div class="rp-card-desc">“${esc(p.objection)}”<br><span class="rp-muted">${p.stats?.attempts ? `${p.stats.attempts} deneme · son 3 ort. ${p.stats.avg3}` : 'Henüz denenmedi'}</span></div>
      <a href="#" class="rp-card-detail-link" data-persona-id="${p.id}">📋 Detay: kitap sayfası ve adımlar</a>
      <button class="btn-start rp-card-btn" data-persona-id="${p.id}">🎙️ Pratiğe Başla</button>
      <div class="rp-card-status" id="rpStatus-${p.id}"></div>
    </div>
  `).join('');
  $('rpBackToFamilies').addEventListener('click', () => { roleplayState.selectedSection = null; renderSectionCards(); });
  wrap.querySelectorAll('.rp-card-btn').forEach(btn => btn.addEventListener('click', () => onRoleplayButtonClick(btn.dataset.personaId)));
  wrap.querySelectorAll('.rp-card-detail-link').forEach(link => link.addEventListener('click', e => { e.preventDefault(); openBriefingModal(link.dataset.personaId); }));
  wrap.querySelectorAll('.rp-start-mode .rp-seg button').forEach(b => b.addEventListener('click', () => setRoleplayStartMode(b.dataset.mode)));
  if (hasObjection) setRoleplayStartMode(roleplayState.startMode);
}

// ─── Brifing modalı: mülk/durum + kitap sayfası + adım adları + yasaklar ────
// inCall=true: görüşme sırasında (📋 Senaryo) — başlat butonu gösterilmez, görüşme etkilenmez.
function openBriefingModal(personaId, inCall = false) {
  const sc = roleplayState.scenarios.find(p => p.id === personaId);
  if (!sc) return;
  const b = sc.briefing;
  const live = inCall || (roleplayState.activeVapi && roleplayState.activePersonaId === personaId);
  const overlay = document.createElement('div');
  overlay.className = 'rp-briefing-overlay';
  overlay.innerHTML = `
    <div class="rp-briefing-modal rp-briefing-wide">
      <div class="rp-briefing-header">
        <div><div class="rp-briefing-title">${esc(sc.book_ref)} ${esc(sc.title)}</div><div class="rp-briefing-sub">${esc(b.kisi)}</div></div>
        <button class="rp-briefing-close">✕</button>
      </div>
      <div class="rp-briefing-body">
        <div class="rp-briefing-row"><div class="rp-briefing-label">🏠 Mülk</div><div class="rp-briefing-value">${b.mulk.map(x => esc(x)).join('<br>')}</div></div>
        <div class="rp-briefing-row"><div class="rp-briefing-label">💰 Fiyat</div><div class="rp-briefing-value">${esc(b.fiyat)}</div></div>
        <div class="rp-briefing-row"><div class="rp-briefing-label">📖 Durum</div><div class="rp-briefing-value">${esc(b.durum)}</div></div>
        <div class="rp-briefing-row"><div class="rp-briefing-label">⚠️ İtiraz</div><div class="rp-briefing-value">${b.itirazlar.map(x => '• ' + esc(x)).join('<br>')}</div></div>
        <div class="rp-briefing-row rp-briefing-hedef"><div class="rp-briefing-label">🎯 Hedef</div><div class="rp-briefing-value">${esc(b.hedef)}</div></div>
        <div class="rp-briefing-row"><div class="rp-briefing-label">✅ Puanlanan adımlar</div><div class="rp-briefing-value">${sc.steps.map(s => `${s.required ? '<b>' : ''}${esc(s.label)}${s.required ? ' (zorunlu)</b>' : ''}`).join('<br>')}</div></div>
        <div class="rp-briefing-row"><div class="rp-briefing-label">🚫 Yasaklar</div><div class="rp-briefing-value">${sc.forbidden.map(f => `${f.severity === 'critical' ? '⛔ ' : f.severity === 'major' ? '⚠️ ' : '• '}${esc(f.label)}`).join('<br>')}</div></div>
        <details class="rp-book"><summary>📕 Kitap sayfası (${esc(sc.book_ref)})</summary><pre>${esc(sc.book_excerpt)}</pre></details>
      </div>
      <div class="rp-briefing-actions">${live ? '<button class="btn-secondary rp-briefing-start">Görüşmeye Dön</button>' : '<button class="btn-start rp-briefing-start">🎙️ Pratiğe Başla</button>'}</div>
    </div>`;
  document.body.appendChild(overlay);
  const close = () => overlay.remove();
  overlay.addEventListener('click', e => { if (e.target === overlay) close(); });
  overlay.querySelector('.rp-briefing-close').addEventListener('click', close);
  overlay.querySelector('.rp-briefing-start').addEventListener('click', () => { close(); if (!live) onRoleplayButtonClick(personaId); });
}

function onRoleplayButtonClick(personaId) {
  if (roleplayState.activeVapi && roleplayState.activePersonaId === personaId) endRoleplay(personaId);
  else if (roleplayState.activeVapi) toast('✗ Önce mevcut pratiği bitirin', 'error');
  else startRoleplay(personaId);
}

async function startRoleplay(personaId) {
  // Çift başlatma koruması — window.vapiSDK.run() her çağrıda yeni Vapi/Daily örneği yaratır (bkz. eski not: KrispSDK duplicated).
  if (roleplayState.isStarting) return;
  roleplayState.isStarting = true;
  const sc = roleplayState.scenarios.find(p => p.id === personaId);
  const btn = document.querySelector(`.rp-card-btn[data-persona-id="${personaId}"]`);
  const status = $('rpStatus-' + personaId);
  btn.disabled = true; btn.textContent = 'Hazırlanıyor...';
  status.textContent = ''; status.className = 'rp-card-status';
  try {
    const startMode = sc.supports_objection_start ? roleplayState.startMode : 'giris';
    const [overridesRes, settingsRes] = await Promise.all([
      fetch('/api/roleplay/assistant-overrides/' + encodeURIComponent(personaId) + '?start=' + startMode),
      fetch('/api/settings'),
    ]);
    const overridesJson = await overridesRes.json();
    if (!overridesJson.success) throw new Error(overridesJson.error || 'Senaryo hazırlanamadı');
    const settingsJson = await settingsRes.json();
    if (!settingsJson.success) throw new Error(settingsJson.error || 'Ayarlar okunamadı');
    const publicKey = settingsJson.data.vapiPublicKey?.value;
    if (!publicKey) throw new Error('Önce Vapi Public Key\'inizi kaydedin (Ayarlarım → Hesap Bağlantıları)');
    const { assistantId, assistantOverrides, start: effectiveStart, firstMessage } = overridesJson.data;
    const itirazdan = effectiveStart === 'itiraz' && !!firstMessage;

    await loadRoleplaySdk();
    // SDK'nın kendi yuvarlak butonu DOM'a eklenir; ona dokunulmaz (gizlemek görüşmeyi bozuyordu).
    const vapi = window.vapiSDK.run({ apiKey: publicKey, assistant: assistantId, assistantOverrides, config: { position: 'bottom-right', size: 'medium', theme: 'dark' } });
    if (!vapi) throw new Error('Vapi SDK başlatılamadı');

    vapi.on('call-end', () => {
      try {
        status.textContent = 'Görüşme bitti — hakem değerlendiriyor…';
        status.className = 'rp-card-status ok';
        resetRoleplayButton(personaId);
        showEvaluatingPanel(sc);
      } catch (e) { console.error('[Roleplay] call-end handler hatası:', e); }
    });
    vapi.on('error', (err) => {
      try { console.error('[Roleplay] Vapi hatası:', err); toast('✗ Görüşme hatası: ' + (err?.message || 'bilinmeyen hata'), 'error'); resetRoleplayButton(personaId); hideTranscriptPanel(); }
      catch (e) { console.error('[Roleplay] error handler hatası:', e); }
    });
    vapi.on('message', (msg) => { try { if (msg?.type === 'transcript') handleTranscriptMessage(msg); } catch (e) { console.error('[Roleplay] message handler hatası:', e); } });

    roleplayState.panelPersonaId = personaId;
    showTranscriptPanel(`${sc.book_ref} ${sc.title}`, 'Bağlanıyor...');
    const call = await vapi.start(assistantId, assistantOverrides);
    if (!call?.id) throw new Error('Görüşme başlatılamadı (call id alınamadı)');

    roleplayState.activeVapi = vapi;
    roleplayState.activePersonaId = personaId;
    roleplayState.pendingEvalCallId = call.id;
    btn.disabled = false; btn.textContent = '🔴 Görüşmeyi Bitir';
    status.textContent = itirazdan ? '🎙️ Görüşme aktif — müşteri itirazını söylüyor, siz karşılayın.' : '🎙️ Görüşme aktif — müşteri masada, konuşmayı siz açın.';
    status.className = 'rp-card-status ok';
    setTranscriptHint(itirazdan
      ? `${sc.briefing.kisi} karşınızda ve itirazla söze giriyor: “${firstMessage}” — doğrudan kitaptaki adımlarla karşılayın.`
      : `Önce siz konuşun. ${sc.briefing.kisi} karşınızda; sunumun ilgili kısmına gelin, itiraz gelecek: “${sc.objection}”`);

    fetch('/api/roleplay/register-call', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ vapiCallId: call.id, personaId }) })
      .catch(err => console.error('[Roleplay] register-call gönderilemedi:', err));
  } catch (err) {
    toast('✗ ' + err.message, 'error');
    resetRoleplayButton(personaId);
    hideTranscriptPanel();
  } finally { roleplayState.isStarting = false; }
}

function endRoleplay(personaId) {
  const vapi = roleplayState.activeVapi;
  if (vapi) vapi.stop();
  const status = $('rpStatus-' + personaId);
  if (status) status.textContent = 'Görüşme sonlandırılıyor...';
  resetRoleplayButton(personaId);
}

function resetRoleplayButton(personaId) {
  roleplayState.activeVapi = null; roleplayState.activePersonaId = null; roleplayState.isStarting = false;
  const btn = document.querySelector(`.rp-card-btn[data-persona-id="${personaId}"]`);
  if (btn) { btn.disabled = false; btn.textContent = '🎙️ Pratiğe Başla'; }
}

// ─── Değerlendirme: "hakem bakıyor" → sonuç kartı (SSE) ─────────────────────
function showEvaluatingPanel(sc) {
  const body = $('roleplayTranscriptBody');
  $('rpTranscriptTitle').textContent = `⏳ Değerlendiriliyor — ${sc.book_ref} ${sc.title}`;
  const div = document.createElement('div');
  div.className = 'rp-eval-wait'; div.id = 'rpEvalWait';
  div.innerHTML = '<div class="drawer-loading">⏳ Hakem transkripti kitapçıkla karşılaştırıyor (10–30 sn)…</div>';
  body.appendChild(div); body.scrollTop = body.scrollHeight;
  $('btnRoleplayEndFromPanel').textContent = 'Kapat';
}

window.onPracticeEvaluating = () => { /* panel zaten "değerlendiriliyor" durumunda */ };
window.onPracticeEvaluated = (data) => {
  const wait = $('rpEvalWait'); if (wait) wait.remove();
  const body = $('roleplayTranscriptBody'); if (!body) return;
  const overlay = $('roleplayTranscriptOverlay'); if (overlay && overlay.style.display === 'none') overlay.style.display = 'flex';
  const card = document.createElement('div'); card.className = 'rp-result';
  if (data.status !== 'scored') {
    const reason = { objection_not_triggered: 'Müşteri itirazı dile getirmeden görüşme bitti; puanlanmadı.', too_short: 'Görüşme çok kısa; puanlanmadı.', empty_transcript: 'Görüşme metni alınamadı.' }[data.invalid_reason] || data.error || 'Değerlendirme yapılamadı.';
    card.innerHTML = `<div class="rp-result-head"><b>Geçersiz oturum</b></div><div class="rp-muted">${esc(reason)} Tekrar deneyin.</div>`;
  } else {
    card.innerHTML = renderResultCard(data.evaluation, data.scenario);
  }
  body.appendChild(card); body.scrollTop = card.offsetTop;
  $('rpTranscriptTitle').textContent = `📊 Sonuç — ${data.scenario ? data.scenario.book_ref + ' ' + data.scenario.title : ''}`;
  loadRoleplayTab();
};

function renderResultCard(ev, sc) {
  const j = ev.judge_output || {}; const det = ev.deterministic || {};
  const steps = (sc.steps || []).map(st => {
    const s = (ev.step_scores || {})[st.key] ?? 0; const js = (j.steps || []).find(x => x.key === st.key) || {};
    const ev0 = (js.evidence || [])[0];
    const icon = s === 2 ? '✔' : s === 1 ? '◐' : '✘';
    return `<div class="rp-step rp-step-${s}"><span class="rp-step-icon">${icon}</span><span class="rp-step-lbl">${esc(st.label)} <small>(${s}/2)</small>${st.required && s === 0 ? ' <b class="rp-req">ZORUNLU</b>' : ''}</span>
      <span class="rp-step-note">${ev0 ? `“${esc(ev0.quote)}” (${ev0.turn}. tur)` : esc(js.note || '')}</span></div>`;
  }).join('');
  const hits = ev.forbidden_hits || [];
  const pen = hits.map(h => `<div class="rp-pen">⚠ ${esc((sc.forbidden || []).find(f => f.key === h.key)?.label || h.key)}${h.quote ? `: “${esc(h.quote)}”` : ''}${h.turn ? ` (${h.turn}. tur)` : ''}</div>`).join('')
    + (j.order_violations || []).map(o => `<div class="rp-pen">⚠ Sıra: ${esc(o.detail || o.rule)} (−5)</div>`).join('');
  const fix = j.top_fix ? `<div class="rp-fix"><b>Bir sonraki pratikte tek hedef:</b> ${esc((sc.steps || []).find(s => s.key === j.top_fix.step)?.label || j.top_fix.step)}<br><span class="rp-muted">Kitap: “${esc(j.top_fix.book_quote)}”</span><br>Örnek: “${esc(j.top_fix.example_tr)}”</div>` : '';
  const cls = ev.passed ? 'pass' : 'fail';
  return `<div class="rp-result-head ${cls}"><span class="rp-result-score">${Math.round(ev.score)} / 100</span><span class="rp-badge ${ev.passed ? 'rp-badge-pass' : 'rp-badge-fail'}">${ev.passed ? 'Geçti' : 'Geçmedi'}</span>${det.cap ? '<span class="rp-badge rp-badge-fail">⛔ kritik yasak</span>' : ''}</div>
    ${det.missingRequired?.length ? `<div class="rp-pen">Zorunlu adım atlandı: ${det.missingRequired.map(k => esc((sc.steps || []).find(s => s.key === k)?.label || k)).join(', ')}</div>` : ''}
    <div class="rp-steps">${steps}</div>${pen}
    ${j.summary_tr ? `<div class="rp-summary">${esc(j.summary_tr)}</div>` : ''}
    ${j.best_moment ? `<div class="rp-muted">En iyi an: “${esc(j.best_moment.quote)}” (${j.best_moment.turn}. tur)</div>` : ''}
    ${fix}`;
}

// ─── Pratik Geçmişim ─────────────────────────────────────────────────────────
async function renderPracticeHistory() {
  roleplayState.view = 'history';
  const wrap = $('roleplayCards');
  wrap.className = 'rp-cards'; wrap.innerHTML = '<div class="drawer-loading">⏳ Yükleniyor...</div>';
  try {
    const j = await (await fetch('/api/practice/history')).json();
    if (!j.success) throw new Error(j.error);
    const d = j.data; const o = d.overall || {};
    wrap.innerHTML = `
      <button class="rp-back-btn" id="rpBackToFamilies">← Bölümlere Dön</button>
      <div class="rp-history">
        <div class="rp-overall"><div><div class="rp-overall-lbl">Genel uyum</div><div class="rp-overall-val">${o.compliance != null ? o.compliance + '%' : '—'}</div></div><div><div class="rp-overall-lbl">Kapsama</div><div class="rp-overall-val">${o.coverage} / ${o.total}</div></div><div><div class="rp-overall-lbl">Toplam pratik</div><div class="rp-overall-val">${d.items.length}</div></div></div>
        ${d.weak.length ? `<div class="rp-weak"><b>En zayıf adımlarım:</b> ${d.weak.map(w => `${esc(w.scenario)} → ${esc(w.step)} (${w.zeros}/${w.n})`).join(' · ')}</div>` : ''}
        <table class="rp-table"><thead><tr><th>Tarih</th><th>Senaryo</th><th>Puan</th><th>Durum</th><th>Süre</th><th>Hakem notu</th></tr></thead><tbody>
        ${d.items.map(it => `<tr class="rp-hist-row" data-call="${esc(it.vapi_call_id)}"><td>${new Date(it.created_at).toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</td><td>${esc(it.scenario)}</td><td><b>${it.score != null ? Math.round(it.score) : '—'}</b></td><td>${it.status === 'scored' ? (it.passed ? '<span class="rp-badge rp-badge-pass">Geçti</span>' : '<span class="rp-badge rp-badge-fail">Geçmedi</span>') : '<span class="rp-badge rp-badge-none">' + esc(it.invalid_reason || it.status) + '</span>'}</td><td>${it.duration_sec ? Math.round(it.duration_sec / 60) + ' dk' : '—'}</td><td class="rp-muted">${esc(it.summary || '')}</td></tr>`).join('') || '<tr><td colspan="6" class="rp-muted">Henüz pratik yok.</td></tr>'}
        </tbody></table></div>`;
    $('rpBackToFamilies').addEventListener('click', () => { roleplayState.selectedSection = null; renderSectionCards(); });
    wrap.querySelectorAll('.rp-hist-row').forEach(tr => tr.addEventListener('click', () => openEvaluationDetail(tr.dataset.call)));
  } catch (err) { wrap.innerHTML = `<div class="drawer-error">✗ ${err.message}</div>`; }
}

async function openEvaluationDetail(vapiCallId) {
  try {
    const j = await (await fetch('/api/practice/evaluations/' + encodeURIComponent(vapiCallId))).json();
    if (!j.success) throw new Error(j.error);
    const { evaluation, scenario, transcript } = j.data;
    roleplayState.panelPersonaId = scenario.id;
    showTranscriptPanel(`${scenario.book_ref} ${scenario.title}`, '');
    const body = $('roleplayTranscriptBody'); body.innerHTML = '';
    transcript.forEach(t => appendTranscriptLine(t.role, t.text, false));
    const card = document.createElement('div'); card.className = 'rp-result';
    card.innerHTML = evaluation.status === 'scored' ? renderResultCard(evaluation, scenario) : `<div class="rp-muted">Geçersiz oturum: ${esc(evaluation.invalid_reason || evaluation.status)}</div>`;
    body.appendChild(card);
    $('btnRoleplayEndFromPanel').textContent = 'Kapat';
  } catch (err) { toast('✗ ' + err.message, 'error'); }
}

// ─── Canlı transkript paneli ─────────────────────────────────────────────────
let rpPartialLineEl = null, rpPartialRole = null;
function setTranscriptHint(text) {
  const body = $('roleplayTranscriptBody'); if (!body) return;
  let hint = body.querySelector('.rp-transcript-hint');
  if (!hint) { hint = document.createElement('div'); hint.className = 'rp-transcript-hint'; body.appendChild(hint); }
  hint.textContent = text;
}
function showTranscriptPanel(label, hint) {
  const overlay = $('roleplayTranscriptOverlay'); const body = $('roleplayTranscriptBody');
  $('rpTranscriptTitle').textContent = '🎙️ Canlı Görüşme — ' + label;
  $('btnRoleplayEndFromPanel').textContent = '🔴 Görüşmeyi Bitir';
  body.innerHTML = ''; rpPartialLineEl = null; rpPartialRole = null;
  if (hint) setTranscriptHint(hint);
  overlay.style.display = 'flex';
}
function hideTranscriptPanel() {
  const overlay = $('roleplayTranscriptOverlay'); if (overlay) overlay.style.display = 'none';
  rpPartialLineEl = null; rpPartialRole = null;
}
function handleTranscriptMessage(msg) {
  const body = $('roleplayTranscriptBody'); if (!body || !msg.role || !msg.transcript) return;
  if (msg.transcriptType === 'partial') {
    if (!rpPartialLineEl || rpPartialRole !== msg.role) { rpPartialLineEl = appendTranscriptLine(msg.role, msg.transcript, true); rpPartialRole = msg.role; }
    else rpPartialLineEl.querySelector('.rp-transcript-bubble').textContent = msg.transcript;
  } else if (msg.transcriptType === 'final') {
    if (rpPartialLineEl && rpPartialRole === msg.role) { const b = rpPartialLineEl.querySelector('.rp-transcript-bubble'); b.textContent = msg.transcript; b.classList.remove('partial'); }
    else appendTranscriptLine(msg.role, msg.transcript, false);
    rpPartialLineEl = null; rpPartialRole = null;
  }
  body.scrollTop = body.scrollHeight;
}
function appendTranscriptLine(role, text, isPartial) {
  const body = $('roleplayTranscriptBody');
  const hint = body.querySelector('.rp-transcript-hint'); if (hint) hint.remove();
  const line = document.createElement('div');
  line.className = 'rp-transcript-line ' + (role === 'user' ? 'user' : 'assistant');
  line.innerHTML = '<span class="rp-transcript-speaker">' + (role === 'user' ? 'Siz' : 'Müşteri') + '</span><span class="rp-transcript-bubble' + (isPartial ? ' partial' : '') + '">' + esc(text) + '</span>';
  body.appendChild(line);
  return line;
}

document.addEventListener('DOMContentLoaded', () => {
  const endBtn = $('btnRoleplayEndFromPanel');
  if (endBtn) endBtn.addEventListener('click', () => {
    if (roleplayState.activePersonaId) endRoleplay(roleplayState.activePersonaId);
    else hideTranscriptPanel();
  });
  // Görüşme sırasında (veya sonuç/geçmiş panelinde) senaryo detaylarını aç — görüşmeyi etkilemez.
  const infoBtn = $('btnRoleplayScenarioInfo');
  if (infoBtn) infoBtn.addEventListener('click', () => {
    const id = roleplayState.activePersonaId || roleplayState.panelPersonaId;
    if (!id) { toast('Açık bir senaryo yok', 'error'); return; }
    if (!roleplayState.scenarios.length) { toast('Senaryolar henüz yüklenmedi', 'error'); return; }
    openBriefingModal(id, true);
  });
});
