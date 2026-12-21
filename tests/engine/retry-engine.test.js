// Kampanya motoru — tekrar arama kuralları UÇTAN UCA, GERÇEK ARAMA YAPMADAN.
//
// Nerede çalışır: staging KONTEYNERİNİN içinde (bkz. run-on-staging.sh), /app/dist
// derlenmiş motor + gerçek staging Postgres'i ile. Vapi katmanı bu süreçte sahteyle
// değiştirilir (createVapiCall → sahte id), bu yüzden telefon hiç çalmaz; kampanya
// kaydı ve sahte arama satırları test sonunda silinir.
//
// Doğrulananlar (sektör standardı, bkz. src/campaigns.ts RETRY_DEFAULTS):
//   1. Cevapsız → retryDelayMinutes, meşgul → retryBusyDelayMinutes, geçici hat hatası
//      → 15 dk sonra 'tekrar-planlandı'; görüşülen (completed) bir daha planlanmaz.
//   2. Zamanı gelen tekrar yeniden çevrilir; attemptCount/attemptTimes artar.
//   3. Günlük tavan: aynı gün tavana ulaşan OTOMATİK tekrar yarına ertelenir, çevrilmez.
//   4. Toplam deneme tavanına ulaşan kişi nihai 'cevapsız' olur, bir daha planlanmaz.
//   5. "Yeniden çalıştır": sayaç sıfırlanır (priorAttempts'a taşınır), günlük tavana
//      bakılmadan hemen çevrilir ve kural yeniden işler (tekrar 'tekrar-planlandı').
//   6. Sistem geneli 30 gün soğuması: başka danışmanın görüştüğü numara atlanır
//      (skipKind 'duplicate', sebep "başka bir danışman"), öteki hesabın özeti sızmaz.
//   7. Sistem geneli 7 gün çevrilme soğuması: başka danışmanın 3 gün önce ÇEVİRDİĞİ
//      (açılmamış, no-answer) numara da atlanır; aynı kampanyanın kendi tekrarları
//      (noAns/busy/sip yeniden çevrilir) bu kurala TAKILMAZ.
'use strict';

const DIST = process.env.PROPCALL_DIST || '/app/dist/';
// Soğuma kontrolü staging'de UAT için kapatılmış olabilir — bu test onu da sürer.
process.env.DISABLE_DUPLICATE_CALL_PROTECTION = '';

const vapi  = require(DIST + 'vapi.js');
const users = require(DIST + 'users.js');
let dialCount = 0;
const dialed = [];
vapi.createVapiCall = async (_creds, customer) => {
  dialCount++;
  const id = `fake_${Date.now().toString(36)}_${dialCount}`;
  dialed.push({ id, phone: customer.phone });
  return { id, status: 'queued' };
};
vapi.getAssistantMaxDurationSeconds = async () => 119;
vapi.endVapiCall = async () => {};
users.resolveVapiCreds = async () => ({ apiKey: 'fake', assistantId: 'fake', phoneNumberId: 'fake' });

const pool     = require(DIST + 'db.js').default;
const campaign = require(DIST + 'campaign.js');
const campaigns = require(DIST + 'campaigns.js');
const hooks    = campaign.__engineTestHooks;

const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
function check(cond, msg) {
  if (cond) { console.log('  ✓ ' + msg); return; }
  failures++; console.log('  ✗ ' + msg);
}
function minutesFromNow(iso) { return (new Date(iso).getTime() - Date.now()) / 60000; }
function near(iso, minutes, tol = 3) { const d = minutesFromNow(iso); return Math.abs(d - minutes) <= tol; }
// fillQueue asenkron ve kişi başına DB sorgusu yapar; ayrıca kullanıcı tavanı
// (maxConcurrentCalls, varsayılan 3) aynı anda en fazla 3 kişiyi çevirir. Bu yüzden
// "kaç kişi çevrildi" sabit bekleme ile değil, koşul sağlanınca/sabitlenince okunur.
async function waitUntil(pred, label, timeoutMs = 20000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) { if (pred()) return true; await sleep(100); }
  console.log('  ! zaman aşımı: ' + label);
  return false;
}
async function settle() {
  let last = -1, stableSince = Date.now();
  const t0 = Date.now();
  while (Date.now() - t0 < 20000) {
    const e = CUR();
    if (dialCount !== last) { last = dialCount; stableSince = Date.now(); }
    if ((!e || !e.filling) && Date.now() - stableSince > 800) return;
    await sleep(100);
  }
}
let campId = null;
const CUR = () => hooks.engines.get(campId);
const byPhone = p => CUR().contacts.find(c => c.phone === p);
const dialedFor = p => dialed.filter(d => d.phone === p);
const lastCallId = p => { const d = dialedFor(p); return d[d.length - 1] && d[d.length - 1].id; };
async function ended(p, status, reason, duration = 0) { await campaign.onCampaignCallEnded(lastCallId(p), status, duration, reason); }
function forceDue(p) { const c = byPhone(p); c.nextRetryAt = new Date(Date.now() - 60000).toISOString(); }

