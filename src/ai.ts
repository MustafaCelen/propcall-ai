// PropCall AI - Anthropic Claude ile görüşme özeti üretimi

import Anthropic from '@anthropic-ai/sdk';
import { CustomerInfo, CallSummary } from './types';

// claude-haiku-4-5 fiyatlandırması ($/milyon token) — model değişirse burada güncelle.
// Sonnet 4.5'e göre ~%67 daha ucuz ($3/$15 → $1/$5) — görev (transkriptten yapılandırılmış
// JSON çıkarımı: randevu/ilgi/ret nedeni) Haiku için uygun karmaşıklıkta.
const ANTHROPIC_INPUT_PER_MTOK  = 1;
const ANTHROPIC_OUTPUT_PER_MTOK = 5;

export interface CallSummaryResult {
  summary: CallSummary;
  usage: { inputTokens: number; outputTokens: number; costUsd: number };
}

// Claude, prompttaki TUTARLILIK KURALLARI'nı gözden kaçırıp mantıksal olarak imkânsız bir
// kombinasyon üretebilir (örn. randevu_alindi=true AMA ilgi_seviyesi='yok') — bu, danışmanların
// raporlarda gördüğü "randevu yok ama ilgi yüksek" tarzı çelişkilerin kaynağı. LLM'e güvenmek
// yerine burada deterministik olarak düzeltiyoruz (bkz. src/scriptRules.ts lintGeneratedPrompt
// ile aynı desen — üretim + deterministik son kontrol).
//
// ASİMETRİK RİSK — KASITLI: düzeltmeler SADECE "lehe" yönde olur (bir lead'i daha takip
// edilebilir/iyi göstermek), ASLA "aleyhe" yönde (bir lead'i "Uğraşma"ya düşürmek/yaz-bozmak)
// bir düzeltme yapılmaz. Yanlış yönde düzeltmemenin bedeli en fazla boşa bir tekrar arama —
// yanlış yönde düzeltmenin bedeli gerçek bir lead'in kaybı. Bu yüzden örn. ilgi_seviyesi='yok'
// olduğunda tavsiye_edilen_aksiyon'u zorla 'Uğraşma'ya ÇEKMİYORUZ — Claude'un kendi ayrıca
// verdiği tavsiye (varsa) daha fazla bilgi taşıyabilir, onu ezmek riskli.
//
// İSTİSNALAR — Mustafa'nın kararları, Zeynep'in ilk canlı kampanyasının (1556 arama)
// transkript analizine dayanır:
//
// (a) 2026-11-19: 584 cevaplanan aramanın 136'sı açılış bitmeden kapandı ve özet bunlara
//     "Ara" yazıyordu; "Aranacaklar" listesinin yarısından fazlası böyle kişilerdi. Müşteri
//     "Alo"/"Efendim" dışında hiçbir şey demeden kapattıysa bu bir ilgi işareti DEĞİL —
//     "Ara" yerine "Bekleme listesine al". Lead kapatılmaz, yalnızca sıcak liste kirlenmez.
//
// (b) 2026-11-23: randevu_alindi=true işaretli 9 aramanın 4'ü yanlıştı — model STT çöpünü
//     ("Bulaştı", "Ulaştı"), alaycı bir emlakçıyı ("kaç para vereceksiniz") ve kibar kapanışı
//     ("sağ ol evlat, iyi günler") kabul saydı. Randevu artık SADECE transkriptte asistanın
//     geri arama/görüşme teklifinden SONRA müşteriden açık bir onay sözcüğü varsa kalır;
//     yoksa randevu=false, ilgi en fazla "orta", aksiyon "Ara" (danışman teyit için arasın).
//     Bu "aleyhe" bir düzeltmedir ama lead kaybolmaz — Aranacaklar'a düşer; Randevular
//     listesini sahte randevularla doldurmanın bedeli (danışmanın güveni) daha ağırdı.
//
// (c) 2026-11-23: ilgi="yok" + aksiyon="Ara" 70 kayıt — hepsi müşterinin asistanın
//     sorusunu hiç duymadığı aramalar ("Semtte", "Canım" gibi gürültü transkriptleri; (a)
//     kuralı yalnızca selam sözcüklerini yakaladığı için kaçmışlar). Teklif cümlesine hiç
//     gelinmemiş VE müşteri tutum bildiren tek kelime etmemişse → ilgi yok, Bekleme.
//     Ayrıca ilgi="yok" iken "Ara" hiçbir zaman tutarlı değil → Bekleme.
//
// (d) 2026-11-23: "Uğraşma" 237 kaydın içinde hiç konuşulmamış aramalar vardı ("Alo. Alo.",
//     9 sn'de kapanma) — danışman bu kişileri bir daha hiç aramıyordu. Uğraşma yalnızca
//     müşteri AÇIKÇA reddettiyse (transkriptte ret sözcüğü) ya da aranmak istemiyorsa kalır;
//     aksi halde Bekleme.
type HistoryTurn = { role: 'assistant' | 'user'; content: string };

