// Tek seferlik geriye dönük düzeltme: mevcut arama özetlerine ai.ts'deki deterministik
// tutarlılık kurallarını (enforceSummaryConsistency — randevu için açık onay şartı,
// iletişim kurulamadı → Bekleme, Uğraşma yalnızca açık retle) yeniden uygular.
// Özet YENİDEN ÜRETİLMEZ (Anthropic çağrısı yok); yalnızca randevu_alindi / ilgi_seviyesi /
// tavsiye_edilen_aksiyon / ret_nedeni / geri_donus_notu alanları kurallara göre düzelir.
// Kampanya kişilerinin result alanı da aynı özetle güncellenir (sonuç paneli + "Randevular").
// Lead aşamalarına DOKUNMAZ (leads yalnızca ileri taşınır; danışman panelden düzeltir).
//
// Kullanım (prod konteynerinde, dist derli):
//   node scripts/apply-summary-rules.js --user usr_xxx            # dry-run, sadece rapor
//   node scripts/apply-summary-rules.js --user usr_xxx --apply    # DB'ye yaz
const pool = require('../dist/db.js').default;
const { enforceSummaryConsistency } = require('../dist/ai.js');

const args = process.argv.slice(2);
const userId = args[args.indexOf('--user') + 1];
const apply = args.includes('--apply');
if (!userId || args.indexOf('--user') < 0) { console.error('--user <id> zorunlu'); process.exit(1); }

const key = s => `${s.ilgi_seviyesi}/${s.randevu_alindi}/${s.tavsiye_edilen_aksiyon}`;

(async () => {
  const { rows } = await pool.query(
    `SELECT vapi_call_id AS id, data->'summary' AS summary, data->'transcript' AS transcript
       FROM calls WHERE user_id = $1 AND data->'summary' IS NOT NULL ORDER BY start_time`,
    [userId],
  );
  console.log(`[Rules] ${rows.length} özetli arama (${apply ? 'APPLY' : 'DRY-RUN'})`);
  const changed = new Map();
  const transitions = {};
  for (const r of rows) {
    const history = (r.transcript || []).map(t => ({ role: t.role, content: t.text || '' }));
    const next = enforceSummaryConsistency(r.summary, history);
    const diff = ['randevu_alindi', 'ilgi_seviyesi', 'tavsiye_edilen_aksiyon', 'ret_nedeni', 'geri_donus_notu']
      .some(k => (r.summary[k] ?? null) !== (next[k] ?? null));
    if (!diff) continue;
    changed.set(r.id, next);
    const t = `${key(r.summary)} -> ${key(next)}`;
    transitions[t] = (transitions[t] || 0) + 1;
    if (r.summary.randevu_alindi && !next.randevu_alindi) console.log(`[Rules] randevu düştü: ${r.id}`);
  }
  console.log(`[Rules] değişen arama: ${changed.size}`);
  for (const [t, n] of Object.entries(transitions).sort((a, b) => b[1] - a[1])) console.log(String(n).padStart(5), t);

  // Kampanya kişileri: her kişinin result alanı, bağlı olduğu aramanın GÜNCEL özetiyle eşitlenir.
  // Yalnızca bu turda değişenler değil — önceki geriye dönük düzeltmeler (bulgu 21-c, 2026-11-19)
  // sadece calls tablosuna yazılmıştı; kampanya sonuç paneli hâlâ eski "Ara"ları gösteriyordu.
  const current = new Map(rows.map(r => [r.id, changed.get(r.id) || r.summary]));
  const sameSummary = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  const camps = await pool.query(`SELECT id, contacts FROM campaigns WHERE user_id = $1`, [userId]);
  let campTouched = 0, contactTouched = 0;
  const campUpdates = [];
  for (const c of camps.rows) {
    const contacts = typeof c.contacts === 'string' ? JSON.parse(c.contacts) : (c.contacts || []);
    let n = 0;
    for (const ct of contacts) {
      if (!ct.vapiCallId || !ct.result || !current.has(ct.vapiCallId)) continue;
      const latest = current.get(ct.vapiCallId);
      if (!sameSummary(ct.result, latest)) { ct.result = latest; n++; }
    }
    if (n) { campTouched++; contactTouched += n; campUpdates.push({ id: c.id, contacts }); }
  }
  console.log(`[Rules] kampanya: ${campTouched} kampanyada ${contactTouched} kişi sonucu aramanın güncel özetiyle eşitlenecek`);

  if (apply) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      for (const [id, next] of changed) {
        await client.query(
          `UPDATE calls SET data = jsonb_set(data, '{summary}', $1::jsonb) WHERE vapi_call_id = $2 AND user_id = $3`,
          [JSON.stringify(next), id, userId],
        );
      }
      for (const u of campUpdates) {
        await client.query(`UPDATE campaigns SET contacts = $3, updated_at = NOW() WHERE id = $1 AND user_id = $2`,
          [u.id, userId, JSON.stringify(u.contacts)]);
      }
      await client.query('COMMIT');
      console.log(`[Rules] YAZILDI: ${changed.size} arama, ${contactTouched} kampanya kişisi`);
    } catch (err) {
      await client.query('ROLLBACK'); throw err;
    } finally { client.release(); }
  }
  await pool.end();
})().catch(err => { console.error('[Rules] Hata:', err); process.exit(1); });
