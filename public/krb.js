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
      : `<a class="krb-badge warn" href="/krb-admin" style="text-decoration:none">○ Fizbot bağlı değil — bağlan</a>`;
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
      if (e.code === 'not_connected' || e.code === 'token_expired') msg(e.message + ' — bağlantı için /krb-admin sayfasını kullan.', 'err');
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

  // ─── Emsaller ─────────────────────────────────────────────────────────────
  const KIND = { active: ['Aktif', '#1d4ed8'], passive: ['Pasif', '#f59e0b'], sold: ['Satıldı', '#16a34a'] };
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
    if (!S.comps.length) { wrap.innerHTML = '<div class="krb-empty">Bu alanda havuzda emsal yok. "Emsalleri getir (Fizbot)" ile çek.</div>'; return; }
    const sorted = [...S.comps].sort((a, b) => a.distance_m - b.distance_m);
    wrap.innerHTML = `<div class="krb-card"><h3>Emsaller (${S.comps.length})</h3>
      <div class="td-sub" style="margin-bottom:8px">Fiyat oranı: Fizbot'un benzerlerine göre pahalılık yorumu (− ucuz, + pahalı). Sıra: benzerleri arasında fiyat sırası. Gün: piyasada kaldığı gün. Detay sütunu "hızlı" olanlar yalnızca özet bilgiyle geldi.</div>
      <table class="krb-table"><thead><tr><th>Tür</th><th>Kaynak</th><th>Mahalle</th><th class="num">Net / Brüt m²</th><th>Oda</th><th>Kat</th><th class="num">Yaş</th><th class="num">Fiyat (₺)</th><th class="num">₺/m²</th><th class="num">Fiyat oranı</th><th class="num">Sıra</th><th class="num">Gün</th><th>Tarih</th><th class="num">Mesafe</th><th>Detay</th><th></th></tr></thead>
      <tbody>${sorted.map(c => { const m2 = c.net_m2 || c.brut_m2; const tl = m2 ? Math.round(c.price / m2) : null;
        const pr = c.fz_pricing_ratio_pct != null ? `<span title="${esc(c.fz_pricing_ratio || '')}" style="color:${c.fz_pricing_ratio_pct > 0.05 ? '#b45309' : c.fz_pricing_ratio_pct < -0.05 ? '#15803d' : 'inherit'}">${c.fz_pricing_ratio_pct > 0 ? '+' : ''}${Math.round(c.fz_pricing_ratio_pct * 100)}%</span>` : '–';
        return `<tr>
        <td><span class="krb-kind ${c.kind}">${KIND[c.kind][0]}</span></td><td>${esc((c.portal || '').replace(' TR', ''))}</td><td>${esc(c.mahalle || '')}</td>
        <td class="num">${fmt(c.net_m2)} / ${fmt(c.brut_m2)}</td><td>${esc(c.oda || '')}</td><td>${esc(c.kat || '')}${c.toplam_kat ? '/' + c.toplam_kat : ''}</td>
        <td class="num">${c.bina_yasi ?? ''}</td><td class="num">${fmt(c.price)}</td><td class="num">${fmt(tl)}</td>
        <td class="num">${pr}</td><td class="num">${c.fz_similars_position ?? '–'}</td><td class="num">${c.days_on_market ?? '–'}</td><td>${(c.price_date || '').slice(0, 10)}</td>
        <td class="num">${fmt(c.distance_m)} m</td><td>${c.detail_level === 'full' ? 'tam' : 'hızlı'}</td><td>${c.source_url ? `<a href="${c.source_url}" target="_blank" rel="noopener">aç</a>` : ''}</td></tr>`; }).join('')}</tbody></table></div>`;
  }
})();