export function enforceSummaryConsistency(summary: CallSummary, history: HistoryTurn[]): CallSummary {
  const fixed = { ...summary, beni_aramayin_talebi: summary.beni_aramayin_talebi === true };

  // (b) randevu: teklif + açık onay şartı
  if (fixed.randevu_alindi && !confirmsCallbackOffer(history)) {
    fixed.randevu_alindi = false;
    if (fixed.ilgi_seviyesi === 'yüksek') fixed.ilgi_seviyesi = 'orta';
    fixed.tavsiye_edilen_aksiyon = 'Ara';
    if (!fixed.geri_donus_notu) {
      fixed.geri_donus_notu = 'Geri arama teklifine net bir onay duyulmadı; danışman teyit için arasın';
    }
  }
  if (fixed.randevu_alindi) {
    fixed.ilgi_seviyesi = 'yüksek';
    fixed.ret_nedeni = null;
    if (fixed.tavsiye_edilen_aksiyon === 'Uğraşma') fixed.tavsiye_edilen_aksiyon = 'Ara';
  }
  if (fixed.ret_nedeni) {
    fixed.randevu_alindi = false;
    if (fixed.ilgi_seviyesi === 'yüksek') fixed.ilgi_seviyesi = 'orta';
  }

  // (a) + (c) iletişim kurulamadı
  if (!fixed.randevu_alindi) {
    const interrupted = isInterruptedOpening(history);
    const noContact = !interrupted && noContactEstablished(history);
    if (interrupted || noContact) {
      fixed.ilgi_seviyesi = 'yok';
      if (!fixed.ret_nedeni) fixed.ret_nedeni = interrupted ? 'açılış bitmeden kapattı' : 'görüşme kurulamadı';
      if (fixed.tavsiye_edilen_aksiyon === 'Ara') fixed.tavsiye_edilen_aksiyon = 'Bekleme listesine al';
      if (!fixed.geri_donus_notu && fixed.tavsiye_edilen_aksiyon === 'Bekleme listesine al') {
        fixed.geri_donus_notu = interrupted
          ? 'Açılış bitmeden kapattı; farklı bir saatte tekrar denenebilir'
          : 'Görüşme kurulamadan kapandı; farklı bir saatte tekrar denenebilir';
      }
    }
    // (c) ilgi yok ⇒ "Ara" tutarsız
    if (fixed.ilgi_seviyesi === 'yok' && fixed.tavsiye_edilen_aksiyon === 'Ara') {
      fixed.tavsiye_edilen_aksiyon = 'Bekleme listesine al';
      if (!fixed.geri_donus_notu) fixed.geri_donus_notu = 'İlgi gösterilmedi ama net bir ret de duyulmadı; farklı bir saatte tekrar denenebilir';
    }
  }

  // (d) Uğraşma yalnızca açık retle
  if (fixed.tavsiye_edilen_aksiyon === 'Uğraşma' && !fixed.beni_aramayin_talebi && !hasExplicitRefusal(history)) {
    fixed.tavsiye_edilen_aksiyon = 'Bekleme listesine al';
    if (!fixed.geri_donus_notu) fixed.geri_donus_notu = 'Net bir ret duyulmadı; farklı bir saatte tekrar denenebilir';
  }
  return fixed;
}

// ─── Transkript kalıpları (deterministik, modele güvenmeden) ─────────────────
const normText = (s: string) =>
  s.toLocaleLowerCase('tr').replace(/[^a-zçğıöşü ]/g, ' ').replace(/\s+/g, ' ').trim();
const userText = (history: HistoryTurn[]) => normText(history.filter(m => m.role === 'user').map(m => m.content).join(' '));

