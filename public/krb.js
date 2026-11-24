// KRB (Karşılaştırmalı Rayiç Bedel) sekmesi — konu mülk listesi, harita (Leaflet + OSM) üzerinde
// pin ve emsal alanı çizimi (Leaflet.draw), Fizbot'tan emsal getirme (SSE ilerleme), havuz tablosu.
// Tasarım: docs/KRB_FAZ1_TEKNIK_TASARIM.md §7, §12. Motor (puanlama/değer) bir sonraki adımda.
(function () {
  const root = () => document.getElementById('krbRoot');
  const S = { subjects: [], subject: null, map: null, marker: null, drawn: null, circle: null, compLayer: null, comps: [], fizbot: null, busy: false };
  const fmt = n => (n == null ? '–' : Number(n).toLocaleString('tr-TR'));
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  async function api(path, opts) {
    const r = await fetch(path, Object.assign({ headers: { 'Content-Type': 'application/json' } }, opts || {}));
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.success) { const e = new Error(j.error || ('HTTP ' + r.status)); e.code = j.code; throw e; }
    return j.data;
  }

  // ─── Liste ────────────────────────────────────────────────────────────────
  window.loadKrbTab = async function () {
    if (S.subject) return; // editör açıkken sekmeye dönünce listeye düşme
    root().innerHTML = '<div class="drawer-loading">⏳ Yükleniyor...</div>';
    try { [S.subjects, S.fizbot] = await Promise.all([api('/api/krb/subjects'), api('/api/krb/fizbot/status').catch(() => null)]); }
    catch (e) { root().innerHTML = `<div class="krb-empty">Yüklenemedi: ${esc(e.message)}</div>`; return; }
    renderList();
  };

  function fizbotBadge() {
    const f = S.fizbot;
    if (!f) return '';
    return f.connected
      ? `<span class="krb-badge ok">● Fizbot bağlı · ${esc(f.label || '')} · bugün ${f.dailyFetches || 0}/${f.dailyLimit}</span>`
      : `<a class="krb-badge warn" href="/settings" style="text-decoration:none">○ Fizbot bağlı değil — Ayarlarım'dan bağlan</a>`;
  }

  function renderList() {
    const rows = S.subjects.map(s => `<tr class="clickable" data-id="${s.id}">
      <td>${esc(s.title || '(başlıksız)')}</td><td>${esc([s.ilce, s.mahalle].filter(Boolean).join(' / '))}</td>
      <td class="num">${fmt(s.net_m2)}</td><td>${esc(s.oda || '')}</td><td class="num">${s.report_count || 0}</td>
      <td>${new Date(s.updated_at).toLocaleDateString('tr-TR')}</td></tr>`).join('');
    root().innerHTML = `
      <div class="krb-head"><div><h2>KRB Değerleme</h2><span class="td-sub">Emsal karşılaştırmayla rayiç bedel — konu mülkü gir, alanı haritada çiz, emsalleri getir.</span></div>
        <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">${fizbotBadge()}<button class="krb-btn" id="krbNew">+ Yeni KRB</button></div></div>
      ${S.subjects.length ? `<table class="krb-table"><thead><tr><th>Başlık</th><th>İlçe / Mahalle</th><th class="num">Net m²</th><th>Oda</th><th class="num">Rapor</th><th>Güncelleme</th></tr></thead><tbody>${rows}</tbody></table>`
        : '<div class="krb-empty">Henüz KRB yok. "Yeni KRB" ile başla.</div>'}`;
    root().querySelector('#krbNew').onclick = () => openEditor(null);
    root().querySelectorAll('tr.clickable').forEach(tr => tr.onclick = () => openEditor(tr.dataset.id));
  }

  // ─── Editör ───────────────────────────────────────────────────────────────
  const FIELDS = ['title', 'adres', 'ilce', 'mahalle', 'net_m2', 'brut_m2', 'oda', 'kat', 'toplam_kat', 'bina_yasi', 'cephe', 'asansor', 'otopark', 'site', 'durum', 'isitma', 'notlar'];

  async function openEditor(id) {
    S.subject = id ? await api('/api/krb/subjects/' + id) : { lat: null, lng: null, search_area: null };
    S.comps = [];
    const s = S.subject;
    const sel = (name, opts) => `<select name="${name}">${opts.map(([v, l]) => `<option value="${v}" ${String(s[name] ?? '') === v ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
    const yn = name => sel(name, [['', '—'], ['true', 'Var'], ['false', 'Yok']]);
    const inp = (name, label, type = 'text', extra = '') => `<div><label>${label}</label><input name="${name}" type="${type}" value="${esc(s[name] ?? '')}" ${extra}></div>`;
    root().innerHTML = `
      <div class="krb-head"><div><h2>${id ? esc(s.title || 'KRB') : 'Yeni KRB'}</h2><span class="td-sub">Haritada konumu işaretle, emsal alanını çiz, mülk bilgilerini gir.</span></div>
        <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">${fizbotBadge()}<button class="krb-btn ghost" id="krbBack">← Listeye dön</button></div></div>
      <div class="krb-steps" id="krbSteps">
        <span data-step="pin">1. Haritada konumu işaretle</span>
        <span data-step="area">2. Emsal alanını çiz (isteğe bağlı, yoksa 600 m)</span>
        <span data-step="m2">3. Net m² gir</span>
        <span data-step="fetch">4. Emsalleri getir</span>
      </div>
      <div class="krb-editor">
        <div class="krb-card">
          <h3>Konu mülk <span class="krb-req-note">* zorunlu</span></h3>
          <div class="krb-form">
            ${inp('title', 'Başlık', 'text', 'placeholder="Etiler 3+1 — Ahmet Bey"').replace('<div>', '<div class="full">')}
            ${inp('adres', 'Adres / site', 'text', 'placeholder="Mahalle, sokak, apartman"').replace('<div>', '<div class="full">')}
            ${inp('ilce', 'İlçe')}${inp('mahalle', 'Mahalle')}
            ${inp('net_m2', 'Net m² *', 'number', 'min="15" max="2000" required')}${inp('brut_m2', 'Brüt m²', 'number', 'min="15" max="3000"')}
            ${inp('oda', 'Oda', 'text', 'placeholder="3+1"')}${inp('kat', 'Kat', 'text', 'placeholder="4, bahçe, giriş…"')}
            ${inp('toplam_kat', 'Toplam kat', 'number')}${inp('bina_yasi', 'Bina yaşı', 'number', 'min="0"')}
            <div><label>Cephe</label>${sel('cephe', [['', '—'], ['güney', 'Güney'], ['kuzey', 'Kuzey'], ['doğu', 'Doğu'], ['batı', 'Batı'], ['köşe', 'Köşe']])}</div>
            <div><label>Durum</label>${sel('durum', [['', '—'], ['sifir', 'Sıfır'], ['yenilenmis', 'Yenilenmiş'], ['iyi', 'İyi'], ['eski', 'Eski']])}</div>
            <div><label>Asansör</label>${yn('asansor')}</div><div><label>Otopark</label>${yn('otopark')}</div>
            <div><label>Site içi</label>${yn('site')}</div>
            <div><label>Isıtma</label>${sel('isitma', [['', '—'], ['kombi', 'Kombi'], ['merkezi', 'Merkezi'], ['yerden', 'Yerden'], ['klima', 'Klima'], ['soba', 'Soba']])}</div>
            ${inp('notlar', 'Not', 'text').replace('<div>', '<div class="full">')}
          </div>
          <div class="krb-actions">
            <button class="krb-btn ghost" id="krbSave">Kaydet</button>
            <button class="krb-btn" id="krbFetch">Emsalleri getir (Fizbot)</button>
            <button class="krb-btn ghost" id="krbPool">Havuzdan yükle</button>
          </div>
          <div class="krb-progress" id="krbProgress"><div class="krb-progress-bar"><i id="krbProgressBar"></i></div><div class="krb-progress-txt" id="krbProgressTxt"></div></div>
          <div class="krb-msg" id="krbMsg"></div>
        </div>
        <div class="krb-card">
          <h3>Konum ve emsal alanı</h3>
          <div class="krb-search"><input id="krbAddrQ" placeholder="Adres ara (ör. Nisbetiye Mahallesi Etiler)"><button class="krb-btn ghost" id="krbAddrBtn">Ara</button></div>
          <ul class="krb-search-results" id="krbAddrRes" style="display:none"></ul>
          <div class="krb-map" id="krbMap"></div>
          <div class="krb-map-hint">Haritaya tıklayarak konumu işaretle (sürüklenebilir). Sağ üstteki araçlarla emsal alanını çokgen ya da dikdörtgen olarak çiz; çizim yoksa 600 m yarıçap kullanılır.</div>
          <div class="krb-legend"><span><i class="krb-dot" style="background:#1d4ed8"></i>Aktif ilan</span><span><i class="krb-dot" style="background:#f59e0b"></i>Yayından kalkmış</span><span><i class="krb-dot" style="background:#16a34a"></i>Satılmış</span><span><i class="krb-dot" style="background:#dc2626"></i>Konu mülk</span></div>
        </div>
      </div>
      <div class="krb-comp-wrap" id="krbComps"></div>`;
    root().querySelector('#krbBack').onclick = () => { S.subject = null; S.map = null; loadKrbTab(); };
    root().querySelector('#krbSave').onclick = save;
    root().querySelector('#krbFetch').onclick = fetchFromFizbot;
    root().querySelector('#krbPool').onclick = loadPool;
    root().querySelector('#krbAddrBtn').onclick = searchAddress;
    root().querySelector('#krbAddrQ').onkeydown = e => { if (e.key === 'Enter') searchAddress(); };
    root().querySelector('.krb-form').addEventListener('input', updateSteps);
    initMap();
    updateSteps();
    if (id) loadPool();
  }

  // Adım rehberi: hangi zorunlu bilgi eksik, hangi adım tamam — buton basılınca da aynı metinle uyarır.
  function missingInfo() {
    const miss = [];
    if (!S.marker) miss.push('haritada konumu işaretle (haritaya tıkla ya da adres ara)');
    const m2 = root().querySelector('.krb-form [name="net_m2"]')?.value;
    if (!m2) miss.push('net m² gir');
    return miss;
  }
  function updateSteps() {
    const st = root().querySelector('#krbSteps'); if (!st) return;
    const m2 = root().querySelector('.krb-form [name="net_m2"]')?.value;
    st.querySelector('[data-step="pin"]').classList.toggle('done', !!S.marker);
    st.querySelector('[data-step="area"]').classList.toggle('done', !!(S.drawn && S.drawn.getLayers().length));
    st.querySelector('[data-step="m2"]').classList.toggle('done', !!m2);
    st.querySelector('[data-step="fetch"]').classList.toggle('done', S.comps.length > 0);
  }

  function msg(text, kind) { const m = root().querySelector('#krbMsg'); m.textContent = text; m.className = 'krb-msg ' + (kind || ''); }
  function setBusy(btnId, busy, label) {
    const b = root().querySelector('#' + btnId); if (!b) return;
    if (busy) { b.dataset.label = b.textContent; b.disabled = true; b.innerHTML = `<span class="krb-spin"></span>${label || b.dataset.label}`; }
    else { b.disabled = false; b.textContent = b.dataset.label || b.textContent; }
  }

  // ─── Harita ───────────────────────────────────────────────────────────────
  function initMap() {
    const s = S.subject;
    const center = s.lat ? [s.lat, s.lng] : [41.04, 29.0];
    const map = L.map('krbMap', { zoomControl: true }).setView(center, s.lat ? 16 : 11);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(map);
    S.map = map;
    S.drawn = new L.FeatureGroup().addTo(map);
    S.compLayer = L.layerGroup().addTo(map);
    const drawControl = new L.Control.Draw({
      position: 'topright',
      draw: { polyline: false, circle: false, circlemarker: false, marker: false,
        polygon: { allowIntersection: false, shapeOptions: { color: '#dc2626', weight: 2, fillOpacity: .08 } },
        rectangle: { shapeOptions: { color: '#dc2626', weight: 2, fillOpacity: .08 } } },
      edit: { featureGroup: S.drawn, remove: true },
    });
    map.addControl(drawControl);
    map.on(L.Draw.Event.CREATED, e => { S.drawn.clearLayers(); S.drawn.addLayer(e.layer); if (S.circle) { map.removeLayer(S.circle); S.circle = null; } updateSteps(); });
    map.on(L.Draw.Event.DELETED, () => { if (!S.drawn.getLayers().length) showCircle(); updateSteps(); });
    // Çizim/düzenleme sırasında harita tıklamaları pin koymasın.
    map.on(L.Draw.Event.DRAWSTART, () => { S.drawing = true; });
    map.on(L.Draw.Event.DRAWSTOP, () => { setTimeout(() => { S.drawing = false; }, 0); });
    map.on(L.Draw.Event.EDITSTART, () => { S.drawing = true; });
    map.on(L.Draw.Event.EDITSTOP, () => { setTimeout(() => { S.drawing = false; }, 0); });
    map.on(L.Draw.Event.DELETESTART, () => { S.drawing = true; });
    map.on(L.Draw.Event.DELETESTOP, () => { setTimeout(() => { S.drawing = false; }, 0); });
    map.on('click', e => { if (S.drawing) return; setPin(e.latlng.lat, e.latlng.lng, true); });
    if (s.lat) setPin(s.lat, s.lng, false);
    if (s.search_area) { const layer = L.geoJSON(s.search_area, { style: { color: '#dc2626', weight: 2, fillOpacity: .08 } }); layer.eachLayer(l => S.drawn.addLayer(l)); }
    else if (s.lat) showCircle();
    setTimeout(() => map.invalidateSize(), 50);
  }
  function showCircle() { if (!S.marker) return; if (S.circle) S.map.removeLayer(S.circle); S.circle = L.circle(S.marker.getLatLng(), { radius: 600, color: '#dc2626', weight: 1, dashArray: '4 4', fillOpacity: .04 }).addTo(S.map); }
  function setPin(lat, lng, reverse) {
    if (!S.marker) {
      S.marker = L.marker([lat, lng], { draggable: true, title: 'Konu mülk' }).addTo(S.map);
      S.marker.on('dragend', () => { if (S.circle) showCircle(); reverseGeocode(S.marker.getLatLng()); });
    } else S.marker.setLatLng([lat, lng]);
    if (!S.drawn.getLayers().length) showCircle();
    if (reverse) reverseGeocode({ lat, lng });
    updateSteps();
  }
  async function reverseGeocode(ll) {
    try {
      const r = await fetch(`https://nominatim.openstreetmap.org/reverse?lat=${ll.lat}&lon=${ll.lng}&format=json&accept-language=tr`);
      const j = await r.json(); const a = j.address || {};
      const f = root().querySelector('.krb-form');
      const ilce = a.town || a.city_district || a.county || a.suburb || ''; const mah = a.neighbourhood || a.quarter || a.suburb || '';
      if (ilce && !f.ilce.value) f.ilce.value = ilce.replace(/ (İlçesi|Belediyesi)$/i, '');
      if (mah && !f.mahalle.value) f.mahalle.value = mah.replace(/ Mahallesi$/i, '');
      if (!f.adres.value && j.display_name) f.adres.value = j.display_name.split(',').slice(0, 3).join(',');
    } catch (_) { /* adres bilgisi isteğe bağlı */ }
  }
  async function searchAddress() {
    const q = root().querySelector('#krbAddrQ').value.trim(); if (!q) return;
    const ul = root().querySelector('#krbAddrRes'); ul.style.display = 'block'; ul.innerHTML = '<li>Aranıyor…</li>';
    try {
      const r = await fetch(`https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(q + ' İstanbul')}&format=json&countrycodes=tr&limit=6&accept-language=tr`);
      const list = await r.json();
      ul.innerHTML = list.length ? list.map(x => `<li data-lat="${x.lat}" data-lon="${x.lon}">${esc(x.display_name)}</li>`).join('') : '<li>Sonuç yok</li>';
      ul.querySelectorAll('li[data-lat]').forEach(li => li.onclick = () => { const lat = +li.dataset.lat, lng = +li.dataset.lon; S.map.setView([lat, lng], 16); setPin(lat, lng, true); ul.style.display = 'none'; });
    } catch (e) { ul.innerHTML = '<li>Arama başarısız</li>'; }
  }
  function drawnPolygon() {
    const layer = S.drawn.getLayers()[0]; if (!layer) return null;
    const gj = layer.toGeoJSON(); return gj.geometry && gj.geometry.type === 'Polygon' ? gj.geometry : null;
  }

  // ─── Kaydet / getir ───────────────────────────────────────────────────────
  function formData() {
    const f = root().querySelector('.krb-form'); const d = {};
    for (const k of FIELDS) { const el = f.querySelector('[name="' + k + '"]'); if (el) d[k] = el.value === '' ? null : el.value; }
    const miss = missingInfo();
    if (miss.length) throw new Error('Eksik bilgi: ' + miss.join(' ve ') + '.');
    const ll = S.marker.getLatLng(); d.lat = ll.lat; d.lng = ll.lng; d.search_area = drawnPolygon();
    return d;
  }
  async function save() {
    msg('', '');
    try {
      const d = formData();
      setBusy('krbSave', true, 'Kaydediliyor');
      const isNew = !S.subject.id;
      S.subject = isNew ? await api('/api/krb/subjects', { method: 'POST', body: JSON.stringify(d) })
                        : await api('/api/krb/subjects/' + S.subject.id, { method: 'PUT', body: JSON.stringify(d) });
      msg('Kaydedildi ✓', 'ok');
      root().querySelector('.krb-head h2').textContent = S.subject.title || 'KRB';
      return true;
    } catch (e) { msg(e.message, 'err'); return false; }
    finally { setBusy('krbSave', false); }
  }
  async function fetchFromFizbot() {
    msg('', '');
    try {
      if (!(await save())) return;
      S.busy = true; setBusy('krbFetch', true, 'Getiriliyor');
      progress('Fizbot\'a bağlanılıyor…', 0, 4);
      const d = await api(`/api/krb/subjects/${S.subject.id}/comparables/fetch`, { method: 'POST', body: '{}' });
      const m = d.summary;
      progress(`Tamamlandı: aktif ${m.searched.active} + pasif ${m.searched.passive} ilan tarandı, alanda ${m.inArea}, kaynak dışı ${m.skippedPortal} atlandı, ${m.upserted} emsal havuza yazıldı.`, 4, 4);
      S.comps = d.comparables; renderComps(); S.fizbot = await api('/api/krb/fizbot/status').catch(() => S.fizbot);
    } catch (e) {
      progress('', 0, 0);
      if (e.code === 'not_connected' || e.code === 'token_expired') msg(e.message + ' — bağlantı için Ayarlarım sayfasını kullan.', 'err');
      else msg(e.message, 'err');
    } finally { S.busy = false; setBusy('krbFetch', false); }
  }
  async function loadPool() {
    if (!S.subject.id) { if (!(await save())) return; }
    try { setBusy('krbPool', true, 'Yükleniyor'); S.comps = await api(`/api/krb/subjects/${S.subject.id}/comparables`); renderComps(); }
    catch (e) { msg(e.message, 'err'); } finally { setBusy('krbPool', false); }
  }
  function progress(text, done, total) {
    const p = root().querySelector('#krbProgress'); if (!p) return;
    p.classList.toggle('on', !!text);
    root().querySelector('#krbProgressBar').style.width = total ? Math.round((done / total) * 100) + '%' : '0';
    root().querySelector('#krbProgressTxt').textContent = text;
  }
  window.onKrbProgress = function (d) { if (S.subject && d.subjectId === S.subject.id && S.busy) progress(d.step + '…', d.done, d.total); };

  // ─── Emsaller + değerleme ───────────────────────────────────────────────────
  // Akış: havuz yüklenir → renderComps haritayı çizer → valuateNow() motoru çağırır (ilk sefer otomatik
  // seçim) → tablo seçim kutuları + sinyal/aykırı rozetleriyle, sağda canlı değerleme kartı.
  const KIND = { active: ['Aktif', '#1d4ed8'], passive: ['Pasif', '#f59e0b'], sold: ['Satıldı', '#16a34a'] };
  const SIG = { passive_fast: 'Hızlı kapandı', passive: 'Pasif', passive_stale: 'Satılamadı?', active: 'Aktif', active_slow: 'Yavaş', active_stale: 'Yorgun', sold: 'Satış' };
  const OUT = { low: 'Aykırı: çok düşük', high: 'Aykırı: çok yüksek', sanity: 'Veri hatası' };
  S.selectedIds = null; S.premium = 0; S.premiumNote = ''; S.val = null;

  function renderComps() {
    S.compLayer.clearLayers();
    const bounds = [];
    for (const c of S.comps) {
      if (c.lat == null) continue;
      const m2 = c.net_m2 || c.brut_m2; const tl = m2 ? Math.round(c.price / m2) : null;
      L.circleMarker([c.lat, c.lng], { radius: 7, color: '#fff', weight: 1, fillColor: KIND[c.kind][1], fillOpacity: .9 })
        .bindPopup(`<b>${KIND[c.kind][0]}</b> · ${esc(c.portal || '')}<br>${fmt(c.net_m2)} net / ${fmt(c.brut_m2)} brüt m² · ${esc(c.oda || '')} · kat ${esc(c.kat || '?')}${c.toplam_kat ? '/' + c.toplam_kat : ''} · ${c.bina_yasi ?? '?'} yaş<br><b>${fmt(c.price)} ₺</b> · ${fmt(tl)} ₺/m² · ${(c.price_date || '').slice(0, 10)}${c.source_url ? `<br><a href="${c.source_url}" target="_blank" rel="noopener">İlanı aç</a>` : ''}`)
        .addTo(S.compLayer);
      bounds.push([c.lat, c.lng]);
    }
    if (S.marker) bounds.push(S.marker.getLatLng());
    if (bounds.length > 1) S.map.fitBounds(bounds, { padding: [30, 30] });
    updateSteps();
    const wrap = root().querySelector('#krbComps');
    if (!S.comps.length) { wrap.innerHTML = '<div class="krb-empty">Bu alanda havuzda emsal yok. "Emsalleri getir (Fizbot)" ile çek.</div>'; S.val = null; return; }
    S.selectedIds = null; // yeni havuz → otomatik seçim
    valuateNow();
  }

  async function valuateNow() {
    const wrap = root().querySelector('#krbComps');
    if (!S.val) wrap.innerHTML = '<div class="drawer-loading">⏳ Değerleme hesaplanıyor…</div>';
    try {
      const d = await api(`/api/krb/subjects/${S.subject.id}/valuate`, { method: 'POST', body: JSON.stringify({ selectedIds: S.selectedIds, premiumPct: S.premium / 100 }) });
      S.val = d.valuation; S.indexAvailable = d.indexAvailable;
      if (!S.selectedIds) S.selectedIds = S.val.comps.filter(c => c.selected).map(c => c.id);
      renderValuation();
    } catch (e) { wrap.innerHTML = `<div class="krb-empty">Değerleme yapılamadı: ${esc(e.message)}</div>`; }
  }

  function renderValuation() {
    const v = S.val, wrap = root().querySelector('#krbComps');
    const byId = Object.fromEntries(v.comps.map(c => [c.id, c]));
    const rows = [...S.comps].map(c => ({ c, e: byId[c.id] })).filter(x => x.e)
      .sort((a, b) => (b.e.selected - a.e.selected) || (b.e.weight - a.e.weight));
    const dropped = S.comps.length - rows.length;
    const pct = x => (x == null ? '–' : (x > 0 ? '+' : '') + Math.round(x * 100) + '%');
    const tableRows = rows.map(({ c, e }) => {
      const tags = [];
      if (e.outlier) tags.push(`<span class="krb-tag out">${OUT[e.outlier]}</span>`);
      tags.push(`<span class="krb-tag ${e.signal.weight >= 0.8 ? 'sig1' : e.signal.weight <= 0.4 ? 'sig0' : ''}" title="${esc(e.signal.note)}">${SIG[e.signal.cls] || e.signal.cls} ×${e.signal.weight}</span>`);
      const adj = e.adjustments.map(a => `${a.name} ${pct(a.pct)}`).join(' · ');
      return `<tr class="${e.selected ? '' : 'off'} ${e.outlier ? 'out' : ''}">
        <td><input type="checkbox" data-id="${c.id}" ${e.selected ? 'checked' : ''}></td>
        <td><span class="krb-kind ${c.kind}">${KIND[c.kind][0]}</span></td>
        <td>${tags.join(' ')}</td>
        <td class="num">${e.score.total}</td>
        <td>${esc(c.mahalle || '')}<div class="krb-adj">${esc((c.portal || '').replace(' TR', ''))} · ${fmt(c.distance_m)} m · ${c.detail_level === 'full' ? 'tam' : 'hızlı'}</div></td>
        <td class="num">${fmt(c.net_m2)} / ${fmt(c.brut_m2)}</td><td>${esc(c.oda || '')}</td><td>${esc(c.kat || '')}${c.toplam_kat ? '/' + c.toplam_kat : ''}</td><td class="num">${c.bina_yasi ?? ''}</td>
        <td class="num">${fmt(c.price)}</td><td class="num">${fmt(e.tlM2)}</td>
        <td class="num"><b>${fmt(e.adjustedTlM2)}</b><div class="krb-adj">${adj || '—'}</div></td>
        <td class="num">${c.days_on_market ?? '–'}</td><td class="num">${c.fz_pricing_ratio_pct != null ? pct(c.fz_pricing_ratio_pct) : '–'}</td>
        <td>${(c.price_date || '').slice(0, 10)}</td>
        <td>${c.source_url ? `<a href="${c.source_url}" target="_blank" rel="noopener">aç</a>` : ''}</td></tr>`;
    }).join('');
    const cc = v.crossChecks.map(x => `<div class="krb-val-row"><span>${esc(x.name)}</span><b>${fmt(x.tlM2 && Math.round(x.tlM2))} ₺/m² ${x.diffPct != null ? `<span style="color:${Math.abs(x.diffPct) > 15 ? '#b45309' : 'var(--txm)'}">(${x.diffPct > 0 ? '+' : ''}${x.diffPct}%)</span>` : ''}</b></div>`).join('');
    wrap.innerHTML = `<div class="krb-val">
      <div class="krb-card"><h3>Emsaller (${S.comps.length})${dropped ? ` <span class="krb-tag">${dropped} tanesi 12 aydan eski, dışarıda</span>` : ''}</h3>
        <div class="td-sub" style="margin-bottom:8px">Kutular seçimi değiştirir, değer anında yeniden hesaplanır. Rozet: yayında kalma süresi × fiyat konumu sinyali (× ağırlık). Düzeltilmiş ₺/m²: tarih (KFE), pazarlık payı ve nitelik düzeltmeleri emsale uygulanmış hali.</div>
        <div style="overflow-x:auto"><table class="krb-table"><thead><tr><th></th><th>Tür</th><th>Sinyal</th><th class="num">Puan</th><th>Mahalle</th><th class="num">Net / Brüt</th><th>Oda</th><th>Kat</th><th class="num">Yaş</th><th class="num">Fiyat</th><th class="num">₺/m²</th><th class="num">Düzeltilmiş ₺/m²</th><th class="num">Gün</th><th class="num">Fizbot</th><th>Tarih</th><th></th></tr></thead>
        <tbody>${tableRows}</tbody></table></div>
        <div class="krb-actions"><button class="krb-btn ghost" id="krbAutoSel">Otomatik seçime dön</button></div>
      </div>
      <div class="krb-card krb-val-card"><h3>Değerleme <span class="krb-conf ${v.confidence}">Güven ${v.confidence}</span></h3>
        <div class="td-sub">Olası değer${v.premiumPct ? ` (şerefiye ${pct(v.premiumPct)} dahil)` : ''}</div>
        <div class="krb-val-big">${v.valueWithPremium ? fmt(v.valueWithPremium) + ' ₺' : '—'}</div>
        <div class="krb-val-range">Aralık ${fmt(v.lowWithPremium)} – ${fmt(v.highWithPremium)} ₺ · ${fmt(v.medianTlM2)} ₺/m² × ${fmt(S.subject.net_m2)} m²</div>
        ${v.listPrice ? `<div class="krb-val-row"><span>Liste fiyatı önerisi · hızlı satış</span><b>${fmt(v.listPrice.fast)} ₺</b></div>
        <div class="krb-val-row"><span>· piyasa</span><b>${fmt(v.listPrice.market)} ₺</b></div>
        <div class="krb-val-row"><span>· iddialı</span><b>${fmt(v.listPrice.ambitious)} ₺</b></div>` : ''}
        <div class="krb-val-row"><span>Seçili emsal</span><b>${v.selectedCount} (${v.passiveOrSoldCount} pasif/satış)</b></div>
        <div class="krb-val-row"><span>Tarih düzeltmesi</span><b>${S.indexAvailable ? 'TCMB KFE İstanbul' : 'endeks yok'}</b></div>
        ${cc}
        <div class="krb-prem"><label>Şerefiye %</label><input type="number" id="krbPrem" step="1" min="-30" max="30" value="${S.premium}"><textarea id="krbPremNote" placeholder="Gerekçe (rapora yazılır)">${esc(S.premiumNote)}</textarea></div>
        ${v.confidenceNotes.length ? `<div class="krb-warn">${v.confidenceNotes.map(esc).join(' · ')}</div>` : ''}
        ${v.warnings.length ? `<div class="krb-warn">${v.warnings.map(esc).join(' · ')}</div>` : ''}
        <div class="krb-actions"><button class="krb-btn" id="krbReport">Rapor oluştur</button></div>
        <div id="krbReportOut" class="krb-msg"></div>
        <div id="krbReportList" style="margin-top:10px"></div>
      </div></div>`;
    wrap.querySelectorAll('input[type=checkbox][data-id]').forEach(cb => cb.onchange = () => {
      const set = new Set(S.selectedIds || []); cb.checked ? set.add(cb.dataset.id) : set.delete(cb.dataset.id); S.selectedIds = [...set]; valuateNow();
    });
    wrap.querySelector('#krbAutoSel').onclick = () => { S.selectedIds = null; valuateNow(); };
    const prem = wrap.querySelector('#krbPrem'); prem.onchange = () => { S.premium = Number(prem.value) || 0; valuateNow(); };
    wrap.querySelector('#krbPremNote').onchange = e => { S.premiumNote = e.target.value; };
    wrap.querySelector('#krbReport').onclick = createReport;
    loadReportList();
  }

  async function createReport() {
    const out = root().querySelector('#krbReportOut'); out.className = 'krb-msg';
    try {
      setBusy('krbReport', true, 'Rapor hazırlanıyor');
      const d = await api(`/api/krb/subjects/${S.subject.id}/reports`, { method: 'POST', body: JSON.stringify({ selectedIds: S.selectedIds, premiumPct: S.premium / 100, premiumNote: S.premiumNote }) });
      out.className = 'krb-msg ok';
      out.innerHTML = `Rapor v${d.version} kaydedildi. <a href="${d.viewUrl}" target="_blank" rel="noopener">Raporu aç</a> · <a href="/api/krb/reports/${d.id}/pdf">PDF indir</a> · paylaşım linki 90 gün geçerli.`;
      window.open(d.viewUrl, '_blank');
      loadReportList();
    } catch (e) { out.className = 'krb-msg err'; out.textContent = e.message; }
    finally { setBusy('krbReport', false); }
  }
  async function loadReportList() {
    const el = root().querySelector('#krbReportList'); if (!el) return;
    try {
      const list = await api('/api/krb/reports?subjectId=' + S.subject.id);
      el.innerHTML = list.length ? `<div class="td-sub" style="margin-bottom:4px">Önceki raporlar</div>` + list.map(r => `<div class="krb-val-row"><span>v${r.version} · ${new Date(r.created_at).toLocaleDateString('tr-TR')} · ${esc(r.confidence || '')} · ${r.viewed_count || 0} görüntülenme</span><b>${fmt(Math.round(r.value))} ₺ <a href="/krb/r/${r.share_token}" target="_blank" rel="noopener">aç</a> · <a href="/api/krb/reports/${r.id}/pdf">PDF</a></b></div>`).join('') : '';
    } catch (_) { el.innerHTML = ''; }
  }
})();
