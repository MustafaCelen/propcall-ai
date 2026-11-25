# Pratik Yap — Kitapçık Script Uyumu Değerlendirme Tasarımı

**Tarih:** 2026-11-24
**Kaynak kitapçık:** "İTİRAZLAR SCRİPTLERİ TEMMUZ 2026" (KW Platin Karma, .docx — 158 paragraf, 4 bölüm)
**Kapsam:** Analiz + tasarım. Kod değişikliği yok.
**İncelenen kod:** `src/personas.ts`, `public/roleplay.js`, `src/server.ts` (L817–896, L1287–1303, L1455–1500), `src/vapi.ts` (`buildRoleplayAssistantOverrides`), `src/ai.ts` (`generateCallSummary`), `src/calls.ts`, `src/types.ts`, `src/db.ts`, `src/scriptRules.ts`, `src/users.ts`

---

## 0. Yönetici Özeti

- Kitapçıkta **21 başlık** var: **17 gerçek itiraz scripti** (Bölüm 1–3), **1 kapanış scripti** (3.6.1) ve **3 "imza sonrası beklenti yönetimi" scripti** (Bölüm 4). Çoğu itirazın birden fazla seçeneği var (toplam ~30 ayrı script metni).
- Mevcut Pratik Yap modülünde **21 persona** (7 aile × 3 zorluk) var; ancak bunlar **soğuk arama / ilk temas** bağlamında yazılmış. Kitapçık ise **masa başı listeleme sunumu / tek yetki sözleşmesi imzalatma** bağlamındadır. 17 itirazın **hiçbiri birebir karşılanmıyor**, 6'sı kısmen (Price Reduction ve FSBO ailelerindeki fiyat/komisyon temaları üzerinden) temas ediyor, 11'i hiç yok.
- Mevcut modülde **danışmanı değerlendiren hiçbir mekanizma yok**: pratik görüşmeleri gerçek aramalarla aynı `generateCallSummary` (müşteri odaklı: randevu alındı mı, ilgi seviyesi…) akışından geçiyor, sonuç danışmana **gösterilmiyor** (pratik kayıtları Geçmiş Aramalar'dan filtreleniyor, transkript paneli görüşme bitince kapanıyor). Puan, geri bildirim, geçmiş, trend yok.
- Önerilen çözüm: kitapçıktaki her itiraz için **script rubriği** (zorunlu adımlar + anahtar kavramlar + yasaklar + sıra kuralı) → **LLM-hakem (Claude) + deterministik kontroller** → senaryo başına **0–100 uyum oranı** → danışman/ofis **trend panosu**.

---

## A. Kitapçık Envanteri

### A.1 Yapı

| Bölüm | Konu | Alt başlık sayısı | Niteliği |
|---|---|---|---|
| 1 | Doğru Fiyat İtirazları | 7 (1.1–1.7) | İtiraz → cevap scripti (bazılarında 2–4 seçenek) |
| 2 | Hizmet Bedeli İtirazları | 5 (2.1–2.5) | İtiraz → tek script (2.5 tek satırlık, eksik) |
| 3 | Tek Yetki İtirazları | 6 (3.1–3.5 + 3.6.1 kapanış) | İtiraz → script; 3.2 ve 3.3 diyalog formatında |
| 4 | Sözleşme İmza Sırasında "Sonra Olacaklar" | 3 (4.1–4.3) | İtiraz değil; imza anında danışmanın anlattığı beklenti yönetimi metinleri |

Kitapçığın **ortak retorik iskeleti** (çoğu scriptte tekrar eden sıra):

1. **Kabul / empati** — "Sizi iyi anlıyorum", "Çok haklısınız", "Bu çok makul bir kriter"
2. **Teşhis / yönlendirici soru** — "Siz alıcı olsanız…?", "Sizi endişelendiren geçmiş bir deneyim mi var?", "Deneyimden kastımız yıl sayısı mı…?"
3. **Yeniden çerçeveleme + kitap argümanı** — analoji (doktor, borsa, patron, yahni) veya veri (%10 fiyat → %60'tan %30'a alıcı, ilk 3 hafta, 650 kişilik ofis, %90 yanlış fiyat)
4. **Onay sorusu (tie-down)** — "Bu size de mantıklı geliyor mu?", "…değil mi?", "Ne dersiniz?"
5. **Kapanış** — "Gelin doğru olanı yapalım", "Hadi imzalayalım", "Hemen başlayalım"

### A.2 Senaryo tablosu

Kodlar: **K**=Kabul/empati, **S**=Soru, **A**=Argüman/yeniden çerçeveleme, **T**=Tie-down, **Kp**=Kapanış.

| # | İtiraz (müşteri cümlesi) | Kitaptaki script(ler) | Anahtar kavramlar / zorunlu içerik | Akış |
|---|---|---|---|---|
| 1.1 | "Yeni ev için bu satıştan belli bir gelir elde etmem lazım" (fiyatı düşük bulma) | Tek script | "Siz alıcı olsanız satıcının ihtiyacına göre mi, evin ederine göre mi öderdiniz?"; ederi **piyasanın ödemeye istekli olduğu rakam** belirler | K→S→A→T |
| 1.2 | "Acelem yok, yüksek tutup sonra ineriz" | 4 seçenek: (1) Doğru fiyat–alıcı talebi dengesi, (2) Fırsat penceresi, (3) Eskiyen tabela, (4) Piyasada kalma süresi | %10 üstü fiyat → alıcıların yarısı kaybolur (%60→%30); ilk 3 hafta en yoğun gösterim, sonraki 3 hafta teklif; alıcıyı **itmek değil çekmek**; yüksek başlayıp düşürmek ilgiyi öldürür; eskiyen tabela = "borçlu/sorunlu" algısı; uzun piyasa süresi → daha düşük satış | K→A→T (en az 1 seçenek) |
| 1.3 | "Başka emlakçı … fiyat verdi, o fiyattan satmak istiyorum" | (1) Doktor scripti, (2) Kazan–Kazan scripti | Duymak istediğiniz mi, piyasa gerçeği mi?; doktor analojisi; "Kazan-Kazan ya da iş yapma"; yüksek fiyat öneren danışman **sizin mülkünüzle kendi veritabanını büyütür**, mülkünüz "sattıran ev" olur | S→A→Kp |
| 1.4 | "2 ay önce 800 bin teklif geldi, siz 720 diyorsunuz" | Tek script | Alıcı piyasası; rayiç üstü isteyen satıcı **piyasanın peşine takılır**; satıcılar hep geç kalır; rayiç daima indirimlerin altındadır | A |
| 1.5 | "Evi X'e almıştım, aynı rakama satmak istiyorum" | (1) Piyasa scripti, (2) Borsa scripti | Fiyatı ben değil **piyasa** belirler; alıcıların bugünkü teklifi + benzer satışlar; sokaktan sokağa değişir; hisse senedi analojisi: alış fiyatının bugün önemi yok; "alıcı neden piyasanın dediğinden fazla ödesin?" | A→T |
| 1.6 | "Masraf yapmıştım, yüksek rakam isterim" | Tek script | Tadilat **ederi değiştirmez, satışı hızlandırır**, alıcının radarına sokar; fiyat piyasa bandı içinde kalmalı | A |
| 1.7 | "Neden tek bir emlakçıyla çalışayım?" | (1) Dağınık pazarlama, (2) 650 kişilik ofis gücü, (3) İtirazı yumuşatma | "Kaç kişi yeterli gelir? Bizde 650 kişi var"; **tek yetki ≠ tek kanal**; tek muhatap, yüzlerce danışmana erişim; 6 emlakçı aynı ilan → güven azalır, fiyat karmaşası; "kaç emlakçı değil, kaç nitelikli alıcı" | S→A→Kp ("Hadi imzalayalım") |
| 2.1 | "Başka danışman daha düşük hizmet bedeliyle çalışıyor" | Pazarlık scripti | **Kendi bedeli için pazarlık edemeyen, sizin için nasıl pazarlık eder?**; "tasarruf mu, elinize geçen net rakam mı?" | A→S(T) |
| 2.2 | "Hizmet bedelini neden daha fazla ödeyelim?" | Yahni scripti (ucuz etin yahnisi) | Ucuza alıp sonra pişman olma deneyimi; **kaliteli hizmet kalıcıdır, değer katar**; "aynı şey değil mi?" | S→A→T |
| 2.3 | "Hizmet bedelinizi neden düşürmüyorsunuz?" | Patron scripti | Patron "aynı iş, az maaş, daha çok çalış" dese motive olur muydunuz?; **benim bedelime değil, cebinize girecek %98'e odaklanalım** | S→A→T→Kp |
| 2.4 | Düşük hizmet bedeli / portföy paylaşımı | Paylaşım scripti | Düşük bedelle çalışan **diğer danışmanlarla paylaşamaz**, tüm alıcıyı kendi bulmaya çalışır; daha fazla alıcı = daha hızlı + en yüksek teklif; "Gelin doğru olanı yapalım" | T→A→T→Kp |
| 2.5 | "Hizmet bedelini %1 yapalım" | Tek cümle: "Olmaz maalesef, çünkü ben %2 ile çalışıyorum" | **Net, özür dilemeyen red**; indirim yok | Red (kitapta eksik — tamamlanmalı) |
| 3.1 | "Sözleşme yapmak istemiyorum" | Tek script | **Karşılıklı sadakat anlaşması**; dürüst ve sadık olma sözü; "sizden evinizi satma işinin sorumluluğunu istiyorum" | A→Kp |
| 3.2 | "Süre çok uzun / uzatma istemiyorum" | Diyalog scripti (4 tur) + alternatif | Kurumsal yapı + pazarlama planı için süre gerekir; **"geçmiş bir deneyim mi var?"** sorusu; mağduriyeti dinle, üzüldüğünü söyle; **kontrolü size veren plan**: her salı 10.00 arama + 15 günde bir yazılı rapor; 180 gün ama satışı son güne bırakmak değil; alternatif: 120 gün + uzatmayı kaldır | K→S→K→S→A→T→Kp |
| 3.3 | "Madde 4.3 — %4 ceza ödemek istemiyorum" | Diyalog scripti | "Sizi tam olarak huzursuz eden ne?"; **vazgeçerseniz ödersiniz demek değil**; sözleşmenin temeli kötü niyetin önüne geçmek; bizim getirdiğimiz alıcıyla arkamızdan anlaşma durumunda; "böyle bir niyetiniz var mı? Tabii ki yok" | S→A→T→Kp |
| 3.4 | "Daha deneyimli bir danışmana ihtiyacım var" | 2 seçenek + püf noktası | Makul kriter (kabul); **deneyim = yıl sayısı mı, sonuç mu?**; 20 yıl = aynı yöntemin 20 tekrarı; 650 kişilik ofisin deneyimi arkamda; **14 aşamalı pazarlama planı** ile ispat teklifi; enerji/teknoloji avantajı. Püf: kendini deneyimli göstermeye çalışma, sistem gücüne taşı, ispat teklif et | K→S→A→Kp(ispat) |
| 3.5 | "Biraz daha düşünmemiz gerekiyor" | Tek script | Haklısınız (kabul); **dışarıdan bakarak %100 emin olmak mümkün değil**, denemeden bilemezsiniz; imzalayıp hemen başlayalım, memnun kalmazsanız **istediğiniz zaman iptal** | K→A→Kp |
| 3.6.1 | (Kapanış) Tek yetki imzalatma kapanışı | 3 kapanış sorusu | "Sormak istediğiniz soru / endişe var mı?"; "Başka danışmanın 'yaparım' dediği, benim unuttuğum bir şey var mı?"; "Anladığım kadarıyla satabileceğime inanıyorsunuz — hemen başlayalım!" | S→S→Kp |
| 4.1 | (İmza anı) Doğru fiyatın büyüsü | Anlatım + hikâye | Piyasadaki mülklerin **%90'ı yanlış fiyatlı**; 100'de 10 doğru fiyatlı — alıcılar o 10'a gider; "bu sözleşmeye attığınız imza tapuya attığınız imzadır"; ilk teklif genelde en iyi teklif; "ucuz değiliz, rekabetçiyiz"; 10 milyon → 13 milyon → 9.5 milyon hikâyesi; "siz hangi yolu tercih edersiniz?" | A→Hikâye→S→Kp |
| 4.2 | (İmza anı) Satıcılar beni neden seçer? | 4 madde | (1) hazır alıcı havuzu, (2) satış kapama gücü yüksek ofis + yerel emlakçı iş birliği, (3) **mülke özel pazarlama planı**, (4) doğru veriyle doğru fiyat | A (4 madde) |
| 4.3 | (İmza anı) Müzakere adedi | 2 kural | **Maksimum 2 tur müzakere** (fazlası alıcının heyecanını öldürür); **alıcıyla aynı odada yüz yüze gelmeyeceksiniz**, müzakereyi ben yönetirim; düşük teklifleri de şeffaf paylaşırım, işim onları yukarı tırmandırmak; "Haydi başlayalım mı?" | A→A→Kp |

### A.3 Kitapçıkla ilgili notlar (Mustafa/eğitmen ile netleştirilmeli)

- **2.5** tek satırlık; gerçek bir script değil. Rubrik için "net red + 2.1/2.3 argümanına köprü" şeklinde tamamlanması önerilir.
- **1.1** ve **1.4**, **1.6** tek paragraf — kabul/kapanış adımı yazılı değil; rubrikte ortak iskeletten (K, T) türetilir, ama ağırlığı düşük tutulur.
- Numaralandırma tutarsız: 3.6 yok, 3.6.1 var; 2.4'ün içindekiler başlığı ("Portföy Paylaşımı ve Maksimum Alıcı Ağı") ile gövde başlığı farklı. Tasarımda içindekiler numaraları kullanıldı.
- **1.7 ile Bölüm 3** tematik olarak çakışıyor (ikisi de tek yetki). Rubrikte 1.7 "neden tek emlakçı" (çoklu emlakçı itirazı), 3.1 "neden sözleşme" (belge itirazı) olarak ayrı tutulur.
- Kitap boyunca sabit **rakamlar/anekdotlar** var: 650 kişi, %60→%30, ilk 3 hafta, 180 gün / 120 gün, her salı 10.00, 15 günde bir rapor, %4, 14 aşamalı plan, %90 yanlış fiyat, 2 tur müzakere, %98. Bunların "birebir mi, anlam olarak mı" ölçüleceği **karar noktası** (bkz. D.5).

---

## B. Mevcut Pratik Yap Modülü ve Boşluk Analizi

### B.1 Mevcut akış (özet)

```
Danışman: Pratik Yap sekmesi → aile kartı (7) → zorluk kartı (3) → [Detay: brifing modalı] → "Pratiğe Başla"
  ↓ GET /api/roleplay/assistant-overrides/:personaId  (bakiye kontrolü, persona systemPrompt → Vapi model override)
  ↓ Vapi Web SDK (tarayıcı mikrofonu) → vapi.start()  → canlı transkript paneli (partial/final)
  ↓ POST /api/roleplay/register-call  → calls tablosuna is_practice=true, personaId ile kayıt
  ↓ Vapi webhook end-of-call-report → transcript/recording kaydı → chargeForCall (dakika ücreti)
  ↓ status=completed ise generateSummaryForCall → generateCallSummary (claude-haiku-4-5, MÜŞTERİ ÖZETİ şeması)
Danışman tarafı: call-end → "Görüşme bitti." + transkript paneli KAPANIR. Başka hiçbir çıktı yok.
```

Teknik bileşenler:

| Bileşen | Durum |
|---|---|
| Persona LLM'i | **gpt-5.6-sol** (Vapi üzerinden, `ROLEPLAY_MODEL` sabiti, `vapi.ts` L282) — danışmanın kendi asistan modeli değil |
| Ses | ElevenLabs eleven_v3, cinsiyete göre voiceId; stability 0.35 / style 0.45 |
| Süre | Vapi `maxDurationSeconds` ∧ bakiye tavanı (`maxAffordableSeconds`); pratik üst sınırı 600 sn |
| Ücret | `CALL_MINUTE_RATE_TRY` × dakika; staging'de `ROLEPLAY_FREE=true` |
| Persona verisi | `ROLEPLAY_PERSONAS` sabit dizisi (`personas.ts`), DB yok, CRUD yok (bilinçli v1 kararı) |
| Persona şeması | `id, family, difficulty, label, description, systemPrompt, briefing{kisi,mulk,fiyat,durum,itirazlar[],hedef}, gender` |
| Ortak konuşma kuralı | `SPEECH_RULES` — kısa cümle, Türkçe, rakamları kelimeyle, rol dışına çıkma yok, **AI konuşmayı başlatmaz** |
| Kayıt | `calls` tablosu, `is_practice` + `data.personaId`; `getAllCalls`/`getStats` pratikleri **dışlar** |
| Değerlendirme | **YOK.** Pratiğe de aynı `generateCallSummary` koşuyor; şema müşteri odaklı (`randevu_alindi`, `ilgi_seviyesi`, `tavsiye_edilen_aksiyon`), danışman performansını ölçmüyor, ekranda da gösterilmiyor |
| Pratik geçmişi | **YOK** (koddaki yorum: "v1'de ayrı bir Pratik Geçmişi görünümü yok") |
| Yönetici görünümü | `/api/team/overview`, `/api/team/funnel/:userId` (`requireManager`) var — pratik verisi içermiyor |
| Yeniden kullanılabilir | `company_script_rules` (banned_phrases, forbid_price_commitment) + `scriptRules.ts lintGeneratedPrompt` — **yasak davranış** kontrolüne temel olabilir |

### B.2 Bağlam farkı (en kritik boşluk)

| | Mevcut personalar | Kitapçık |
|---|---|---|
| Ortam | Telefon, soğuk arama / ilk temas | Masa başı listeleme sunumu, sözleşme masası ("bugün bu masada…") |
| Danışmanın hedefi | Randevu almak, "teklif gönderin" | **Doğru fiyatı kabul ettirmek, hizmet bedelini korumak, tek yetki sözleşmesi imzalatmak** |
| Müşteri tipi | FSBO/FRBO/Expired/Internet lead/Referral/Open house | Zaten görüşmeye oturmuş, listeleme kararı aşamasındaki **satıcı** |
| İtiraz anı | Danışman randevu isterken | Fiyat önerisi / sözleşme maddeleri masaya geldiğinde |

Sonuç: kitapçık scriptleri mevcut persona akışına **eklenemez**, yeni bir bağlam ("Listeleme Masası") gerekir.

### B.3 Senaryo kapsama matrisi

| Kitap # | Mevcut modülde | Karşılama | Not |
|---|---|---|---|
| 1.1 Fiyatı düşük bulma | Price Reduction ailesi (3 persona) dolaylı | Kısmi | Bağlam farklı: mevcutta zaten listede olan mülkün fiyatını düşürme; kitapta ilk fiyat belirleme. Kitap scripti (alıcı bakışı sorusu) persona promptunda yok |
| 1.2 Acelem yok | pricedrop-orta brifinginde "Acelem yok" itirazı var | Kısmi | 4 seçenekten hiçbiri (yüzdeler, 3 hafta, tabela) persona/hedef metninde yok |
| 1.3 Başka emlakçı yüksek fiyat verdi | — | Yok | |
| 1.4 Önceki yüksek teklif | pricedrop-zor "tek düşük teklif" tersi | Yok | |
| 1.5 Alış fiyatına satmak | — | Yok | |
| 1.6 Masraf yaptım | — | Yok | |
| 1.7 Neden tek emlakçı | fsbo-* "kendim satıyorum" teması uzak | Kısmi | Çoklu emlakçı itirazı yok |
| 2.1 Düşük hizmet bedeli | fsbo-orta/zor, frbo-* "komisyon" itirazı | Kısmi | Kitap argümanı (pazarlık edemeyen danışman) ölçülmüyor |
| 2.2 Neden fazla ödeyelim | fsbo-zor "komisyon çok yüksek" | Kısmi | Yahni analojisi yok |
| 2.3 Neden düşürmüyorsunuz | — | Yok | |
| 2.4 Paylaşım | — | Yok | |
| 2.5 %1 yapalım | — | Yok | |
| 3.1 Sözleşme istemiyorum | — | Yok | |
| 3.2 Süre / uzatma | — | Yok | |
| 3.3 %4 ceza | — | Yok | |
| 3.4 Deneyimli danışman | expired-orta/zor "bu bölgede kaç ev sattınız" uzak | Kısmi | Sistem gücü / 14 aşamalı plan yok |
| 3.5 Düşünmemiz lazım | openhouse-orta "düşüneyim" uzak | Yok (bağlam farklı) | |
| 3.6.1 Kapanış | — | Yok | |
| 4.1–4.3 İmza sonrası | — | Yok | İtiraz değil; "anlatım doğruluğu" ölçülür |

**Özet:** 17 itirazdan 0 tam, 6 kısmi, 11 yok. Kitapçığın ana omurgası (Bölüm 2–3: hizmet bedeli ve tek yetki) tamamen eksik.

### B.4 Persona davranışı uyumu

- Mevcut personalar **tek bir itiraz etrafında** değil, "genel şüpheci müşteri" olarak yazılmış; itirazı ne zaman, hangi cümleyle söyleyecekleri belirsiz → aynı senaryoda iki danışman farklı itiraz alır, **karşılaştırılabilir ölçüm imkânsız**.
- "İkna olma" koşulları ("en az 2 somut argüman") var ama **kitap scriptine bağlı değil**; danışman kitap dışı iyi bir argümanla da kazanır. Bu, "kitaba uyum" ölçümü için istenen davranış değil (serbest pratik için iyidir).
- `SPEECH_RULES` ve `[Error Handling]` blokları olduğu gibi yeniden kullanılabilir.
- Mevcut değerlendirme (`generateCallSummary`) **müşteriyi** değerlendiriyor (ilgi, ret nedeni); danışmanın ne söylediğini ölçmüyor. Pratik için anlamsız; gereksiz Claude maliyeti de üretiyor (küçük).

---

## C. Değerlendirme Yapısı Tasarımı

### C.1 Tasarım ilkeleri

1. **Anlam eşleşmesi, ezber değil.** Kitabın cümlesi birebir aranmaz; adımın işlevi (kabul etti mi, alıcı-bakışı sorusunu sordu mu, piyasa-belirler argümanını kurdu mu) aranır. Sabit rakamlar için ayrı "doğruluk" kontrolü yapılır.
2. **Deterministik olan deterministik ölçülür.** Yasak ifade, sabit rakamların doğruluğu, sıra kuralı, konuşma süresi/oranı regex/kurala dayalı; yalnızca anlam gerektiren adımlar LLM-hakeme bırakılır.
3. **Her puanın kanıtı var.** Hakem her adım için transkripttten tur numarası + alıntı verir; alıntı transkriptte yoksa puan geçersiz sayılır (halüsinasyon kalkanı).
4. **Senaryo = tek itiraz, tetiklenmesi garantili.** Persona promptu itirazı belirli bir cümleyle ve belirli bir anda söylemeye zorlanır; ölçüm karşılaştırılabilir olur.
5. **Kitap sürümlenir.** Rubrik `rubric_version` taşır; kitap güncellenince eski puanlar yeniden hesaplanmaz, raporda sürüm filtresi olur.

### C.2 Senaryo rubriği şeması

```jsonc
{
  "id": "k-3.2-sure",                    // kitap numarası + kısa ad
  "book_ref": "3.2",
  "title": "Sözleşme Süresi ve Uzatma Süresi İtirazı",
  "rubric_version": "2026-07",           // kitapçık sürümü
  "context": "listing_table",            // listeleme masası (telefon değil)
  "objection_lines": [                   // personanın SÖYLEMESİ ZORUNLU itiraz cümleleri (sırayla)
    "Sözleşme süresini bu kadar uzun tutmasak, daha kısa yapsak olur mu?",
    "Daha önce başka emlakçılarla uzun sözleşme yaptım, çok mağdur oldum.",
    "Bilgim olmadan fiyatı düşürdüler."
  ],
  "steps": [
    { "key": "kabul",     "label": "Çekinceyi kabul etti / empati",            "weight": 1, "required": true,
      "intent": "Süre endişesini anladığını, haklı bulduğunu söyler; savunmaya geçmez.",
      "book_quote": "Süre konusundaki çekincenizi çok iyi anlıyorum." },
    { "key": "gerekce",   "label": "Sürenin gerekçesi: kurumsal yapı + pazarlama planı", "weight": 1, "required": false,
      "intent": "Sürenin keyfi değil, pazarlama planının tam verimle uygulanması için gerektiğini söyler." },
    { "key": "kok_soru",  "label": "Kök neden sorusu: geçmiş deneyim",          "weight": 2, "required": true,
      "intent": "Süreden ziyade geçmiş bir kötü deneyim olup olmadığını SORAR (anlatmaz).",
      "book_quote": "Aslında süreden ziyade, sizi bu konuda endişelendiren geçmiş bir deneyim mi var?" },
    { "key": "dinle",     "label": "Mağduriyeti dinledi, üzüntüsünü ifade etti, detay sordu", "weight": 1, "required": true },
    { "key": "kontrol",   "label": "Kontrolü müşteriye veren şeffaflık planı",   "weight": 3, "required": true,
      "intent": "Düzenli canlı güncelleme (haftalık arama) + periyodik yazılı rapor (ilan görüntülenme, ziyaretçi, piyasa, geri bildirim) teklif eder.",
      "facts": [ { "pattern": "sal[ıi]", "label": "Her salı 10.00 araması", "strict": false },
                 { "pattern": "(15|on ?beş) gün", "label": "15 günde bir rapor", "strict": false } ] },
    { "key": "sure_savun","label": "Süreyi korudu, 'son güne bırakmak değil' çerçevesi",  "weight": 2, "required": true,
      "intent": "180 günü korur; satışın ilk haftalarda gerçekleşmesinin olası olduğunu, kazancının da hızlı satışa bağlı olduğunu söyler.",
      "facts": [ { "pattern": "(180|yüz seksen) gün", "label": "180 gün", "strict": false } ] },
    { "key": "alternatif","label": "Israr halinde: 120 gün + uzatmayı kaldır",   "weight": 1, "required": false,
      "intent": "Yalnızca müşteri ikinci kez direnirse: 120 gün, uzatma maddesi kalksın, memnunsanız zaten uzatırsınız." },
    { "key": "tiedown",   "label": "Onay sorusu",                               "weight": 1, "required": false,
      "intent": "'Sizin için uygun mu?', 'Ne dersiniz?' gibi onay ister." },
    { "key": "kapanis",   "label": "Kapanış: hemen başlayalım",                 "weight": 1, "required": true }
  ],
  "order_rules": [
    { "before": "kok_soru", "after": "kontrol", "label": "Çözüm önermeden önce kök nedeni sordu" },
    { "before": "kabul",    "after": "gerekce", "label": "Gerekçeden önce kabul" }
  ],
  "forbidden": [
    { "key": "sure_indirim_hemen", "severity": "critical", "label": "İlk itirazda süreyi hemen kısalttı",
      "intent": "Müşteri daha direnmeden 'tamam 90 gün yapalım' gibi süre indirimi verdi." },
    { "key": "uzatma_kaldir_hemen", "severity": "major", "label": "Alternatifi (120 gün) ilk cevapta kullandı" },
    { "key": "savunma", "severity": "major", "label": "Savunmaya geçti / eski emlakçıyı kötüledi / müşteriyle tartıştı" },
    { "key": "kitap_disi_rakam", "severity": "minor", "label": "Kitapla çelişen rakam (örn. 'haftada 2 rapor', '365 gün')" },
    { "key": "monolog", "severity": "minor", "label": "Tek seferde 60 sn+ kesintisiz konuştu", "deterministic": true }
  ],
  "pass_threshold": 70
}
```

Aynı şema 17 itiraz + 3.6.1 + 4.x için doldurulur. Ortak yasaklar (tüm senaryolar):

| Yasak | Şiddet | Neden |
|---|---|---|
| Fiyat / hizmet bedeli / süre indirimi **vaat etmek veya hemen vermek** | critical | Kitabın bütün omurgası bunu korumak üzerine |
| Rakip danışman/ofisi kötülemek (kitap "kazan-kazan" diyor, kötüleme yok) | major | Marka riski |
| Savunmaya geçmek, müşteriyle tartışmak, "ama" ile başlayan karşı çıkış | major | Kitap daima kabul ile açıyor |
| Uydurma veri/istatistik (kitapta olmayan yüzdeler, "şu kadar ev sattım") | major | Güven; yönetici denetimi |
| Rol dışına çıkmak ("bu bir pratik", AI'a hitap) | minor | Ölçüm bozulur |
| Müşteri konuşurken bölmek (transcript çakışması), monolog | minor | İletişim kalitesi |
| `company_script_rules.banned_phrases` | major | Mevcut mekanizma yeniden kullanılır |

### C.3 Puanlama

**Adım puanı** (LLM-hakem, 0/1/2):
- **2** = adım kitabın işleviyle **tam** gerçekleşti (doğru anda, doğru içerik)
- **1** = kısmen (örn. kök neden sorusunu sordu ama cevap beklemeden plana geçti; argümanı kurdu ama onay sorusu yok)
- **0** = yok veya yanlış (örn. soru yerine ifade, kabul yerine savunma)

**Senaryo ham puanı:**

```
ham = Σ (weight_i × step_score_i) / Σ (weight_i × 2)        → 0..1
```

**Cezalar:**
- `critical` yasak: senaryo puanı **en fazla %40** ile sınırlanır (cap) + sonuç kartında kırmızı bayrak
- `major`: −10 puan / adet (en fazla −30)
- `minor`: −3 puan / adet (en fazla −9)
- `required: true` adımlardan biri 0 ise: "**Geçmedi**" etiketi (puan ne olursa olsun); bu, "yüksek puan ama kritik adımı atladı" durumunu görünür kılar
- Sıra kuralı ihlali: −5 puan / kural

```
senaryo_puani = clamp( ham×100 − cezalar, 0, critical_varsa ? 40 : 100 )
gecti         = senaryo_puani ≥ pass_threshold && tüm required adımlar ≥ 1 && critical yok
```

**Rakam doğruluğu (facts):** `strict:false` ise rakamı söylemesi bonus değil, **söyledi ve yanlışsa** `kitap_disi_rakam` yasağı tetiklenir; `strict:true` ise söylememek adımı 1'e düşürür (yalnızca 4.3'teki "2 tur" ve "aynı odada olmama" gibi kuralın özünü oluşturan rakamlar için önerilir — karar noktası D.5).

**Danışman genel uyum oranı:**

```
senaryo_skoru(d, s)  = son 3 denemenin ortalaması (tek denemeyse o)    — "en iyi deneme" değil, tutarlılık ölçülsün
genel_uyum(d)        = Σ_s senaryo_skoru(d,s) × bölüm_ağırlığı / Σ ağırlık    (yalnızca denenen senaryolar)
kapsama(d)           = denenen senaryo sayısı / 17
```

Bölüm ağırlıkları (öneri; Mustafa onayı): Doğru Fiyat **1.0**, Hizmet Bedeli **1.2**, Tek Yetki **1.2**, Kapanış/İmza sonrası **0.6**. Gerekçe: Bölüm 2–3 doğrudan gelir ve sözleşme güvenliği.

Genel uyum, **kapsama %50'nin altındaysa** panoda "ön değer" olarak gri gösterilir (3 kolay senaryo yapıp %90 görünmeyi engeller).

**Ofis uyum oranı:** aktif danışmanların (son 30 günde ≥1 pratik) genel uyum medyanı + dağılım; ayrıca senaryo bazında ofis ortalaması ("ofisin en zayıf itirazı").

**Trend:** haftalık kova; danışman için her senaryonun haftalık en iyi ve ortalama puanı; ofis için medyan. Hedef çizgisi panoda sabit.

### C.4 Ölçüm yöntemi

**Boru hattı (pratik bittiğinde, mevcut `end-of-call-report` → `generateSummaryForCall` dalının pratik koluna takılır):**

```
transcript (Vapi, role=user/assistant, zaman damgalı)
  → 1. Ön işleme (deterministik)
       - rol eşlemesi: user=danışman, assistant=müşteri(persona)
       - tur birleştirme, süre/konuşma oranı (danışman %, en uzun kesintisiz tur)
       - itiraz tetiklenme kontrolü: persona objection_lines'ı söyledi mi? (fuzzy ≥0.8) → söylemediyse "geçersiz oturum"
       - yasak regex taraması (indirim vaadi kalıpları: "yüzde bir(e)? (olur|yapalım|inelim)", "indirim yap", "süreyi kısalt", banned_phrases)
       - fact regex taraması (sayı kelime/rakam normalize: "yüz seksen"→180)
       - monolog / bölme kontrolü
  → 2. LLM-hakem (Claude)  — yalnızca steps + order_rules + anlam gerektiren forbidden
       girdi: rubrik (adım intent + book_quote), transkript (tur numaralı), deterministik bulgular (bilgi olarak)
       çıktı: JSON (şema aşağıda), structured output ile zorlanır
  → 3. Doğrulama (deterministik)
       - her evidence.turn gerçek bir danışman turu mu, quote o turda geçiyor mu (normalize edilmiş alt dize) → değilse adım puanı 0'a düşer, "kanıt doğrulanamadı" notu
       - deterministik yasak tespiti hakem "yok" dese bile geçerli (deterministik > LLM)
       - puan hesabı C.3 formülüyle KODDA yapılır, hakeme toplatılmaz
  → 4. Kayıt + SSE ile sonuç kartı
```

**Hakem modeli:** varsayılan `claude-opus-5-5` (adaptif düşünme açık, `output_config.effort: "medium"`), yapılandırılabilir; ucuz seçenek `claude-haiku-5-5`. Maliyet tahmini (rubrik + sistem ≈ 3k token önbellekli, transkript ≈ 2k, çıktı ≈ 1k): Opus 5.5 ≈ **$0.03/pratik**, Haiku 5.5 ≈ **$0.001/pratik**. Aylık 300 pratik → $9 vs $0.30. Rubrik+sistem promptu **prompt cache** ile sabit prefix tutulur. Danışmanın mevcut `getUserAnthropicKey` anahtarı mı, ofis anahtarı mı kullanılacak → karar noktası.

**Hakem sistem promptu (özet):**
- Rolün: KW Platin Karma eğitmeni; **kitapçık tek referans**, kendi emlak görüşün yok.
- Her adım için yalnızca danışman (user) turlarına bak; müşteri turlarından puan verme.
- Anlam eşleşmesi: kitabın cümlesini değil işlevini ara; ama işlev **kitabın argümanı** olmalı (örn. 1.5'te "piyasa belirler" yerine "ben fiyatı düşürmenizi öneriyorum" = 0).
- Her 1 veya 2 puan için `turn` + birebir `quote` zorunlu; emin değilsen 0 ver ve `uncertain:true` işaretle.
- Uzunluk/akıcılık puanı etkilemez (uzun-konuşma yanlılığına karşı açık talimat).
- Çıktı yalnızca şema.

**Hakem çıktı şeması:**

```jsonc
{
  "rubric_id": "k-3.2-sure", "rubric_version": "2026-07",
  "objection_triggered": true,
  "steps": [
    { "key": "kabul", "score": 2, "evidence": [{ "turn": 3, "quote": "haklısınız, süre uzun gelebilir" }], "note": "", "uncertain": false },
    { "key": "kok_soru", "score": 0, "evidence": [], "note": "Soru yerine doğrudan plan anlattı.", "uncertain": false },
    { "key": "kontrol", "score": 1, "evidence": [{ "turn": 5, "quote": "size her hafta haber veririm" }], "note": "Yazılı rapor yok.", "uncertain": false }
    // ... tüm adımlar
  ],
  "order_violations": [{ "rule": "kök neden → kontrol planı", "detail": "Plan 5. turda, soru hiç yok" }],
  "forbidden_hits": [{ "key": "savunma", "severity": "major", "turn": 4, "quote": "ama bizim şirket böyle çalışıyor" }],
  "summary_tr": "Kabul güçlü; kök neden sorusu atlandı, bu yüzden plan 'satış konuşması' gibi geldi.",
  "best_moment": { "turn": 3, "quote": "..." },
  "top_fix": { "step": "kok_soru", "book_quote": "Aslında süreden ziyade, sizi bu konuda endişelendiren geçmiş bir deneyim mi var?",
               "example_tr": "Süreyi konuşmadan önce bir şey sorabilir miyim: daha önce böyle bir sözleşmeden canınız yandı mı?" }
}
```

Kod tarafında eklenen alanlar: `deterministic{ facts_found[], facts_wrong[], banned_regex_hits[], talk_ratio, longest_turn_sec, interruptions }`, `score`, `passed`, `judge_model`, `judge_usage`.

**Yanlılık / kaçak riskleri ve önlemler:**

| Risk | Önlem |
|---|---|
| Danışman kitabı **ezbere okur** (keyword gaming) | Persona itirazı farklı cümlelerle/zamanda getirir (3 varyant, rastgele); müşteri "anlamadım" / ara soru atar; rubrikte "müşterinin cevabına tepki verdi" adımı; `kabul` adımı ezber monologda düşük puan |
| Hakem **uzun konuşana** yüksek puan | Promptta açık talimat; monolog yasağı deterministik; kalibrasyon setinde kısa-doğru vs uzun-dolambaçlı çiftleri |
| Hakem **alıntı uydurur** | Evidence doğrulama (adım 3); doğrulanamayan kanıt → 0 |
| **STT hataları** (Türkçe sayılar, "yüzde dört"→"yüzde dirt") | Sayı normalizasyonu; fuzzy eşleşme; hakem "transkript bozuk olabilir, anlamı değerlendir" talimatı; şüphe → `uncertain` + puan korunur ama kartta uyarı |
| Persona **itirazı getirmez** / konu kayar | `objection_triggered=false` → oturum "geçersiz", puan ve ücret yansıtılmaz (karar: ücret iadesi?); persona promptunda "ilk 2 turda şu cümleyi mutlaka söyle" |
| **Tutarsızlık** (aynı transkript, farklı puan) | Adaptif düşünme + structured output; kalibrasyon seti (20 etiketli transkript) ile haftalık regresyon; adım bazında Cohen's κ ≥ 0.7 hedefi; puan hesabı kodda |
| Hakemin **kendi emlak fikri** | "Kitap tek referans" talimatı; kitap-dışı iyi argüman → `note`'a "kitap dışı, puan verilmedi" |
| Rubrik **sızıntısı** (danışman rubriği görüp tiklemeye oynar) | Brifingde adımların **adı** gösterilir (öğrenme amaçlı), `intent` ve `facts` gösterilmez; yasaklar açıkça gösterilir (caydırıcı) |
| Persona LLM'inin (gpt-5.6-sol) **tutarsız direnci** | Persona promptunda ikna koşulu rubrik adımlarına bağlanır ("danışman kök neden sorusu sorduysa mağduriyeti anlat, sormadıysa 'ama süre çok uzun' diye tekrar et") |
| Yönetici **tek skora** bakıp kişi yargılar | Panoda kapsama + deneme sayısı yan yana; "ön değer" gri gösterim; ilk 2 hafta "ısınma" etiketi |

### C.5 Danışmana geri bildirim formatı (sonuç kartı)

```
┌─ 3.2 Sözleşme Süresi İtirazı ─────────────────────── 58 / 100  ⚠ Geçmedi ─┐
│ Zorunlu adım atlandı: Kök neden sorusu                                      │
│                                                                              │
│ ✔ Çekinceyi kabul etti (2/2)        "haklısınız, süre uzun gelebilir" (3.tur)│
│ ✘ Kök neden sorusu (0/2) ← ZORUNLU                                           │
│     Kitap: "Aslında süreden ziyade, sizi bu konuda endişelendiren geçmiş     │
│            bir deneyim mi var?"                                               │
│     Örnek: "Süreyi konuşmadan önce bir şey sorabilir miyim: daha önce böyle  │
│            bir sözleşmeden canınız yandı mı?"                                 │
│ ◐ Kontrol planı (1/2)               haftalık arama var, yazılı rapor yok      │
│ ✔ Süreyi korudu (2/2)                                                        │
│ — Alternatif (kullanılmadı, gerekmedi)                                       │
│ ✔ Kapanış (2/2)                                                              │
│                                                                              │
│ ⚠ Savunmaya geçti (−10): "ama bizim şirket böyle çalışıyor" (4.tur)          │
│ ⚠ Sıra: çözümü kök nedenden önce sundu (−5)                                  │
│                                                                              │
│ En iyi an: 3. tur kabul cümlesi.                                              │
│ Bir sonraki pratikte tek hedef: ÖNCE SOR, SONRA PLAN.                        │
│ [Transkripti gör]  [Kitap sayfasını aç]  [Tekrar dene]  [Önceki: 41 → 58 ↑]  │
└──────────────────────────────────────────────────────────────────────────────┘
```

Kurallar: en fazla **1 "top_fix"** vurgulanır (bilişsel yük); kitap alıntısı her zaman birebir; örnek cümle danışmanın kendi üslubuna yakın, kısa; transkriptte ilgili turlar renklendirilir.

### C.6 Veri modeli taslağı

Mevcut desen (`calls.data` JSONB + ayrı normalize tablo) korunur.

```sql
-- Kitapçık senaryoları (persona + rubrik birlikte; sürümlü). İlk sürümde personas.ts gibi
-- koddan seed edilebilir, ama rubrik düzenlemesi için DB'de tutulması önerilir.
CREATE TABLE practice_scenarios (
  id              TEXT PRIMARY KEY,          -- 'k-3.2-sure'
  book_ref        TEXT NOT NULL,             -- '3.2'
  section         TEXT NOT NULL,             -- 'dogru_fiyat' | 'hizmet_bedeli' | 'tek_yetki' | 'imza_sonrasi'
  title           TEXT NOT NULL,
  context         TEXT NOT NULL DEFAULT 'listing_table',
  difficulty      TEXT NOT NULL DEFAULT 'orta',
  persona_prompt  TEXT NOT NULL,             -- systemPrompt (SPEECH_RULES ile sarılır)
  gender          TEXT NOT NULL,
  briefing        JSONB NOT NULL,            -- mevcut PersonaBriefing şekli
  rubric          JSONB NOT NULL,            -- C.2 şeması
  rubric_version  TEXT NOT NULL,             -- '2026-07'
  book_excerpt    TEXT NOT NULL,             -- kitap sayfası (sonuç kartı "Kitap sayfasını aç")
  is_active       BOOLEAN NOT NULL DEFAULT true,
  sort_order      INT NOT NULL DEFAULT 0,
  updated_at      TIMESTAMPTZ DEFAULT NOW()
);

-- Her pratik oturumunun değerlendirmesi (1 call = 1 satır)
CREATE TABLE practice_evaluations (
  id                TEXT PRIMARY KEY,
  vapi_call_id      TEXT NOT NULL UNIQUE REFERENCES calls(vapi_call_id),
  user_id           TEXT NOT NULL REFERENCES users(id),
  scenario_id       TEXT NOT NULL REFERENCES practice_scenarios(id),
  rubric_version    TEXT NOT NULL,
  status            TEXT NOT NULL,            -- 'pending' | 'scored' | 'invalid' | 'error'
  invalid_reason    TEXT,                     -- 'objection_not_triggered' | 'too_short' | 'empty_transcript'
  score             NUMERIC(5,2),             -- 0..100
  passed            BOOLEAN,
  step_scores       JSONB NOT NULL DEFAULT '{}',   -- {kabul:2, kok_soru:0, ...}
  forbidden_hits    JSONB NOT NULL DEFAULT '[]',
  order_violations  JSONB NOT NULL DEFAULT '[]',
  deterministic     JSONB NOT NULL DEFAULT '{}',   -- facts, talk_ratio, longest_turn...
  judge_output      JSONB,                    -- ham hakem JSON (denetim/kalibrasyon)
  judge_model       TEXT,
  judge_cost_usd    NUMERIC(10,6),
  duration_sec      INT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_pe_user_scenario_time ON practice_evaluations (user_id, scenario_id, created_at DESC);
CREATE INDEX idx_pe_time ON practice_evaluations (created_at);

-- Kalibrasyon seti (hakem regresyonu)
CREATE TABLE practice_calibration (
  id             TEXT PRIMARY KEY,
  scenario_id    TEXT NOT NULL,
  transcript     JSONB NOT NULL,
  human_scores   JSONB NOT NULL,             -- eğitmenin adım puanları
  human_by       TEXT, created_at TIMESTAMPTZ DEFAULT NOW()
);
```

`calls.data` içine ek alan: `practiceScenarioId` (mevcut `personaId` ile aynı mantık; eski personalar için `personaId` kalır). `getStats`/`getAllCalls` zaten `is_practice=false` filtreliyor; değişmez.

Türetilmiş görünümler (SQL view veya sorgu): `v_practice_user_scenario_latest3` (son 3 ortalaması), `v_practice_weekly` (user × scenario × hafta: avg, max, n), `v_practice_office_weekly`.

### C.7 Ekran özetleri

**Danışman**

1. **Pratik Yap** sekmesi → üstte iki mod: **"Serbest Pratik"** (mevcut 7 aile, dokunulmaz) | **"Kitap Scriptleri"** (yeni).
2. Kitap Scriptleri → 4 bölüm kartı (Doğru Fiyat 7 · Hizmet Bedeli 5 · Tek Yetki 6 · İmza Anı 3). Kartta: bölüm uyum % (son 3 ort.), denenen/toplam.
3. Bölüm → itiraz kartları: başlık, müşterinin itiraz cümlesi, son puan + mini trend, "Geçti/Geçmedi/Denenmedi" rozeti, **Detay** (brifing + kitap sayfası + adım adları + yasaklar), **Pratiğe Başla**.
4. Görüşme: mevcut canlı transkript paneli aynen; üst şeritte "Hedef: … / Yasak: …" tek satır hatırlatma (opsiyonel, karar noktası — ipucu ezberi teşvik edebilir).
5. Görüşme bitince: paneli kapatma yerine **"Değerlendiriliyor…"** (10–20 sn) → **Sonuç kartı** (C.5). SSE `practice-evaluated` olayı.
6. **Pratik Geçmişim** (yeni alt sekme): tablo (tarih, senaryo, puan, geçti, süre), senaryo bazlı çizgi grafik, "en zayıf 3 adımım" listesi, genel uyum + kapsama.

**Yönetici** (`manager`/`admin`, mevcut Ekip görünümüne sekme)

1. **Ofis Uyum Panosu**: genel uyum medyanı, haftalık trend (hedef çizgisiyle), aktif pratik yapan danışman sayısı, toplam pratik.
2. **Isı haritası**: danışman × senaryo (17 sütun), hücre = son 3 ort., gri = denenmedi, kenarlıkta deneme sayısı.
3. **En zayıf itirazlar (ofis)**: senaryo bazında ortalama, en çok atlanan adım, en sık yasak → eğitim gündemi.
4. **Danışman detayı**: bireysel trend, son 10 pratik, transkript+sonuç kartı erişimi.
5. **Hakem sağlığı** (admin): kalibrasyon κ, geçersiz oturum oranı, hakem maliyeti/ay, `uncertain` oranı.

### C.8 Ölçülebilir hedefler (öneri — Mustafa/ofis yönetimi belirler)

| Metrik | Başlangıç (tahmin) | 4 hafta | 12 hafta |
|---|---|---|---|
| Ofis genel uyum (medyan) | %40–50 (ilk ölçüm) | **%65** | **%78** |
| Danışman başına kapsama | 0 | ≥ 10/17 senaryo | 17/17 |
| Haftalık pratik / aktif danışman | 0 | ≥ 2 | ≥ 2 |
| Critical yasak oranı (indirim vaadi vb.) | ? | < %10 | < %5 |
| "Geçti" oranı (Bölüm 2–3) | ? | %50 | %75 |
| Hakem–eğitmen uyumu (κ, adım bazlı) | — | ≥ 0.7 | ≥ 0.8 |
| Geçersiz oturum oranı | — | < %10 | < %5 |

İlk 2 hafta "taban ölçümü": hedef çizgisi gösterilmez, yalnızca veri toplanır.

---

## D. Uygulama Planı

### D.1 Fazlar

| Faz | İçerik | Süre | Çıktı |
|---|---|---|---|
| **0 — Kalibrasyon & içerik** | Kitapçıkla eğitmen oturumu: 17 rubrik taslağı doğrulanır, 2.5 tamamlanır, rakamların "birebir/anlam" kararı, bölüm ağırlıkları. 3 senaryo için 5'er örnek transkript (iyi/orta/kötü) eğitmen tarafından puanlanır (kalibrasyon seti çekirdeği). | 1 hafta (paralel) | `practice_scenarios` seed JSON, kalibrasyon seti |
| **1 — Çekirdek** | `practice_scenarios` + `practice_evaluations` tabloları; 17 persona promptu (listing-table bağlamı, itiraz tetikleme garantili, SPEECH_RULES ile); `practiceEval.ts` (ön işleme + hakem + doğrulama + puan); webhook dalında pratik → `generateCallSummary` yerine `evaluatePractice`; `GET /api/practice/scenarios`, `GET /api/practice/evaluations/:callId`, SSE `practice-evaluated`; UI: Kitap Scriptleri modu + sonuç kartı. | 2 hafta | Danışman pratik yapıp puan görür |
| **2 — Geçmiş & trend** | Pratik Geçmişim; son-3/haftalık görünümler; genel uyum + kapsama; "tekrar dene" akışı; önceki puan karşılaştırması. | 1 hafta | Danışman kendi trendini görür |
| **3 — Yönetici panosu** | `/api/team/practice/*` (requireManager); ısı haritası, ofis trend, en zayıf itirazlar; hakem sağlığı (admin). | 1 hafta | Ofis uyum panosu |
| **4 — Sertleştirme** | Kalibrasyon seti 20+ transkripte çıkarılır, haftalık κ ölçümü; itiraz cümle varyantları (3/senaryo); zorluk seviyeleri (kolay = tek itiraz, zor = itiraz zinciri 3.2→3.3→3.5); 3.6.1 kapanış + 4.x anlatım senaryoları; hakem prompt iterasyonu. | 1–2 hafta, sürekli | Güvenilir ölçüm |
| **5 — (opsiyonel) Gerçek görüşmede uyum** | Danışmanın yüz yüze listeleme görüşmesini telefonla kaydedip aynı rubrikle değerlendirme (hukuki/KVKK ayrı değerlendirme gerekir). | — | Sahaya transfer ölçümü |

Toplam MVP (Faz 0–3): **~5 hafta** tek geliştirici; Faz 1 tek başına 2 hafta.

### D.2 İş kırılımı (Faz 1 detay)

1. Şema + migration (`db.ts`) — 0.5 g
2. Seed: 17 senaryo JSON (persona prompt + rubrik + kitap alıntısı) — 3 g (en uzun iş; prompt yazımı)
3. `practiceEval.ts`: ön işleme (sayı normalizasyonu, regex, tetikleme kontrolü, monolog) — 1.5 g
4. Hakem çağrısı: TypeScript SDK (`@anthropic-ai/sdk`, mevcut `ai.ts` deseni), structured output, prompt cache, hata/yeniden deneme, `uncertain` işleme — 1.5 g
5. Doğrulama + puanlama motoru + birim testleri (kalibrasyon setiyle) — 1.5 g
6. Webhook entegrasyonu (`generateSummaryForCall` pratik dalı) + SSE — 0.5 g
7. API uçları — 0.5 g
8. UI: mod seçici, bölüm/itiraz kartları, sonuç kartı, "değerlendiriliyor" durumu — 2 g
9. Staging test (ROLEPLAY_FREE) 3 danışmanla 10 oturum, hakem çıktısı gözden geçirme — 1 g

### D.3 Riskler

| Risk | Etki | Azaltma |
|---|---|---|
| Persona (gpt-5.6-sol) itirazı tutarlı getirmiyor / erken ikna oluyor | Ölçüm karşılaştırılamaz | Prompt'ta ikna koşulunu rubrik adımlarına bağla; `objection_triggered` kontrolü; gerekirse persona modelini değiştir (karar) |
| Hakem puanı eğitmenle uyuşmuyor | Danışman güveni kaybolur | Faz 0 kalibrasyon seti; κ eşiği altında yayına alma; ilk 2 hafta "beta" etiketi |
| Türkçe STT hataları | Yanlış 0 puan | Fuzzy eşleşme, `uncertain`, danışmana "transkripti gör + itiraz et" butonu (manuel düzeltme kuyruğu Faz 4) |
| Danışman ezberleyip robotlaşır | Sahaya transfer düşük | Varyantlar, müşteri ara soruları, zor seviyede itiraz zinciri |
| Maliyet (pratik dakikası + hakem) | Danışman pratik yapmaz | Kitap pratiklerinin ücretsiz/indirimli olması (karar); hakem Haiku seçeneği |
| Kitapçık değişir | Eski puanlar anlamsız | `rubric_version`; panoda sürüm filtresi |
| Yönetici panosu "gözetim" algısı | Benimseme direnci | İlk 2 hafta sadece danışman görür; sonra ofis ortalaması; bireysel detay yalnızca manager (karar) |

### D.4 Mustafa'nın karar vermesi gereken noktalar

1. **Bağlam:** KARAR (Mustafa, 2026-11-25): pratik **uygulama içinden** yapılır, dışarıya telefon araması
   yok (zaten böyle). Persona kurgusu kitaptaki gibi **listeleme masası / yüz yüze görüşme**; `SPEECH_RULES`'taki
   "telefon" ifadeleri bu personalarda "yüz yüze görüşme" olarak uyarlanır.
2. **Ücret:** KARAR (Mustafa, 2026-11-25): **şimdilik ücretsiz** (bakiyeden düşülmez); sonra bakılacak.
   Teknik olarak senaryo bazlı `free` bayrağı ile uygulanır, global `ROLEPLAY_FREE`'ye bağlı kalınmaz.
3. **Hakem modeli ve anahtar:** KARAR (Mustafa, 2026-11-25): **Opus** (`claude-opus-5-5`, `PRACTICE_JUDGE_MODEL`
   ile değiştirilebilir), ofis anahtarı (`PRACTICE_JUDGE_API_KEY` → `DEFAULT_ANTHROPIC_API_KEY` → danışman anahtarı).
   **Ek karar:** eski 21 persona (7 aile × kolay/orta/zor) kaldırıldı; yalnızca kitapçık senaryoları var.
   Uygulama: `src/practice/{types,scenarios,eval,routes,schema,speech}.ts`, `public/roleplay.js`, `tests/practice/score.test.js`.
4. **Birebir mi anlam mı (rakamlar):** KARAR (Mustafa, 2026-11-25): scriptteki **sabit rakamlar
   kullanılır ve doğru söylenmeli** — özellikle komisyon/hizmet bedeli oranları, 650 kişi, %60→%30,
   180 gün, 2 tur gibi kitap argümanları (`strict:true`, yanlış söylenirse "major" ceza). Senaryoya
   bağlı değişkenler — ev fiyatı, m², semt, müşteri adı, tarih — serbest, rubrikte puanlanmaz.
5. **Bölüm ağırlıkları ve geçme eşiği:** Hizmet Bedeli/Tek Yetki 1.2 ağırlık, eşik 70 — onay.
6. **Yönetici görünürlüğü:** Bireysel danışman puanlarını manager görsün mü, ne zamandan itibaren? Danışmanlar birbirinin puanını görsün mü (liderlik tablosu)? (Öneri: manager görür, danışmanlar yalnızca ofis ortalamasını.)
7. **Eksik scriptlerin tamamlanması:** 2.5 (%1 yapalım) ve kısa 1.1/1.4/1.6 için eğitmenle "kabul + kapanış" cümleleri eklenecek mi, yoksa yalnızca argüman adımı puanlanacak mı?
8. **Mevcut 21 persona:** Olduğu gibi "Serbest Pratik" olarak kalsın mı (puansız), yoksa onlara da hafif bir rubrik (randevu alma iskeleti) yazılsın mı? (Öneri: Faz 1'de dokunulmaz.)
9. **Canlı ipucu şeridi:** Görüşme sırasında "Hedef/Yasak" hatırlatması gösterilsin mi? (Ezberi teşvik riski vs. öğrenme hızı.)
10. **Persona modeli:** gpt-5.6-sol itiraz tetiklemede tutarsız çıkarsa model değişimine açık mıyız?

---

## Ek: Rubrik örnekleri (kısa, 3 farklı bölümden)

**1.2 Acelem yok** — adımlar: kabul(1) · "alıcıyı itmek değil çekmek" çerçevesi(2) · en az 1 kitap argümanı: %10→%60/%30 | ilk 3 hafta | eskiyen tabela | piyasada kalma süresi(3) · yüksek başlayıp düşürmenin ilgiyi öldürdüğü(1) · tie-down "mantıklı geliyor mu?"(1) · kapanış "gelin doğru olanı yapalım"(1). Yasak: "tamam, yüksekten başlayalım sonra düşürürüz" (critical).

**2.3 Neden düşürmüyorsunuz** — adımlar: patron analojisi sorusu(2) · müşterinin cevabını aldı/kabul ettirdi(1) · "sizin için çok çalışmam gerekiyor, bunu istersiniz değil mi?"(2) · "%98'e odaklanalım" yeniden çerçeveleme(2) · kapanış(1). Yasak: hizmet bedelinde herhangi bir indirim/esneklik ifadesi (critical), özür dileyen ton "maalesef şirket politikası" (major).

**3.5 Düşünmemiz gerekiyor** — adımlar: kabul "haklısınız, emin olmak istemeniz normal"(1) · "dışarıdan %100 emin olmak mümkün değil, denemeden bilemezsiniz"(2) · kendine güven ifadesi(1) · "imzalayıp başlayalım, memnun kalmazsanız iptal edebilirsiniz" (3) · tie-down "ne dersiniz?"(1). Yasak: "tamam, düşünün, ben sonra ararım" ile görüşmeyi kapatma (critical), baskı/ultimatom (major).