// Asistanın somut insan teması teklifi (geri arama / görüşme / ziyaret / tanışma). Açılıştaki
// "… ile mi görüşüyorum" ve "sizi arıyorum" kasıtlı olarak eşleşmez.
const OFFER_RE = /(dönüş yap|ulaş(sın|abilir|alım|mas)|ara(sın|yabilir|yalım|yayım|mas)|randevu|görüşme|görüşelim|ziyaret|gez(me|elim|dir)|toplantı|buluş|tanış|kahve|yüz yüze|ofis)/;
// Açık onay. "olabilir", "peki", "düşüneyim" belirsiz sayılır (prompt kuralıyla aynı).
const AFFIRM_RE = /\b(evet|olur|yapsın|yapabilir|yapabilirsiniz|arasın|arasınlar|arayabilir|arayabilirsiniz|arayın|ulaşsın|ulaşabilir|ulaşabilirsiniz|ulaşın|bekliyorum|beklerim|gelebilirim|gelirim|gelelim|ayarlayın|ayarlayalım|görüşelim|konuşalım|tabii|tabi|elbette|memnun olurum)\b/;
const NEG_RE = /\b(değil|hayır|yok|istemiyorum|istemem|gerek yok|olmaz|kalsın|düşün\w*)\b/;
const CLOSING_RE = /(iyi günler|iyi akşamlar|iyi çalışmalar|görüşürüz|hoşça|sağ ol|sağol|teşekkür|kolay gelsin)/;
function isAffirmativeTurn(t: string): boolean {
  if (NEG_RE.test(t)) return false;
  if (AFFIRM_RE.test(t)) return true;
  // "tamam" tek başına ancak kapanış cümlesi değilse onaydır ("tamam, iyi günler" değil)
  return /\btamam\b/.test(t) && !CLOSING_RE.test(t);
}
// Asistan teklif ettikten SONRA müşteriden açık onay geldi mi?
export function confirmsCallbackOffer(history: HistoryTurn[]): boolean {
  const firstOffer = history.findIndex(m => m.role === 'assistant' && OFFER_RE.test(normText(m.content)));
  if (firstOffer < 0) return false;
  return history.slice(firstOffer + 1).some(m => m.role === 'user' && isAffirmativeTurn(normText(m.content)));
}

// Müşterinin bir tutum bildirdiğini gösteren sözcükler (evet/hayır, mülk, zaman, soru…)
const STANCE_RE = /\b(evet|hayır|yok|var|istemiyorum|istemem|ilgilenm\w*|düşün\w*|sonra|meşgul\w*|müsait\w*|arama\w*|aramayın|satılık|kiralık|sat\w*|kira\w*|ev|evim|evimiz|daire\w*|arsa\w*|dükkan\w*|tamam|olur|olmaz|teşekkür\w*|bilgi\w*|fiyat\w*|kaç|nereden|numara\w*|kim\w*|hangi|neden|niye)\b/;
// Teklif cümlesine hiç gelinmedi VE müşteri tutum bildiren tek kelime etmedi.
export function noContactEstablished(history: HistoryTurn[]): boolean {
  if (history.some(m => m.role === 'assistant' && OFFER_RE.test(normText(m.content)))) return false;
  return !STANCE_RE.test(userText(history));
}

const REFUSAL_RE = /\b(hayır|yok|istemiyorum|istemiyoruz|istemem|ilgilenmiyorum|ilgilenmiyoruz|ilgilenmem|ilgilenmez|gerek yok|lüzum yok|ihtiyaç yok|ihtiyacım yok|ihtiyacımız yok|olmaz|aramayın|arama|rahatsız|satmıyorum|satmıyoruz|satmayacağım|satmayı düşünmüyorum|düşünmüyorum|düşünmüyoruz|kalsın|uğraşma\w*|boş ver|boşver|çalışıyorum|çalışıyoruz|planım yok|planımız yok|defol|kapat\w*)\b/;
// Müşteri transkriptte açıkça reddetti mi?
export function hasExplicitRefusal(history: HistoryTurn[]): boolean {
  return REFUSAL_RE.test(userText(history));
}