const P = { noAns: '+905000000101', busy: '+905000000102', sip: '+905000000103', cool: '+905000000104', ok: '+905000000105', dialed: '+905000000106' };

(async () => {
  const uat = await users.getUserByEmail(process.env.ENGINE_TEST_EMAIL || 'uat@propcall.local');
  if (!uat) throw new Error('test kullanıcısı yok');
  const other = (await pool.query(`SELECT id FROM users WHERE id <> $1 ORDER BY created_at LIMIT 1`, [uat.id])).rows[0];
  if (!other) throw new Error('soğuma testi için ikinci kullanıcı yok');

  // Temizlik (önceki yarım kalan koşu)
  await pool.query(`DELETE FROM calls WHERE vapi_call_id LIKE 'fake_%'`);

  // 6 — soğuma: başka danışman 5 gün önce P.cool ile GÖRÜŞMÜŞ
  await pool.query(
    `INSERT INTO calls (vapi_call_id, data, start_time, status, user_id, is_practice)
     VALUES ('fake_cool_seed', $1, NOW() - INTERVAL '5 days', 'completed', $2, false)`,
    [JSON.stringify({ customerPhone: P.cool, customerName: 'Soğuma Seed', summary: { ozet: 'GİZLİ ÖZET', randevu_alindi: false } }), other.id],
  );
  // 7 — çevrilme soğuması: başka danışman 3 gün önce P.dialed'ı başka kampanyadan ÇEVİRMİŞ, açılmamış
  await pool.query(
    `INSERT INTO calls (vapi_call_id, data, start_time, status, user_id, is_practice)
     VALUES ('fake_dialed_seed', $1, NOW() - INTERVAL '3 days', 'no-answer', $2, false)`,
    [JSON.stringify({ customerPhone: P.dialed, customerName: 'Çevrilme Seed', campaignId: 'camp_other_seed' }), other.id],
  );

  console.log('\n[1] Kampanya yükle + başlat (sahte Vapi)');
  campId = await campaign.campaignLoad(
    uat.id,
    Object.entries(P).map(([k, phone]) => ({ name: 'Motor Test ' + k, phone, region: '', notes: '', reference: '' })),
    5, undefined, 0, 0, 0, 'ENGINE TEST ' + Date.now(), 3, 120, undefined, 30, 2,
  );
  const entry = CUR();
  check(entry.retryMaxAttempts === 3 && entry.retryDelayMinutes === 120 && entry.retryBusyDelayMinutes === 30 && entry.retryDailyCap === 2, 'ayarlar motora geldi (3 / 120 / 30 / günde 2)');
  await campaign.campaignStart(uat.id, campId);
  await waitUntil(() => dialCount >= 3, 'ilk 3 çevirme'); await settle();
  if (CUR().paused) console.log('  ! kampanya duraklamış: ' + CUR().pauseReason);
  check(['noAns', 'busy', 'sip'].every(k => byPhone(P[k]).status === 'arıyor'), 'ilk 3 kişi çevrildi (arıyor) — kullanıcı tavanı 3 eşzamanlı');
  check(byPhone(P.noAns).attemptCount === 1 && byPhone(P.noAns).attemptTimes.length === 1, 'attemptCount=1, attemptTimes=1');

  console.log('\n[2] Sonuçlar → sonuca göre bekleme');
  await ended(P.noAns, 'no-answer', 'customer-did-not-answer');
  await ended(P.busy,  'busy',      'customer-busy');
  await ended(P.sip,   'failed',    'call.in-progress.error-sip-telephony-provider-failed-to-connect-call');
  await waitUntil(() => dialedFor(P.ok).length === 1, '"ok" çevrildi'); await settle();
  check(byPhone(P.noAns).status === 'tekrar-planlandı' && byPhone(P.noAns).lastOutcome === 'cevapsız' && near(byPhone(P.noAns).nextRetryAt, 120), 'cevapsız → 120 dk sonra tekrar');
  check(byPhone(P.busy).status === 'tekrar-planlandı' && byPhone(P.busy).lastOutcome === 'meşgul' && near(byPhone(P.busy).nextRetryAt, 30), 'meşgul → 30 dk sonra tekrar');
  check(byPhone(P.sip).status === 'tekrar-planlandı' && byPhone(P.sip).lastOutcome === 'başarısız' && near(byPhone(P.sip).nextRetryAt, 15), 'geçici hat hatası → 15 dk sonra tekrar');
  check(byPhone(P.ok).status === 'arıyor', 'slot boşalınca sıradaki ("ok") çevrildi');
  const cool = byPhone(P.cool);
  check(cool.status === 'başarısız' && cool.skipKind === 'duplicate', 'soğuma: başka danışmanın görüştüğü numara atlandı (skipKind duplicate)');
  check(/başka bir danışman/.test(cool.skipReason || '') && /30 gün/.test(cool.skipReason || ''), 'soğuma sebebi: "başka bir danışman … 30 gün"');
  check(!cool.result, 'soğuma: öteki hesabın görüşme özeti sızmadı');
  check(dialedFor(P.cool).length === 0, 'soğuma: numara hiç çevrilmedi');
  const dl = byPhone(P.dialed);
  check(dl.status === 'başarısız' && dl.skipKind === 'duplicate', 'çevrilme soğuması: başka danışmanın 3 gün önce çevirdiği (açılmamış) numara atlandı');
  check(/başka bir danışman/.test(dl.skipReason || '') && /7 gün/.test(dl.skipReason || '') && /aranmış/.test(dl.skipReason || ''), 'çevrilme soğuması sebebi: "başka bir danışman … aranmış … 7 gün"');
  check(dialedFor(P.dialed).length === 0, 'çevrilme soğuması: numara hiç çevrilmedi');

  console.log('\n[2] Sonuçlar → sonuca göre bekleme');
  await ended(P.noAns, 'no-answer', 'customer-did-not-answer');
  await ended(P.busy,  'busy',      'customer-busy');
  await ended(P.sip,   'failed',    'call.in-progress.error-sip-telephony-provider-failed-to-connect-call');
  await ended(P.ok,    'completed', 'customer-ended-call', 47);
  await settle();
  check(byPhone(P.noAns).status === 'tekrar-planlandı' && byPhone(P.noAns).lastOutcome === 'cevapsız' && near(byPhone(P.noAns).nextRetryAt, 120), 'cevapsız → 120 dk sonra tekrar');
  check(byPhone(P.busy).status === 'tekrar-planlandı' && byPhone(P.busy).lastOutcome === 'meşgul' && near(byPhone(P.busy).nextRetryAt, 30), 'meşgul → 30 dk sonra tekrar');
  check(byPhone(P.sip).status === 'tekrar-planlandı' && byPhone(P.sip).lastOutcome === 'başarısız' && near(byPhone(P.sip).nextRetryAt, 15), 'geçici hat hatası → 15 dk sonra tekrar');
  check(byPhone(P.ok).status === 'tamamlandı' && !byPhone(P.ok).nextRetryAt, 'görüşülen kişi tekrar planlanmadı');
  check(CUR().running, 'kampanya tekrarlar beklerken açık kalır');

  console.log('\n[3] Zamanı gelen tekrarlar çevrilir');
  ['noAns', 'busy', 'sip'].forEach(k => forceDue(P[k]));
  const before = dialCount;
  await hooks.fillQueue(CUR()); await waitUntil(() => dialCount >= before + 3, '3 tekrar'); await settle();
  check(dialCount === before + 3, '3 tekrar çevrildi');
  check(byPhone(P.noAns).attemptCount === 2 && byPhone(P.noAns).attemptTimes.length === 2, 'attemptCount=2');
  await ended(P.noAns, 'no-answer', 'customer-did-not-answer');
  await ended(P.busy,  'no-answer', 'customer-did-not-answer');
  await ended(P.sip,   'busy',      'customer-busy');
  await settle();
  check(['noAns', 'busy', 'sip'].every(k => byPhone(P[k]).status === 'tekrar-planlandı'), '2. deneme sonrası yine planlandı (2 < 3)');
  check(near(byPhone(P.sip).nextRetryAt, 30), 'bekleme SON sonuca göre: meşgul → 30 dk');

  console.log('\n[4] Günlük tavan (günde 2): 3. deneme bugün yapılmaz, yarına ertelenir');
  ['noAns', 'busy', 'sip'].forEach(k => forceDue(P[k]));
  const before2 = dialCount;
  await hooks.fillQueue(CUR()); await settle();
  check(dialCount === before2, 'tavana takıldı — kimse çevrilmedi');
  const c1 = byPhone(P.noAns);
  check(c1.status === 'tekrar-planlandı' && minutesFromNow(c1.nextRetryAt) > 0 && /T21:00:00\.000Z$/.test(c1.nextRetryAt), 'tekrar İstanbul gece 00:00\'a (21:00Z) ertelendi');
  check(CUR().running && CUR().status === 'running', 'kampanya bitmedi, bekliyor');

  console.log('\n[5] Tavan 3 → 3. deneme çevrilir, sonra nihai cevapsız (toplam 3 doldu)');
  CUR().retryDailyCap = 3;
  ['noAns', 'busy', 'sip'].forEach(k => forceDue(P[k]));
  const before3 = dialCount;
  await hooks.fillQueue(CUR()); await waitUntil(() => dialCount >= before3 + 3, '3. denemeler'); await settle();
  check(dialCount === before3 + 3, '3. denemeler çevrildi');
  await ended(P.noAns, 'no-answer', 'customer-did-not-answer');
  await ended(P.busy,  'busy',      'customer-busy');
  await ended(P.sip,   'no-answer', 'customer-did-not-answer');
  await settle();
  check(byPhone(P.noAns).status === 'cevapsız' && byPhone(P.busy).status === 'meşgul' && byPhone(P.sip).status === 'cevapsız', 'nihai durumlar: cevapsız / meşgul / cevapsız');
  check(byPhone(P.noAns).attemptCount === 3 && !byPhone(P.noAns).nextRetryAt, 'attemptCount=3, yeni plan yok');
  check(CUR().status === 'completed' && !CUR().running, 'kampanya tamamlandı');

  console.log('\n[6] Yeniden çalıştır (ulaşılamayanlar): ömür boyu tavan (3) dolan kişi BİR DAHA çevrilmez');
  const { requeued } = await campaign.campaignRerun(uat.id, campId, 'unreachable');
  await settle();
  check(requeued === 3, '3 kişi kuyruğa alındı');
  const r = byPhone(P.noAns);
  check(dialCount === before3 + 3, 'kimse çevrilmedi — 3 kişinin de 3 çevirmesi vardı');
  check(r.status === 'başarısız' && r.skipKind === 'attempt-cap' && /en fazla 3 deneme/.test(r.skipReason || ''), 'tavan dolan kişi "attempt-cap" ile atlandı, sebebi yazıldı');
  check(r.priorAttempts === 3 && r.attemptCount === 0 && r.attemptTimes.length === 3, 'priorAttempts=3, yeni tur çevirmesi yok');
  check(byPhone(P.ok).status === 'tamamlandı' && dialedFor(P.ok).length === 1, 'görüşülen kişi yeniden çalıştırmada aranmadı');
  check(byPhone(P.cool).status === 'başarısız' && dialedFor(P.cool).length === 0, 'soğumadaki numara yeniden çalıştırmada da aranmadı');
  check(!campaigns.isSkipResumable(r), 'attempt-cap kurtarılamaz (Hatalıları tekrar dene almaz)');
  // Tavanın altında kalan kişi için otomatik tekrar da tavanı aşacaksa PLANLANMAZ:
  // 2 çevirmeli kişi 3. kez çevrilip cevapsız kalınca 'tekrar-planlandı' yerine nihai 'cevapsız'.
  const twoDials = byPhone(P.ok); // görüşülen, 1 çevirme — tavana en uzak örnek; sayaçla kuralı sür
  twoDials.status = 'bekliyor'; twoDials.result = null; twoDials.attemptCount = 0; twoDials.priorAttempts = 2;
  CUR().retryMaxAttempts = 3; CUR().retryDailyCap = 3;
  CUR().running = true; CUR().paused = false; CUR().status = 'running'; // [6] atlamalarla tamamlanmış olabilir
  const before5 = dialCount;
  await hooks.fillQueue(CUR()); await waitUntil(() => dialCount >= before5 + 1, '3. çevirme'); await settle();
  check(dialCount === before5 + 1, 'tavan altındaki kişi (2 çevirme) bir kez daha çevrildi');
  await ended(P.ok, 'no-answer', 'customer-did-not-answer'); await settle();
  check(byPhone(P.ok).status === 'cevapsız' && !byPhone(P.ok).nextRetryAt, '3. çevirme cevapsız → tavan dolduğu için tekrar PLANLANMADI, nihai cevapsız');

  console.log('\n[7] Sağlayıcı hatası sigortası (ayrı kampanya, tavan 1 deneme)');
  // İlk kampanyanın hâlâ 'arıyor' görünen sahte aramaları kullanıcı tavanını (3)
  // doldurmasın — önce onu motordan ve DB'den tamamen kaldır.
  await campaign.campaignStop(uat.id, campId).catch(() => {});
  hooks.engines.delete(campId);
  await pool.query(`DELETE FROM campaigns WHERE id = $1 AND user_id = $2`, [campId, uat.id]);
  const PV = { a: '+905000000201', b: '+905000000202', c: '+905000000203' };
  const camp2 = await campaign.campaignLoad(
    uat.id,
    Object.entries(PV).map(([k, phone]) => ({ name: 'Sağlayıcı Test ' + k, phone, region: '', notes: '', reference: '' })),
    5, undefined, 0, 0, 0, 'ENGINE TEST PROVIDER ' + Date.now(), 1, 120, undefined, 30, 2,
  );
  const C2 = () => hooks.engines.get(camp2);
  const by2 = p => C2().contacts.find(c => c.phone === p);
  const ended2 = async (p, status, reason) => campaign.onCampaignCallEnded(lastCallId(p), status, 0, reason);
  await campaign.campaignStart(uat.id, camp2);
  const d0 = dialCount;
  await waitUntil(() => dialCount >= d0 + 3, 'sağlayıcı testi ilk 3 çevirme'); await settle();
  check(Object.values(PV).every(p => by2(p).status === 'arıyor'), '3 kişi çevrildi');
  // 7a: kesin (kota) hata → İLK hatada duraklar, kişi bekliyor, hakkı yenmedi
  await ended2(PV.a, 'failed', 'pipeline-error-eleven-labs-quota-exceeded'); await settle();
  check(by2(PV.a).status === 'bekliyor' && by2(PV.a).attemptCount === 0 && by2(PV.a).attemptTimes.length === 0 && by2(PV.a).vapiCallId === null, 'kota hatası: kişi bekliyor\'a döndü, attemptCount=0');
  check(/sağlayıcı hatası/.test(by2(PV.a).failureReason || ''), 'kişi satırında "sağlayıcı hatası" notu');
  check(C2().paused && C2().pauseReason === 'credit' && C2().status === 'paused', 'kota hatasında kampanya İLK hatada duraklatıldı (pauseReason credit)');
  const dPaused = dialCount;
  await hooks.fillQueue(C2()); await settle();
  check(dialCount === dPaused, 'duraklatılmışken kimse çevrilmedi');
  // 7b: devam → sayaç sıfır; geçici ses hatası art arda 3 → duraklar (b, c, a sırası)
  await ended2(PV.b, 'failed', 'pipeline-error-eleven-labs-voice-failed');
  await ended2(PV.c, 'failed', 'pipeline-error-eleven-labs-voice-failed'); await settle();
  check(by2(PV.b).status === 'bekliyor' && by2(PV.c).status === 'bekliyor', 'duraklamışken gelen ses hataları da kişiyi bekliyor\'a aldı');
  await campaign.campaignResume(uat.id, camp2);
  check(C2().providerFailStreak === 0 && !C2().paused, 'Devam Et: sayaç sıfırlandı, kampanya açıldı');
  const d1 = dialCount;
  await waitUntil(() => dialCount >= d1 + 3, 'devam sonrası 3 çevirme'); await settle();
  await ended2(PV.a, 'failed', 'pipeline-error-eleven-labs-voice-failed'); await settle();
  check(!C2().paused && C2().providerFailStreak === 1, '1. ses hatası: duraklamadı (sayaç 1)');
  await ended2(PV.b, 'completed', 'customer-ended-call'); await settle();
  check(by2(PV.b).status === 'tamamlandı' && C2().providerFailStreak === 0 && !by2(PV.b).failureReason, 'normal sonuç sayacı sıfırladı, eski not temizlendi');
  // a yeniden çevrildi (bekliyor'daydı) — şimdi art arda 3 ses hatası: c, a, (a tekrar)
  await ended2(PV.c, 'failed', 'pipeline-error-eleven-labs-voice-failed'); await settle();
  await waitUntil(() => dialedFor(PV.a).length >= 3, 'a 3. kez çevrildi'); await settle();
  await ended2(PV.a, 'failed', 'pipeline-error-eleven-labs-voice-failed'); await settle();
  check(!C2().paused && C2().providerFailStreak === 2, '2 art arda: hâlâ duraklamadı');
  await waitUntil(() => dialedFor(PV.c).length >= 3, 'c 3. kez çevrildi'); await settle();
  await ended2(PV.c, 'failed', 'pipeline-error-eleven-labs-voice-failed'); await settle();
  check(C2().paused && C2().pauseReason === 'credit', '3 art arda ses hatası → kampanya duraklatıldı');
  // c az önce düştü → 0; a bu arada yeniden çevrilmiş olabilir ('arıyor', sayaç 1) — hak yenmedi
  check(by2(PV.c).attemptCount === 0 && (by2(PV.a).attemptCount ?? 0) <= 1, 'hak yenmedi: c attemptCount=0, a en fazla 1 (çevriliyor olabilir)');
  // 7c: geçici hat hatası, tavan 1 deneme olsa bile ek tekrar alır
  await campaign.campaignResume(uat.id, camp2);
  const d2 = dialCount;
  await waitUntil(() => dialedFor(PV.a).length > 0 && by2(PV.a).status === 'arıyor', 'hat hatası testi: a çevrildi'); await settle();
  await ended2(PV.a, 'failed', 'call.in-progress.error-sip-outbound-call-failed-to-connect'); await settle();
  const ta = by2(PV.a);
  check(ta.status === 'tekrar-planlandı' && ta.lastOutcome === 'başarısız' && ta.transientRetries === 1 && near(ta.nextRetryAt, 15), 'hat hatası: tavan 1 olsa da ek tekrar planlandı (15 dk, transientRetries=1)');
  await campaign.campaignStop(uat.id, camp2).catch(() => {});
  hooks.engines.delete(camp2);
  await pool.query(`DELETE FROM campaigns WHERE id = $1 AND user_id = $2`, [camp2, uat.id]);

  console.log('\n[8] Temizlik');
  await pool.query(`DELETE FROM calls WHERE vapi_call_id LIKE 'fake_%'`);
  const left = (await pool.query(`SELECT COUNT(*)::int n FROM calls WHERE vapi_call_id LIKE 'fake_%'`)).rows[0].n;
  check(left === 0, 'sahte arama satırları silindi');

  console.log(`\n${failures === 0 ? 'ENGINE_TEST_OK' : 'ENGINE_TEST_FAILED (' + failures + ')'} — toplam sahte çevirme: ${dialCount}`);
  process.exit(failures ? 1 : 0);
})().catch(async err => {
  console.error('ENGINE_TEST_ERROR', err);
  try {
    if (campId) { hooks.engines.delete(campId); await pool.query(`DELETE FROM campaigns WHERE id = $1`, [campId]); }
    await pool.query(`DELETE FROM calls WHERE vapi_call_id LIKE 'fake_%'`);
  } catch {}
  process.exit(2);
});
