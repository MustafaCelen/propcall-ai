// KRB (Karşılaştırmalı Rayiç Bedel) sekmesi — konu mülk listesi, harita (Leaflet + OSM) üzerinde
// pin ve emsal alanı çizimi (Leaflet.draw), Fizbot'tan emsal getirme (SSE ilerleme), havuz tablosu,
// değerleme ve rapor. Değerleme "Değerleme kabulleri v1.0" motoruyla yapılır (src/krb/kabuller.ts,
// docs/DEGERLEME_KABULLERI_V1.md) — rozet ve uyarı adları belgedeki tablo diliyle birebirdir.
(function () {
  const root = () => document.getElementById('krbRoot');
  const S = {
    subjects: [], subject: null, map: null, marker: null, drawn: null, circle: null, compLayer: null,
    comps: [], fizbot: null, busy: false,
    // Değerleme seçenekleri (POST /valuate gövdesi) + son motor yanıtı.
    secim: 'kural', yontem: 'ortalama', elleSecilen: new Set(), elleCikarilan: new Set(), val: null,
  };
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
  const FIELDS = ['title', 'adres', 'ilce', 'mahalle', 'islem', 'tip', 'net_m2', 'brut_m2', 'oda', 'kat', 'toplam_kat', 'bina_yasi', 'cephe', 'asansor', 'otopark', 'site', 'durum', 'isitma', 'notlar'];

  // "Değerleme kabulleri" §2 alan katsayıları — hazır adlar ve otomatik katsayı tahmini.
  // Motor (kabuller.ts alanKatsayisi) aynı tabloyu uygular; buradaki kopya yalnız ipucu göstermek için.
  const ALAN_ADLARI = ['normal kat', 'zemin', 'bodrum kat', 'çatı katı', 'balkon', 'kış bahçesi', 'teras', 'bodrum dükkan', 'bahçe altı', 'çardak', 'yaz mutfağı', 'otopark', 'dek', 'asma kat', 'bahçe', 'depo', 'havuz'];
  const ALAN_KATSAYILARI = [
    [/kış bahçesi|kis bahcesi/, 0.75],
    [/d[üu]kk[âa]n[ıi]n?\s.*depo|bodrum depo/, 0.25],
    [/havuz/, 0.25],
    [/bahçe alt[ıi]|bahce alti/, 0.50],
    [/bodrum d[üu]kk[âa]n/, 0.50],
    [/teras|çardak|cardak|yaz mutfa[ğg][ıi]|otopark/, 0.50],
    [/dek/, 0.40],
    [/asma/, 0.33],
    [/bahçe|bahce|depo/, 0.30],
  ];
  function alanKatsayisi(ad) {
    const t = String(ad || '').toLocaleLowerCase('tr');
    for (const [re, k] of ALAN_KATSAYILARI) if (re.test(t)) return k;
    return 1; // normal kat, zemin, bodrum kat, çatı katı, balkon
  }
  // Pazarlık payı varsayılanı (§2 tablosu) — ipucu/placeholder için, hesap motorda.
  function varsayilanPazarlikPct(islem, tip) {
    if (islem === 'kiralik') return 10;
    return tip === 'arsa' || tip === 'tarla' ? 20 : 15;
  }

  async function openEditor(id) {
    S.subject = id ? await api('/api/krb/subjects/' + id) : { lat: null, lng: null, search_area: null };
    S.comps = []; S.val = null;
    S.secim = 'kural'; S.yontem = 'ortalama'; S.elleSecilen = new Set(); S.elleCikarilan = new Set();
    const s = S.subject;
    const sel = (name, opts) => `<select name="${name}">${opts.map(([v, l]) => `<option value="${v}" ${String(s[name] ?? '') === v ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
    const yn = name => sel(name, [['', '—'], ['true', 'Var'], ['false', 'Yok']]);
    const inp = (name, label, type = 'text', extra = '') => `<div><label>${label}</label><input name="${name}" type="${type}" value="${esc(s[name] ?? '')}" ${extra}></div>`;
    const pctVal = v => (v == null || v === '' ? '' : Math.round(Number(v) * 100)); // DB oran → form yüzde
    root().innerHTML = `
      <div class="krb-head"><div><h2>${id ? esc(s.title || 'KRB') : 'Yeni KRB'}</h2><span class="td-sub">Haritada konumu işaretle, emsal alanını çiz, mülk bilgilerini gir.</span></div>
        <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">${fizbotBadge()}<button class="krb-btn ghost" id="krbBack">← Listeye dön</button></div></div>
      <div class="krb-steps" id="krbSteps">
        <span data-step="pin">1. Haritada konumu işaretle</span>
        <span data-step="area">2. Emsal alanını çiz (isteğe bağlı, yoksa 600 m)</span>
        <span data-step="m2">3. Alan gir (net m² ya da alan listesi)</span>
        <span data-step="fetch">4. Emsalleri getir</span>
      </div>
      <datalist id="krbAlanAdlari">${ALAN_ADLARI.map(a => `<option value="${a}">`).join('')}</datalist>
      <div class="krb-editor">
        <div class="krb-card">
          <h3>Konu mülk <span class="krb-req-note">* zorunlu</span></h3>
          <div class="krb-form">
            ${inp('title', 'Başlık', 'text', 'placeholder="Etiler 3+1 — Ahmet Bey"').replace('<div>', '<div class="full">')}
            ${inp('adres', 'Adres / site', 'text', 'placeholder="Mahalle, sokak, apartman"').replace('<div>', '<div class="full">')}
            <div><label>İşlem *</label>${sel('islem', [['satilik', 'Satılık'], ['kiralik', 'Kiralık']])}</div>
            <div><label>Mülk tipi *</label>${sel('tip', [['konut', 'Konut'], ['ofis_ticari', 'Ofis / Ticari'], ['bina', 'Bina'], ['otel', 'Otel'], ['arsa', 'Arsa'], ['tarla', 'Tarla']])}</div>
            ${inp('ilce', 'İlçe')}${inp('mahalle', 'Mahalle')}
            ${inp('net_m2', 'Net m² (arsa/tarlada parsel)', 'number', 'min="15" max="2000"')}${inp('brut_m2', 'Brüt m²', 'number', 'min="15" max="3000"')}
            ${inp('oda', 'Oda', 'text', 'placeholder="3+1"')}${inp('kat', 'Kat', 'text', 'placeholder="4, bahçe, giriş…"')}
            ${inp('toplam_kat', 'Bina kat sayısı', 'number')}${inp('bina_yasi', 'Bina yaşı', 'number', 'min="0"')}
            <div><label>Cephe</label>${sel('cephe', [['', '—'], ['güney', 'Güney'], ['kuzey', 'Kuzey'], ['doğu', 'Doğu'], ['batı', 'Batı'], ['köşe', 'Köşe']])}</div>
            <div><label>Yapı durumu</label>${sel('durum', [['', '—'], ['sifir', 'Sıfır / yeni'], ['yenilenmis', 'Yenilenmiş'], ['iyi', 'İyi'], ['eski', 'Yenileme gerekiyor']])}</div>
            <div><label>Asansör</label>${yn('asansor')}</div><div><label>Otopark</label>${yn('otopark')}</div>
            <div><label>Site içi</label>${yn('site')}</div>
            <div><label>Isıtma</label>${sel('isitma', [['', '—'], ['kombi', 'Kombi'], ['merkezi', 'Merkezi'], ['yerden', 'Yerden'], ['klima', 'Klima'], ['soba', 'Soba']])}</div>
            <div class="full">
              <label>Alan listesi (isteğe bağlı — ad + m² + katsayı)</label>
              <div id="krbAlanRows"></div>
              <button type="button" class="krb-btn ghost sm" id="krbAlanAdd">+ Alan ekle</button>
              <div class="krb-hint">Katsayı boş bırakılırsa addan bulunur (balkon 1 · kış bahçesi 0,75 · teras 0,50 · depo 0,30…). Balkon ve teras 1,30 ile çarpılmaz.</div>
            </div>
            <div><label>Düzeltme %</label><input name="duzeltme_pct" type="number" step="1" min="-90" max="90" value="${pctVal(s.duzeltme)}" placeholder="0"></div>
            <div><label>Pazarlık %</label><input name="pazarlik_pct" type="number" step="1" min="-90" max="90" value="${pctVal(s.pazarlik)}" placeholder=""></div>
            <div class="full krb-hint" id="krbOranHint"></div>
            ${inp('notlar', 'Not', 'text').replace('<div>', '<div class="full">')}
          </div>
          <div class="krb-actions">
            <button class="krb-btn ghost" id="krbSave">Kaydet</button>
            <button class="krb-btn" id="krbFetch">Emsalleri getir (Fizbot)</button>
            <button class="krb-btn ghost" id="krbPool">Havuzdan yükle</button>
          </div>
          <div class="krb-hint" id="krbKaynakHint" style="display:none">Fizbot kaynağı şimdilik yalnız <b>satılık daire</b> ilanı çeker; kiralık, arsa ve ticari konular için havuzda uygun emsal yoksa değer üretilemez. Kiralık emsal kaynağı yol haritasında.</div>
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
    root().querySelector('#krbAlanAdd').onclick = () => { addAlanRow(); updateSteps(); };
    root().querySelector('.krb-form').addEventListener('input', () => { updateSteps(); updateOranHint(); });
    (Array.isArray(s.alanlar) ? s.alanlar : []).forEach(addAlanRow);
    initMap();
    updateSteps();
    updateOranHint();
    if (id) loadPool();
  }

  // ─── Alan listesi düzenleyici (§2 katsayı tablosu) ───────────────────────────
  function addAlanRow(data) {
    const wrap = root().querySelector('#krbAlanRows'); if (!wrap) return;
    const row = document.createElement('div');
    row.className = 'krb-alan-row';
    row.innerHTML = `
      <input class="a-ad" list="krbAlanAdlari" placeholder="ör. balkon" value="${esc(data?.ad ?? '')}">
      <input class="a-m2" type="number" min="0.1" max="10000" step="0.1" placeholder="m²" value="${esc(data?.m2 ?? '')}">
      <input class="a-k" type="number" min="0" max="2" step="0.01" placeholder="×${String(alanKatsayisi(data?.ad ?? '')).replace('.', ',')}" value="${esc(data?.katsayi ?? '')}" title="Katsayı — boşsa addan bulunur">
      <button type="button" class="a-del" title="Kaldır">×</button>`;
    row.querySelector('.a-del').onclick = () => { row.remove(); updateSteps(); };
    row.querySelector('.a-ad').addEventListener('input', e => {
      row.querySelector('.a-k').placeholder = '×' + String(alanKatsayisi(e.target.value)).replace('.', ',');
    });
    wrap.appendChild(row);
  }
  function readAlanlar() {
    const list = [];
    root().querySelectorAll('#krbAlanRows .krb-alan-row').forEach(row => {
      const ad = row.querySelector('.a-ad').value.trim();
      const m2 = row.querySelector('.a-m2').value;
      const k = row.querySelector('.a-k').value;
      if (!ad && !m2) return; // tamamen boş satır atlanır
      const kalem = { ad, m2: Number(m2) };
      if (k !== '') kalem.katsayi = Number(k);
      list.push(kalem);
    });
    return list.length ? list : null;
  }
  function updateOranHint() {
    const f = root().querySelector('.krb-form'); if (!f) return;
    const islem = f.querySelector('[name="islem"]').value, tip = f.querySelector('[name="tip"]').value;
    const vars = varsayilanPazarlikPct(islem, tip);
    f.querySelector('[name="pazarlik_pct"]').placeholder = 'vars. ' + vars;
    const hint = root().querySelector('#krbOranHint');
    if (hint) hint.innerHTML = `Pazarlık varsayılanı (boş bırakılırsa): satılık konut/ofis/bina/otel %15 · arsa-tarla %20 · kiralık %10 — bu mülk için <b>%${vars}</b>. `
      + `Düzeltme danışman kararıdır; sık kullanılanlar: bodrum/giriş kat −10 · asansörsüz üst kat −10 · tadilat gerekli −15 · yeni/bakımlı +10 · manzara +10.`;
    const kh = root().querySelector('#krbKaynakHint');
    if (kh) kh.style.display = (islem === 'kiralik' || tip !== 'konut') ? '' : 'none';
  }

  // Adım rehberi: hangi zorunlu bilgi eksik, hangi adım tamam — buton basılınca da aynı metinle uyarır.
  function missingInfo() {
    const miss = [];
    if (!S.marker) miss.push('haritada konumu işaretle (haritaya tıkla ya da adres ara)');
    return miss;
  }
  function alanGirildi() {
    const m2 = root().querySelector('.krb-form [name="net_m2"]')?.value;
    return !!m2 || !!readAlanlar();
  }
  function updateSteps() {
    const st = root().querySelector('#krbSteps'); if (!st) return;
    st.querySelector('[data-step="pin"]').classList.toggle('done', !!S.marker);
    st.querySelector('[data-step="area"]').classList.toggle('done', !!(S.drawn && S.drawn.getLayers().length));
    st.querySelector('[data-step="m2"]').classList.toggle('done', alanGirildi());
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
  // DİKKAT: PUT tüm sütunları yazar — formda görünen her alan her kayıtta gönderilir,
  // yoksa sunucu alanı null'a çevirir (updateSubject davranışı).
  function formData() {
    const f = root().querySelector('.krb-form'); const d = {};
    for (const k of FIELDS) { const el = f.querySelector('[name="' + k + '"]'); if (el) d[k] = el.value === '' ? null : el.value; }
    const miss = missingInfo();
    if (miss.length) throw new Error('Eksik bilgi: ' + miss.join(' ve ') + '.');
    // Yüzde alanları API'ye ORAN olarak gider (-%5 → -0.05); boş = null (pazarlıkta §2 varsayılanı).
    const dz = f.querySelector('[name="duzeltme_pct"]').value;
    const pz = f.querySelector('[name="pazarlik_pct"]').value;
    d.duzeltme = dz === '' ? null : Number(dz) / 100;
    d.pazarlik = pz === '' ? null : Number(pz) / 100;
    d.alanlar = readAlanlar();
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
  // Akış: havuz yüklenir → renderComps haritayı çizer → valuateNow() motoru çağırır (kural seçimi,
  // düz ortalama varsayılan) → tablo "Kural sonucu" rozetleriyle, sağda canlı değerleme kartı.
  // Kutular elle seç/çıkar (motor: elleSecilen her zaman seçili, elleCikarilan her zaman dışarıda).
  const KIND = { active: ['Aktif', '#1d4ed8'], passive: ['Pasif', '#f59e0b'], sold: ['Satıldı', '#16a34a'] };
  // Eleme nedenleri ve uyarılar — "Değerleme kabulleri v1.0" §3–§4 tablo diliyle.
  const NEDEN = {
    'kopya': 'Kopya ilan', 'işlem türü': 'İşlem türü', 'mülk tipi': 'Mülk tipi', 'zemin seviyesi': 'Zemin seviyesi',
    'kat bandı': 'Kat bandı', 'm²': 'm² (konu alanın %50 altı)', 'devren': 'Devren', 'mükerrer': 'Mükerrer',
    'aykırı fiyat': 'Aykırı fiyat', 'eski ilan': 'Eski ilan (365+ gün)', 'mahalle': 'Başka mahalle',
    'benzerlik': 'Benzerlik < %40', 'ilk 12 dışında': 'İlk 12 dışında', 'danışman çıkardı': 'Danışman çıkardı',
    'fiyat/m² yok': 'Fiyat/m² yok',
  };
  const UYARI_IPUCU = {
    'oda': 'Konu ±1 oda dışında', 'mahalle': 'Konunun mahallesinden emsal varken başka mahalle',
    'yaş': 'Yaş grubu ±1 grup dışında', 'yüksek bina': 'Bina konu binadan ≥3 kat yüksek',
    'uç fiyat': 'm² fiyatı medyanın %60–140 aralığı dışında',
  };

  function renderComps() {
    S.compLayer.clearLayers();
    const bounds = [];
    for (const c of S.comps) {
      if (c.lat == null) continue;
      const m2 = c.brut_m2 || c.net_m2; const tl = m2 ? Math.round(c.price / m2) : null;
      L.circleMarker([c.lat, c.lng], { radius: 7, color: '#fff', weight: 1, fillColor: KIND[c.kind][1], fillOpacity: .9 })
        .bindPopup(`<b>${KIND[c.kind][0]}${c.tenure === 'rent' ? ' · Kiralık' : ''}</b> · ${esc(c.portal || '')}<br>${fmt(c.net_m2)} net / ${fmt(c.brut_m2)} brüt m² · ${esc(c.oda || '')} · kat ${esc(c.kat || '?')}${c.toplam_kat ? '/' + c.toplam_kat : ''} · ${c.bina_yasi ?? '?'} yaş<br><b>${fmt(c.price)} ₺${c.tenure === 'rent' ? '/ay' : ''}</b> · ${fmt(tl)} ₺/m² · ${(c.price_date || '').slice(0, 10)}${c.source_url ? `<br><a href="${c.source_url}" target="_blank" rel="noopener">İlanı aç</a>` : ''}`)
        .addTo(S.compLayer);
      bounds.push([c.lat, c.lng]);
    }
    if (S.marker) bounds.push(S.marker.getLatLng());
    if (bounds.length > 1) S.map.fitBounds(bounds, { padding: [30, 30] });
    updateSteps();
    const wrap = root().querySelector('#krbComps');
    if (!S.comps.length) { wrap.innerHTML = '<div class="krb-empty">Bu alanda havuzda emsal yok. "Emsalleri getir (Fizbot)" ile çek.</div>'; S.val = null; return; }
    // Yeni havuz → elle seçimler sıfırlanır, kurallar baştan uygulanır.
    S.elleSecilen = new Set(); S.elleCikarilan = new Set();
    valuateNow();
  }

  async function valuateNow() {
    const wrap = root().querySelector('#krbComps');
    if (!S.val) wrap.innerHTML = '<div class="drawer-loading">⏳ Değerleme hesaplanıyor…</div>';
    try {
      const body = { secim: S.secim, ortalamaYontemi: S.yontem, elleSecilen: [...S.elleSecilen], elleCikarilan: [...S.elleCikarilan] };
      S.val = await api(`/api/krb/subjects/${S.subject.id}/valuate`, { method: 'POST', body: JSON.stringify(body) });
      renderValuation();
    } catch (e) { wrap.innerHTML = `<div class="krb-empty">Değerleme yapılamadı: ${esc(e.message)}</div>`; }
  }

  // Emsal tablosundaki "Kural sonucu" hücresi: seçili / eleme nedeni + uyarılar + bilinmeyenler.
  function kuralSonucuHtml(e) {
    const t = [];
    if (e.sonuc === 'secili') {
      t.push('<span class="krb-tag sec">Seçili</span>');
      if (S.elleSecilen.has(e.id)) t.push('<span class="krb-tag man">danışman seçti</span>');
    } else {
      t.push(`<span class="krb-tag ${e.neden === 'danışman çıkardı' ? 'man' : 'ele'}">${esc(NEDEN[e.neden] || e.neden || 'Elendi')}</span>`);
    }
    for (const u of (e.uyarilar || [])) t.push(`<span class="krb-tag warn" title="${esc(UYARI_IPUCU[u] || '')}">uyarı: ${esc(u)}</span>`);
    for (const b of (e.bilinmeyen || [])) t.push(`<span class="krb-tag">${esc(b)}</span>`);
    return t.join(' ');
  }

  // Hesap alanı nasıl bulundu — sonuç kartındaki döküm metni (§5.4).
  function alanDokumu(konu) {
    if (konu.tip === 'arsa' || konu.tip === 'tarla') return 'parsel alanı';
    const a = konu.alanlar || [];
    if (a.length) {
      const kalemler = a.map(x => `${esc(x.ad)} ${fmt(x.m2)} m² × ${String(x.katsayi ?? alanKatsayisi(x.ad)).replace('.', ',')}`).join(' + ');
      return kalemler + ' — balkon/teras dışındakiler × 1,30';
    }
    if (konu.brut_m2 != null) return `brüt ${fmt(konu.brut_m2)} m² (elle verildi)`;
    if (konu.net_m2 != null) return `net ${fmt(konu.net_m2)} m² × 1,30`;
    return 'alan girilmedi';
  }

  function renderValuation() {
    const D = S.val, v = D.degerleme, konu = D.konu, wrap = root().querySelector('#krbComps');
    const byC = Object.fromEntries((D.comparables || []).map(c => [c.id, c]));
    const benzerModu = D.secenekler.secim === 'benzer12';
    const birimEk = konu.islem === 'kiralik' ? ' ₺/ay' : ' ₺';
    const seciliN = v.emsaller.filter(e => e.sonuc === 'secili').length;
    const listeDisi = (D.comparables || []).length - v.emsaller.length; // fiyat/m² eksik, §1 gereği listeye alınmadı
    // Seçililer üstte; grup içinde motorun verdiği (giriş) sırası korunur.
    const rows = [...v.emsaller].sort((a, b) => (b.sonuc === 'secili' ? 1 : 0) - (a.sonuc === 'secili' ? 1 : 0));

    const tableRows = rows.map(e => {
      const c = byC[e.id] || {};
      const m2 = c.brut_m2 ?? (c.net_m2 != null ? Math.round(c.net_m2 * 1.3) : null); // motorun kullandığı brüt m²
      return `<tr class="${e.sonuc === 'elendi' ? 'off' : ''}">
        <td><input type="checkbox" data-id="${e.id}" ${e.sonuc === 'secili' ? 'checked' : ''} title="Elle seç / çıkar — kurallar bu karara dokunmaz"></td>
        <td>${kuralSonucuHtml(e)}</td>
        <td><span class="krb-kind ${c.kind || ''}">${(KIND[c.kind] || ['?'])[0]}</span>${c.tenure === 'rent' ? ' <span class="krb-tag rent">Kiralık</span>' : ''}${c.devren ? ' <span class="krb-tag ele">devren</span>' : ''}</td>
        <td>${esc(c.mahalle || '')}<div class="krb-adj">${esc((c.portal || '').replace(' TR', ''))} · ${fmt(c.distance_m)} m${c.property_type ? ' · ' + esc(c.property_type) : ''}</div></td>
        <td class="num">${fmt(m2)}</td><td>${esc(c.oda || '')}</td><td>${esc(c.kat ?? '')}${c.toplam_kat ? '/' + c.toplam_kat : ''}</td><td class="num">${c.bina_yasi ?? ''}</td>
        <td class="num">${fmt(c.price)}${c.tenure === 'rent' ? '<span class="krb-adj">/ay</span>' : ''}</td>
        <td class="num"><b>${fmt(Math.round(e.m2Fiyati))}</b></td>
        ${benzerModu ? `<td class="num">${e.benzerlik != null ? '%' + e.benzerlik : '–'}</td>` : ''}
        <td>${(c.price_date || '').slice(0, 10)}</td>
        <td>${/^https?:\/\//i.test(c.source_url || '') ? `<a href="${esc(c.source_url)}" target="_blank" rel="noopener">aç</a>` : ''}</td></tr>`;
    }).join('');

    const cc = (D.crossChecks || []).map(x => `<div class="krb-val-row"><span>${esc(x.name)}</span><b>${x.tlM2 != null ? fmt(Math.round(x.tlM2)) + ' ₺/m²' : '—'}</b></div>`).join('');
    const seg = (id, val, opts) => `<div class="krb-seg" id="${id}">${opts.map(([v2, l]) => `<button type="button" data-v="${v2}" class="${val === v2 ? 'on' : ''}">${l}</button>`).join('')}</div>`;
    const pctTxt = x => (x > 0 ? '+' : '') + String(Math.round(x * 1000) / 10).replace('.', ',');

    wrap.innerHTML = `<div class="krb-val">
      <div class="krb-card"><h3>Emsaller (${v.emsaller.length}${listeDisi ? ` <span class="krb-tag">${listeDisi} ilan fiyat/m² eksik, listeye alınmadı</span>` : ''})</h3>
        <div class="krb-toolbar">
          ${seg('krbSegSecim', D.secenekler.secim, [['kural', 'Kural seçimi'], ['benzer12', 'En benzer 12']])}
          ${seg('krbSegYontem', D.secenekler.ortalamaYontemi, [['ortalama', 'Ortalama'], ['medyan', 'Medyan']])}
          <button class="krb-btn ghost sm" id="krbAutoSel">Otomatik seçime dön</button>
        </div>
        <div class="td-sub" style="margin-bottom:8px">Kural sonucu rozetleri "Değerleme kabulleri v1.0" belgesinin eleme ve uyarı kurallarıdır. Kutuyla elle seç/çıkar — danışman kararına hiçbir kural dokunmaz. ₺/m²: gerçekleşen satışta ÷(1 − pazarlık) uygulanmış emsal m² fiyatı.</div>
        <div style="overflow-x:auto"><table class="krb-table"><thead><tr><th></th><th>Kural sonucu</th><th>Tür</th><th>Mahalle</th><th class="num">Brüt m²</th><th>Oda</th><th>Kat</th><th class="num">Yaş</th><th class="num">Fiyat</th><th class="num">₺/m²</th>${benzerModu ? '<th class="num">Benzerlik</th>' : ''}<th>Tarih</th><th></th></tr></thead>
        <tbody>${tableRows}</tbody></table></div>
      </div>
      <div class="krb-card krb-val-card"><h3>Değerleme</h3>
        <div class="td-sub">${benzerModu ? 'En benzer 12' : 'Kural seçimi'} · ${D.secenekler.ortalamaYontemi === 'medyan' ? 'medyan' : 'düz ortalama'} · ${seciliN} seçili emsal</div>
        <div class="krb-val-big">${v.aralik ? fmt(v.aralik.alt) + ' – ' + fmt(v.aralik.ust) + birimEk : '—'}</div>
        ${v.deger != null ? `<div class="krb-val-range">Hesaplanan değer ${fmt(v.deger)}${birimEk} · tek rakam ${fmt(v.tekRakam)}${birimEk}</div>` : ''}
        ${v.uyarilar.length ? `<div class="krb-warn big">${v.uyarilar.map(esc).join(' · ')}</div>` : ''}
        <div class="krb-val-row"><span>Emsal ₺/m² ${D.secenekler.ortalamaYontemi === 'medyan' ? 'medyanı' : 'ortalaması'} (ham)</span><b>${v.ortalama != null ? fmt(Math.round(v.ortalama)) : '—'}</b></div>
        <div class="krb-val-row"><span>Pazarlık payı</span><b>−%${String(Math.round(v.pazarlik * 1000) / 10).replace('.', ',')}</b></div>
        <div class="krb-val-row"><span>Düzeltme (danışman)</span><b>${v.duzeltme ? '%' + pctTxt(v.duzeltme) : '—'}</b></div>
        <div class="krb-val-row"><span>Birim ₺/m² (pazarlık + düzeltme sonrası)</span><b>${v.birim != null ? fmt(Math.round(v.birim)) : '—'}</b></div>
        <div class="krb-val-row"><span>Hesap alanı</span><b>${v.hesapAlani != null ? fmt(v.hesapAlani) + ' m²' : '—'}</b></div>
        <div class="krb-adj" style="margin:4px 0 2px">${alanDokumu(konu)}</div>
        ${cc}
        <div class="krb-adj" style="margin-top:6px">Çapraz kontroller bilgilendirmedir, hesabı etkilemez. Bu hesap rayiç değeri verir; ilan fiyatını danışman mal sahibiyle belirler.</div>
        <div class="krb-actions"><button class="krb-btn" id="krbReport" ${v.deger == null ? 'disabled title="Değer üretilemedi — uyarılara bak"' : ''}>Rapor oluştur</button></div>
        <div id="krbReportOut" class="krb-msg"></div>
        <div id="krbReportList" style="margin-top:10px"></div>
      </div></div>`;

    wrap.querySelectorAll('input[type=checkbox][data-id]').forEach(cb => cb.onchange = () => {
      const cid = cb.dataset.id;
      if (cb.checked) { S.elleCikarilan.delete(cid); S.elleSecilen.add(cid); }
      else { S.elleSecilen.delete(cid); S.elleCikarilan.add(cid); }
      valuateNow();
    });
    wrap.querySelector('#krbSegSecim').querySelectorAll('button').forEach(b => b.onclick = () => { S.secim = b.dataset.v; valuateNow(); });
    wrap.querySelector('#krbSegYontem').querySelectorAll('button').forEach(b => b.onclick = () => { S.yontem = b.dataset.v; valuateNow(); });
    wrap.querySelector('#krbAutoSel').onclick = () => { S.elleSecilen = new Set(); S.elleCikarilan = new Set(); valuateNow(); };
    const repBtn = wrap.querySelector('#krbReport');
    if (!repBtn.disabled) repBtn.onclick = createReport;
    loadReportList();
  }

  async function createReport() {
    const out = root().querySelector('#krbReportOut'); out.className = 'krb-msg';
    try {
      setBusy('krbReport', true, 'Rapor hazırlanıyor');
      const body = { secim: S.secim, ortalamaYontemi: S.yontem, elleSecilen: [...S.elleSecilen], elleCikarilan: [...S.elleCikarilan] };
      const d = await api(`/api/krb/subjects/${S.subject.id}/reports`, { method: 'POST', body: JSON.stringify(body) });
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
      // Birim, raporun KENDİ işlem türünden (kaydedildiği andaki konu.islem); eski raporlarda islem yok → satılık ₺.
      el.innerHTML = list.length ? `<div class="td-sub" style="margin-bottom:4px">Önceki raporlar</div>` + list.map(r => `<div class="krb-val-row"><span>v${r.version} · ${new Date(r.created_at).toLocaleDateString('tr-TR')} · ${r.viewed_count || 0} görüntülenme</span><b>${r.value != null ? fmt(Math.round(r.value)) + (r.islem === 'kiralik' ? ' ₺/ay' : ' ₺') : '—'} <a href="/krb/r/${r.share_token}" target="_blank" rel="noopener">aç</a> · <a href="/api/krb/reports/${r.id}/pdf">PDF</a></b></div>`).join('') : '';
    } catch (_) { el.innerHTML = ''; }
  }
})();