// "Açılışta kapattı": müşteri en fazla iki kez konuştu ve söylediği her şey selam/onay
// dolgusu ("Alo", "Efendim", "Buyrun", "Merhaba", "Kimsiniz"…). Tek anlamlı kelime bile
// ("evet", "hayır", "satılık", "aramayın") bu sınıfın dışına çıkarır — kural dar tutuldu,
// yanlış pozitifte gerçek bir lead bekleme listesine düşer.
const GREETING_WORDS = new Set([
  'alo', 'aloo', 'efendim', 'buyrun', 'buyurun', 'merhaba', 'merhabalar', 'selam', 'selamlar',
  'kim', 'kimsiniz', 'kiminle', 'görüşüyorum', 'kimle', 'ha', 'hı', 'he', 'ee', 'eee', 'ya',
  'pardon', 'anlamadım', 'ne', 'nasıl', 'bir', 'saniye', 'dakika',
]);
export function isInterruptedOpening(history: Array<{ role: 'assistant' | 'user'; content: string }>): boolean {
  const userTurns = history.filter(m => m.role === 'user');
  if (!userTurns.length || userTurns.length > 2) return false;
  const words = userTurns.map(m => m.content).join(' ')
    .toLocaleLowerCase('tr').replace(/[^a-zçğıöşü ]/g, ' ').split(/\s+/).filter(Boolean);
  if (!words.length || words.length > 4) return false;
  return words.every(w => GREETING_WORDS.has(w));
}

// ─── Şema doğrulama ──────────────────────────────────────────────────────────
// Model şema dışına çıkabiliyor: prod'da 4 özet alan adını "mulk_tipu" yazmıştı (değer
// kayboluyor, UI boş gösteriyor). Anahtarları bilinen şemaya eşle (küçük yazım hatası
// toleransı), bilinmeyenleri at, enum/boolean değerleri zorla; özetsiz çıktıyı reddet.
const SUMMARY_KEYS: Array<keyof CallSummary> = [
  'randevu_alindi', 'ilgi_seviyesi', 'ret_nedeni', 'mulk_tipi', 'ozet',
  'tavsiye_edilen_aksiyon', 'geri_donus_notu', 'beni_aramayin_talebi',
];
const ILGI_VALUES = new Set(['yüksek', 'orta', 'düşük', 'yok']);
const AKSIYON_VALUES = new Set(['Ara', 'Bekleme listesine al', 'Uğraşma']);

function editDistance(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  }
  return dp[a.length][b.length];
}

function matchKey(raw: string): keyof CallSummary | null {
  const k = raw.trim().toLowerCase().replace(/[\s-]+/g, '_');
  const exact = SUMMARY_KEYS.find(s => s === k);
  if (exact) return exact;
  const near = SUMMARY_KEYS.filter(s => editDistance(s, k) <= 2);
  return near.length === 1 ? near[0] : null;
}

const asBool = (v: unknown) => v === true || (typeof v === 'string' && v.trim().toLowerCase() === 'true');
const asText = (v: unknown): string | null => {
  if (v == null) return null;
  const s = String(v).trim();
  return s && s.toLowerCase() !== 'null' ? s : null;
};

export function normalizeSummary(raw: unknown): CallSummary {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Görüşme özeti okunamadı — yapay zeka beklenen biçimde yanıt vermedi.');
  }
  const mapped: Partial<Record<keyof CallSummary, unknown>> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const key = matchKey(k);
    if (key && mapped[key] === undefined) mapped[key] = v;
  }
  const ozet = asText(mapped.ozet);
  if (!ozet) throw new Error('Görüşme özeti okunamadı — özet alanı boş geldi.');
  const ilgiRaw = asText(mapped.ilgi_seviyesi)?.toLocaleLowerCase('tr');
  const aksiyonRaw = asText(mapped.tavsiye_edilen_aksiyon);
  const aksiyon = aksiyonRaw
    ? [...AKSIYON_VALUES].find(a => a.toLocaleLowerCase('tr') === aksiyonRaw.toLocaleLowerCase('tr'))
    : undefined;
  return {
    randevu_alindi: asBool(mapped.randevu_alindi),
    // Şema dışı değer: şüphede lehe (orta / bekleme) — lead kapatılmaz, raporda boş kalmaz.
    ilgi_seviyesi: (ilgiRaw && ILGI_VALUES.has(ilgiRaw) ? ilgiRaw : 'orta') as CallSummary['ilgi_seviyesi'],
    ret_nedeni: asText(mapped.ret_nedeni),
    mulk_tipi: asText(mapped.mulk_tipi),
    ozet,
    tavsiye_edilen_aksiyon: (aksiyon ?? 'Bekleme listesine al') as CallSummary['tavsiye_edilen_aksiyon'],
    geri_donus_notu: asText(mapped.geri_donus_notu),
    beni_aramayin_talebi: asBool(mapped.beni_aramayin_talebi),
  };
}

export async function generateCallSummary(
  apiKey: string,
  customer: CustomerInfo,
  history: Array<{ role: 'assistant' | 'user'; content: string }>,
  scenarioPrompt?: string | null,
): Promise<CallSummaryResult> {
  if (!apiKey) throw new Error('Anthropic API key tanımlanmamış (Ayarlarım sayfasından ekleyin)');
  const client = new Anthropic({ apiKey });
  const conversationText = history
    .map((m) => `${m.role === 'assistant' ? 'Asistan' : 'Müşteri'}: ${m.content}`)
    .join('\n\n');

  // BAĞLAM artık sabit değil — aramada gerçekten kullanılan Vapi asistan sistem
  // promptundan (senaryodan) dinamik olarak çekilir. Böylece analiz kriterleri
  // her zaman gerçek arama amacına göre uyum sağlar (gayrimenkul, işe alım, vb.).
  const contextBlock = scenarioPrompt?.trim()
    ? `BAĞLAM: Bu arama, aşağıdaki asistan sistem promptuna göre yapıldı. Aramanın gerçek amacını,
neyin teklif edildiğini ve beklenen sonucu BU PROMPTTAN çıkar. Aşağıdaki alan kriterlerini
bu bağlama göre yorumla — arama gayrimenkul satışı, işe alım, randevu teklifi, ürün tanıtımı
veya başka bir amaç olabilir; varsayım yapmadan promptu esas al.

--- ASİSTANIN SİSTEM PROMPTU (gerçek script) ---
${scenarioPrompt.trim()}
--- PROMPT SONU ---`
    : `BAĞLAM: Asistanın sistem promptu bulunamadı. Sadece görüşme transkriptinden çıkarım yap,
aramanın amacını transkriptin kendisinden anla, varsayım yapma.`;

  const response = await client.messages.create({
    model: 'claude-haiku-4-5-20251001',
    // 600 yetmiyordu: uzun görüşmelerde model JSON'u TAMAMLAYAMADAN token limiti
    // doluyor, yarım kalan çıktı JSON.parse'ta patlıyordu (prod: "Expected ',' or
    // '}' after property value in JSON at position 338"). Türkçe karakterler token
    // açısından pahalı (çoğu 2-3 token) ve şemada üç serbest metin alanı var.
    max_tokens: 1200,
    system: `Sen bir soğuk arama CRM sistemi için görüşme analisti asistanısın.
Sana verilen telefon görüşmesi transkriptini, aramanın amacını tanımlayan asistan sistem
promptunu bağlam olarak kullanarak analiz edeceksin ve SADECE geçerli JSON döndüreceksin,
başka hiçbir şey yazmayacaksın.`,
    messages: [
      {
        role: 'user',
        content: `Aşağıdaki telefon görüşmesini analiz et.

${contextBlock}

Müşteri: ${customer.name} | Tel: ${customer.phone}${customer.region ? ` | Bölge: ${customer.region}` : ''}${customer.reference ? ` | Referans: ${customer.reference}` : ''}

Görüşme:
${conversationText || '(Transcript mevcut değil — arama yanıtsız veya çok kısa kaldı)'}

TRANSKRİPT NOTU:
- Asistan satırları ses tanımadan geçer: marka ve isim bozulmaları ("Kelev Williams",
  "bankalar Williams" gibi) ve yarım kalan asistan cümleleri transkripsiyon ya da müşterinin
  kapatması kaynaklıdır. Bunları asistanın telaffuz/konuşma hatası olarak YAZMA; müşterinin
  ne dediğine ve nerede kapattığına odaklan.
- AÇILIŞTA KAPATTI: müşteri yalnızca "Alo", "Efendim" gibi bir şey dedi (ya da hiçbir şey
  demedi) ve asistanın açılışı bitmeden kapattı → ilgi_seviyesi="yok",
  ret_nedeni="açılış bitmeden kapattı", tavsiye_edilen_aksiyon="Bekleme listesine al"
  ("Ara" DEĞİL — ilgi gösterilmedi ama hayır da denmedi), geri_donus_notu="Açılış bitmeden
  kapattı; farklı bir saatte tekrar denenebilir". Özette "müşteri açılış sırasında kapattı" de.

SADECE bu JSON formatında döndür (alan adlarını AYNEN bu yazımla kullan, başka alan ekleme):
{
  "randevu_alindi": true|false,
  "ilgi_seviyesi": "yüksek|orta|düşük|yok",
  "ret_nedeni": "string veya null",
  "mulk_tipi": "string veya null",
  "ozet": "1-2 cümle",
  "tavsiye_edilen_aksiyon": "Ara|Bekleme listesine al|Uğraşma",
  "geri_donus_notu": "string veya null",
  "beni_aramayin_talebi": true|false
}

ALAN KRİTERLERİ:

randevu_alindi:
- true: SADECE müşteri bir GÖRÜŞME, ZİYARET/MÜLK GEZME, TOPLANTI ya da DANIŞMANIN GERİ
  ARAMASI teklifini AÇIKÇA kabul ettiyse ("tamam arasın", "evet olur", "ayarlayın",
  "gelebilirim" vb.) — yani danışmanın yapacağı somut bir insan teması kararlaştırıldıysa
- false: Reddetti, yanıt vermedi, belirsiz kaldı ("düşüneyim", "bakarız", "olabilir")
- false: Yalnızca katalog/broşür/bilgi/mesaj GÖNDERİLMESİNİ kabul etti, "bilgi alayım"
  dedi ya da sadece soru sordu — bunlar randevu DEĞİLDİR; ilgi_seviyesi="yüksek" ve
  tavsiye_edilen_aksiyon="Ara" ile ifade et, randevu_alindi=true YAPMA
- false: Asistan teklif etmeden müşteri "siz arayın" demediyse; kibar "tamam, iyi günler"
  kapanışı kabul sayılmaz

ilgi_seviyesi:
- "yüksek": randevu_alindi=true İSE HER ZAMAN "yüksek" — YA DA müşteri aktif soru sordu/detay
  istedi VE görüşme olumsuz bir "hayır, ilgilenmiyorum" ile bitmedi (sadece zaman/uygunluk
  nedeniyle erteledi)
- "orta": İlgiliydi, soru sordu ama sonunda "düşüneyim" dedi veya şu an müsait değil dedi —
  net bir hayır değil ama net bir evet de değil
- "düşük": Kibarca reddetti, yoğun/ilgisiz ama baskı yapmadı
- "yok": Hiç yanıt vermedi, hemen kapattı, agresif reddetti

ret_nedeni:
- randevu_alindi=true İSE HER ZAMAN null (kabul eden birinin "ret nedeni" olamaz)
- Reddetmediyse null
- Reddetmişse, MÜŞTERİNİN GERÇEKTEN SÖYLEDİĞİ nedeni kısa ve somut yaz. Sabit bir kategori
  listesine bağlı kalma — transkriptten ve BAĞLAM'daki arama amacından çıkar
  (örn. "şu an meşgul", "ilgilenmiyor", "başkasıyla çalışıyor", "zamanı yok",
  "rahatsız oldu", "uygun pozisyon değil" vb. — konuya göre değişir)

TUTARLILIK KURALLARI (ihlal etme, alanlar birbiriyle çelişemez):
- randevu_alindi=true ⇒ ilgi_seviyesi="yüksek" VE ret_nedeni=null VE tavsiye_edilen_aksiyon≠"Uğraşma"
- ilgi_seviyesi="yok" ⇒ randevu_alindi=false
- ret_nedeni dolu (null değil) ⇒ randevu_alindi=false
- ŞÜPHEDE KALDIĞINDA tavsiye_edilen_aksiyon'u "Uğraşma" seçme — "Uğraşma" bir lead'i tamamen
  kapatır, geri dönüşü olmaz. Emin değilsen "Bekleme listesine al" seç; en kötü ihtimalle boşa
  bir arama denemesi olur, ama gerçek bir potansiyel kaybedilmez.

mulk_tipi:
- Görüşmede yan bilgi olarak somut bir detay geçtiyse yaz (BAĞLAM'a göre: mülk tipi,
  pozisyon/rol, ürün, bölge vb. olabilir)
- Geçmediyse null — UYDURMA

ozet:
- Görüşmenin sonucunu 1-2 cümleyle özetle; ne oldu, ne söylendi

tavsiye_edilen_aksiyon:
- "Ara": İlgi vardı ama sonuç alınamadı; tekrar aranmalı. Müşteri hiç konuşmadan/yalnızca
  "Alo" deyip kapattıysa bu "ilgi" DEĞİLDİR, "Ara" seçme
- "Bekleme listesine al": Şu an değil ama ileride potansiyel var; açılışta kapatanlar da buraya
- "Uğraşma": Hiç ilgi yok, bağlantı kurulamadı veya agresif reddetti

geri_donus_notu:
- Ara veya Bekleme için ZORUNLU: 1 cümle, somut ve kişiye özel.
  "Toplantıdaydı, akşam saatini tercih ediyor — yarın 18:00 sonrası dene"
  "Şu an başka bir yerde çalışıyor, 3 ay sonra tekrar değerlendirebilir"
- Uğraşma veya olumlu sonuçlandıysa null

beni_aramayin_talebi — ÇOK DİKKATLİ ve DAR yorumla, YANLIŞ POZİTİF ağır bir sonuç
doğurur (bu numara BİR DAHA HİÇBİR DANIŞMAN TARAFINDAN aranamaz hale gelir):
- true: SADECE müşteri AÇIKÇA ve NET şekilde bir daha aranmak istemediğini belirttiyse
  ("bir daha aramayın", "numaramı arama listenizden çıkarın", "beni rahatsız etmeyin",
  "bu numarayı nereden buldunuz, silin", "tekrar ararsanız şikayet ederim" gibi)
- false: Sadece "şu an ilgilenmiyorum", "müsait değilim", "teşekkürler istemiyorum"
  gibi normal bir red — bunlar ret_nedeni'ne yansır ama beni_aramayin_talebi=false
  kalır. Kalıcı arama yasağı talebi ile normal "ilgilenmiyorum" cevabı FARKLI şeyler,
  ŞÜPHEDE KALDIĞINDA false seç.
- Kural: true demek için müşterinin "arama", "aramayın", "numaramı sil", "rahatsız
  etme", "şikayet" gibi bir ifadeyi KENDİSİNİN söylemiş olması gerekir; "planı yok",
  "satmıyor", "ilgilenmiyor" ifadelerinden true ÇIKARILMAZ.`,
      },
    ],
  });

  const content = response.content[0];
  if (content.type !== 'text') throw new Error('Beklenmeyen yanıt tipi');

  const jsonText = content.text.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
  // Model beklenen JSON yerine düz metin döndürebilir (nadir ama olur). Korumasız
  // parse ham "Unexpected token …" hatasını SSE ile danışmanın ekranına taşıyordu.
  let rawSummary: unknown;
  try {
    rawSummary = JSON.parse(jsonText);
  } catch {
    throw new Error('Görüşme özeti okunamadı — yapay zeka beklenen biçimde yanıt vermedi.');
  }
  const summary = enforceSummaryConsistency(normalizeSummary(rawSummary), history);

  const inputTokens  = response.usage?.input_tokens  ?? 0;
  const outputTokens = response.usage?.output_tokens ?? 0;
  const costUsd = Math.round(
    ((inputTokens / 1e6) * ANTHROPIC_INPUT_PER_MTOK + (outputTokens / 1e6) * ANTHROPIC_OUTPUT_PER_MTOK) * 1e6,
  ) / 1e6;

  return { summary, usage: { inputTokens, outputTokens, costUsd } };
}

export interface WhatsappThreadAnalysis {
  is_business_related: boolean;
  randevu_alindi: boolean;
  ilgi_seviyesi: 'yüksek' | 'orta' | 'düşük' | 'yok';
  ozet: string;
}

// Arama özetiyle aynı ilke: bir WhatsApp yazışmasının CRM'e "gerçek fırsat" olarak
// yansıması için danışmanın kendisi değil, bu analiz karar verir (bkz. leads.ts
// upsertLeadFromCallOutcome'daki asimetrik-risk yorumu — burada da SADECE ileri taşır).
export async function analyzeWhatsappThread(
  apiKey: string,
  customerName: string,
  messages: Array<{ direction: 'IN' | 'OUT'; body: string }>,
): Promise<{ analysis: WhatsappThreadAnalysis; usage: { inputTokens: number; outputTokens: number; costUsd: number } }> {
  if (!apiKey) throw new Error('Anthropic API key tanımlanmamış (Ayarlarım sayfasından ekleyin)');
  const client = new Anthropic({ apiKey });
  const threadText = messages
    .map(m => `${m.direction === 'IN' ? 'Müşteri' : 'Danışman'}: ${m.body}`)
    .join('\n');

  const response = await client.messages.create({
    model: 'claude-haiku-4-5-20251001',
    max_tokens: 300,
    system: `Sen bir emlak danışmanının WhatsApp yazışmalarını analiz eden bir CRM asistanısın.
Sana verilen yazışmayı analiz edeceksin ve SADECE geçerli JSON döndüreceksin, başka hiçbir şey yazmayacaksın.`,
    messages: [
      {
        role: 'user',
        content: `Aşağıdaki WhatsApp yazışmasını analiz et. Müşteri: ${customerName}

Yazışma:
${threadText}

SADECE bu JSON formatında döndür:
{
  "is_business_related": true|false,
  "randevu_alindi": true|false,
  "ilgi_seviyesi": "yüksek|orta|düşük|yok",
  "ozet": "1 cümle"
}

ALAN KRİTERLERİ:

is_business_related — HER ŞEYDEN ÖNCE bunu belirle, diğer alanlar buna bağlı:
- true: Yazışma emlak/mülk/randevu ile ilgili GERÇEK bir müşteri iletişimi — soru, fiyat,
  konum, gezme talebi, ilan hakkında herhangi bir şey
- false: Danışmanın KİŞİSEL hayatına ait bir yazışma — arkadaş/aile/tanıdık sohbeti, iş
  dışı teşekkür/rica/sohbet, eşya/randevu gibi konular emlakla İLGİSİZSE (örn. "minik
  adaptörü sende unuttum", "bugünkü destek için teşekkürler" gibi mesajlar — bunlar
  emlak müşterisi DEĞİL, danışmanın tanıdığı biri). ŞÜPHEDE KALDIĞINDA (konu net değilse
  ama en ufak bir emlak/mülk/randevu ipucu varsa) true seç — burada asimetri TERSİNE
  döner: false'u yanlış seçmenin bedeli gerçek bir müşterinin CRM'e hiç girmemesi, true'yu
  yanlış seçmenin bedeli sadece boşa bir "orta/yüksek ilgi" etiketi.
- is_business_related=false İSE randevu_alindi HER ZAMAN false, ilgi_seviyesi HER ZAMAN
  "yok" olmalı — konu ne kadar sıcak/samimi olursa olsun, iş dışıysa CRM'e yansımamalı.

randevu_alindi:
- true: Müşteri bir görüşme/randevu/mülk gezme teklifini AÇIKÇA kabul etti
- false: Henüz kabul yok, sadece soru soruyor, ya da hiç yanıt yok

ilgi_seviyesi:
- "yüksek": randevu_alindi=true İSE HER ZAMAN "yüksek" — YA DA müşteri aktif soru soruyor,
  detay istiyor, fiyat/konum/randevu ile ilgileniyor
- "orta": Kısa/nötr yanıtlar veriyor ama konuşmayı tamamen kapatmadı, "düşüneyim" gibi
- "düşük": Kısa, ilgisiz görünen tek kelimelik yanıtlar ("ok", "tamam") — net red değil
- "yok": Hiç yanıt yok (sadece danışmandan giden mesaj var), net bir "ilgilenmiyorum"/"yanlış
  numara" cevabı, yazışma çok kısa/anlamsız (tek bir "Merhaba" gibi) ve karar verecek içerik
  yok, YA DA is_business_related=false

ozet: Yazışmanın şu anki durumunu 1 cümleyle özetle.`,
      },
    ],
  });

  const content = response.content[0];
  if (content.type !== 'text') throw new Error('Beklenmeyen yanıt tipi');

  const jsonText = content.text.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
  let analysis: WhatsappThreadAnalysis;
  try {
    analysis = JSON.parse(jsonText) as WhatsappThreadAnalysis;
  } catch {
    throw new Error('Yazışma analizi okunamadı — yapay zeka beklenen biçimde yanıt vermedi.');
  }
  // Modele güvenmek yerine deterministik olarak zorla (enforceSummaryConsistency ile aynı
  // ilke) — is_business_related=false ise ne kadar "sıcak" bir yazışma olursa olsun CRM'e
  // asla yansımamalı, model bunu unutup ilgi_seviyesi'ni yanlış doldursa bile.
  if (!analysis.is_business_related) {
    analysis.randevu_alindi = false;
    analysis.ilgi_seviyesi = 'yok';
  } else if (analysis.randevu_alindi) {
    analysis.ilgi_seviyesi = 'yüksek';
  }

  const inputTokens  = response.usage?.input_tokens  ?? 0;
  const outputTokens = response.usage?.output_tokens ?? 0;
  const costUsd = Math.round(
    ((inputTokens / 1e6) * ANTHROPIC_INPUT_PER_MTOK + (outputTokens / 1e6) * ANTHROPIC_OUTPUT_PER_MTOK) * 1e6,
  ) / 1e6;

  return { analysis, usage: { inputTokens, outputTokens, costUsd } };
}
