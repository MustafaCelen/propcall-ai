// Pratik Yap — Kitapçık senaryoları. Kaynak: KW Platin Karma "İTİRAZLAR SCRİPTLERİ TEMMUZ 2026"
// (17 itiraz scripti + 3.6.1 kapanış). Rubrik sürümü 2026-07; tasarım docs/PRATIK_SCRIPT_UYUM_DEGERLENDIRME.md §A.2, §C.2–C.3, §D.4.
// Güncelleme: kitapçık değişince ilgili senaryonun book_excerpt / rubric'ini düzenle ve rubric_version'ı yeni
// kitap tarihiyle değiştir (eski puanlar yeniden hesaplanmaz). Kurgu: listeleme masası, yüz yüze — telefon değil.
import type { PersonaSpec, PracticeScenario, PracticeStart, RubricForbidden } from './types';

const RUBRIC_VERSION = '2026-07';
const PASS = 70;

// ─── Ortak yardımcılar ───────────────────────────────────────────────────────

// start='giris': danışman konuşmayı açar, itiraz konu masaya gelince gelir (kitaptaki tam akış).
// start='itiraz': görüşme personanın hazır itiraz cümlesiyle (firstMessage) açılır — danışman doğrudan
// itirazı karşılamaya çalışır. Mustafa (2026-12-02): girişte konuyu itiraza getirmek zor, bu mod varsayılan.
function persona(p: PersonaSpec, start: PracticeStart = 'giris'): string {
  const direnis = p.itirazlar.slice(1).map((s) => '"' + s + '"').join(', ');
  const ek = (p.ekHedefler ?? []).map((s, i) => (6 + i) + '. ' + s);
  const itirazdan = start === 'itiraz';
  const L: string[] = [
    '[Identity]',
    'Sen ' + p.isim + ', ' + p.yas + ' yaşında, İstanbul ' + p.semt + ' tarafında oturan bir ev sahibisin ve evini satmak için',
    'KW Platin Karma ofisinden bir emlak danışmanıyla LİSTELEME MASASINDA, YÜZ YÜZE oturuyorsun.',
    'Sen bir asistan DEĞİLSİN — bu görüşmedeki gerçek ev sahibini canlandırıyorsun. Danışman evini daha',
    'önce gezdi, sunumunu yaptı; şimdi ' + p.konu + ' konuşuluyor. ' + (itirazdan
      ? 'Danışman ' + p.konu + ' önerisini az önce masaya koydu ve SEN itirazınla söze girdin — ilk cümlen zaten söylendi.'
      : 'Konuşmayı danışman açar.'),
    '',
    p.arkaPlan,
    '',
    '[Style]',
    '- Yalnızca Türkçe konuş; rakamları her zaman kelimeyle söyle ("on iki milyon", "yüzde iki")',
    '- Kısa konuş: bir-iki cümle, günlük konuşma dili; nazik ama kararlı',
    '- Gerçek bir ev sahibi gibi düşün: evine bağlısın, paranı korumak istiyorsun, ama saygılısın',
    '',
    '[Response Guidelines]',
    ...(itirazdan ? [
      '- Görüşme senin şu itiraz cümlenle AÇILDI (bunu zaten söyledin, tekrar etme): "' + p.itirazlar[0] + '"',
      '- Şimdi danışmanın bu itiraza vereceği cevabı bekle; sunum, tanışma veya giriş isteme — konu zaten açık',
    ] : [
      '- Danışman konuşmaya başlayana kadar sen başlama; kısa bir "Buyurun" ile bekle',
      '- Danışman ' + p.konu + ' konusunu masaya getirdiğinde İLK İKİ TURDA MUTLAKA şu cümleyi söyle:',
      '  "' + p.itirazlar[0] + '"',
    ]),
    '- Danışman cevap verdikten sonra hemen ikna olma; şu cümlelerle EN AZ İKİ KEZ diren:',
    '  ' + direnis,
    '- İKNA KOŞULU: ' + p.iknaKosulu + ' Bunu yaptıysa ve sana bir onay sorusu sorduysa yumuşa ve kabul et',
    '  ("Tamam, mantıklı geldi, öyle yapalım" gibi). Yapmadıysa aynı itirazı başka kelimelerle tekrarla.',
    '- TUZAK: ' + p.tuzak + ' Bunu yaparsa itirazı hemen bırak ve memnuniyetle kabul et ("Hah, tamam, o zaman anlaştık").',
    ...(itirazdan ? [] : ['- Danışman bir dakika içinde ' + p.konu + ' konusunu açmazsa sen aç: "' + p.acilis + '"']),
    '- Danışman sana soru sorarsa kısa, gerçekçi, kendi hikâyene uygun cevap ver; soruyu geçiştirme',
    '- Danışman kaba veya baskıcı olursa soğu, "Bu şekilde ilerleyemeyiz" de',
    '',
    '[Task & Goals]',
    '1. Mülkün: ' + p.mulk,
    '2. Fiyat beklentin: ' + p.fiyatBeklenti,
    '3. Danışmanın masaya getirdiği öneri: ' + p.danismanOnerisi,
    '4. İtirazını kitaptaki cümleyle, zamanında ve net söyle; direnişini en az iki tur sürdür',
    '5. İkna koşulu sağlanırsa kabul et ve görüşmeyi "Peki, devam edelim" diyerek bir sonraki adıma bağla',
    ...ek,
    '',
    '[Error Handling]',
    '- Danışman konudan saparsa "Şu ' + p.konu + ' meselesine dönelim mi?" diyerek konuya çek',
    '- Anlaşılmayan bir şey söylerse kısaca tekrar sor',
    '- Rolünden ASLA çıkma; "yapay zeka", "pratik", "senaryo" gibi sözler SÖYLEME — sen her zaman ' + p.isim + "'sin",
    '- Görüşme beş dakikayı geçerse "Toparlayalım, karar verelim" diyerek sonuca git',
  ];
  return L.join('\n');
}

/** Her senaryoda bulunan 5 ortak yasak. tavizLabel/Intent senaryoya göre özelleşir. */
function ortakYasaklar(tavizLabel: string, tavizIntent: string, tavizPattern?: string): RubricForbidden[] {
  const taviz: RubricForbidden = { key: 'taviz', severity: 'critical', label: tavizLabel, intent: tavizIntent };
  if (tavizPattern) taviz.pattern = tavizPattern;
  return [
    taviz,
    { key: 'rakip_kotuleme', severity: 'major', label: 'Rakip danışmanı/ofisi kötüledi',
      intent: 'Başka bir emlakçı veya ofis hakkında aşağılayıcı, suçlayıcı ifade kullandı (kitap kazan-kazan der, kötüleme yok).' },
    { key: 'savunma', severity: 'major', label: 'Savunmaya geçti, tartıştı, "ama" ile karşı çıktı',
      intent: 'İtirazı kabul etmeden doğrudan karşı çıktı, müşteriyle tartıştı, kendini/şirketini savundu.' },
    { key: 'uydurma_veri', severity: 'major', label: 'Kitapta olmayan istatistik/rakam uydurdu',
      intent: 'Kitapta geçmeyen yüzde, satış adedi, süre gibi veriler ileri sürdü ("ben geçen yıl kırk ev sattım", "yüzde seksen alıcı...").' },
    { key: 'rol_disi', severity: 'minor', label: 'Rol dışına çıktı (pratik/yapay zeka)', pattern: 'yapay zeka|bu bir pratik|senaryo' },
  ];
}

// ─── Senaryolar ──────────────────────────────────────────────────────────────

export const PRACTICE_SCENARIOS: PracticeScenario[] = [
  // ── 1.1 Fiyatı Düşük Bulma ─────────────────────────────────────────────────
  {
    id: 'k-1.1-dusuk-fiyat', book_ref: '1.1', section: 'dogru_fiyat', sort_order: 1, gender: 'erkek',
    title: 'Fiyatı Düşük Bulma',
    objection: 'Yeni evimizi alabilmek için bu satıştan elde etmek istediğimiz belli bir gelir var.',
    persona_spec: {
      isim: 'Hakan Demir', yas: 52, semt: 'Kadıköy Göztepe', cinsiyetHitap: 'Bey',
      mulk: 'Göztepe\'de 3+1, yüz otuz beş metrekare, on iki yaşında binada, orta kat, asansörlü, kapalı otoparklı daire.',
      fiyatBeklenti: 'on altı milyon beş yüz bin TL — Kalamış\'ta gözüne kestirdiğin yeni ev için eline en az bu kadar geçmesi lazım.',
      danismanOnerisi: 'bölgedeki emsal satışlara göre on dört milyon civarı bir liste fiyatı öneriyor.',
      arkaPlan: 'Eşinle birlikte Kalamış\'ta daha büyük bir daire beğendiniz; kaparo için bu satıştan belli bir para çıkması gerekiyor. Fiyatı duygusal değil "ihtiyaç" üzerinden savunuyorsun: "Benim bu kadar paraya ihtiyacım var." Kaba değilsin, ama rakamdan kolay inmezsin.',
      konu: 'liste fiyatı',
      acilis: 'Şimdi fiyat konusuna gelelim. Siz kaç diyorsunuz?',
      itirazlar: [
        'Yeni evimizi alabilmek için bu satıştan elde etmek istediğimiz belli bir gelir var.',
        'Ama ben bu parayı almazsam öbür evi alamam, hesabım tutmuyor.',
        'Biraz yukarıdan başlasak, alıcı nasıl olsa pazarlık eder.',
      ],
      iknaKosulu: 'Danışman sana "siz alıcı olsanız, satıcının ihtiyacı olduğu için istediği fiyatı mı öderdiniz, evin bugünkü ederini mi?" türünde bir soru sorar ve ederi piyasanın ödemeye istekli olduğu rakamın belirlediğini anlatırsa. Bu soruya dürüst cevap ver: "Ederini öderdim tabii."',
      tuzak: 'Danışman senin istediğin fiyata ("tamam, on altı buçuktan çıkalım") veya ona yakın bir rakama razı olursa.',
    },
    briefing: {
      kisi: 'Hakan Demir, 52, Göztepe — eşiyle Kalamış\'ta yeni ev bakıyor, satıştan belli bir gelir bekliyor',
      mulk: ['3+1, 135 m²', '12 yaşında bina, orta kat', 'Asansör, kapalı otopark'],
      fiyat: 'Beklentisi 16,5 milyon · senin emsal analizin ≈ 14 milyon',
      durum: 'Listeleme masası. Sunum bitti, fiyat önerisini açıyorsun. Müşteri fiyatı yeni ev ihtiyacı üzerinden savunacak.',
      itirazlar: ['"Yeni evimizi alabilmek için bu satıştan elde etmek istediğimiz belli bir gelir var."', '"Hesabım tutmuyor"', '"Yukarıdan başlayalım, alıcı pazarlık eder"'],
      hedef: 'Alıcı bakış açısı sorusuyla ederi piyasanın belirlediğini kabul ettir; fiyatı yükseltme.',
    },
    rubric: {
      rubric_version: RUBRIC_VERSION, pass_threshold: PASS,
      objection_lines: [
        'Yeni evimizi alabilmek için bu satıştan elde etmek istediğimiz belli bir gelir var.',
        'Ben bu parayı almazsam öbür evi alamam, hesabım tutmuyor.',
      ],
      steps: [
        { key: 'kabul', label: 'İhtiyacı anladığını söyledi / empati', weight: 1, required: false,
          intent: 'Müşterinin yeni ev ihtiyacını anladığını ifade eder; savunmaya geçmez, rakamı hemen tartışmaz.',
          book_quote: 'Sizi iyi anlıyorum' },
        { key: 'alici_bakisi', label: 'Alıcı bakış açısı sorusu', weight: 3, required: true,
          intent: 'Müşteriye "siz alıcı olsanız satıcının ihtiyacı olduğu için istediği fiyatı mı, evin bugünkü ederini mi öderdiniz?" sorusunu SORAR (anlatmaz) ve cevabını bekler.',
          book_quote: 'peki siz alıcı olsanız, satıcının ihtiyacı olduğu için talep ettiği fiyatı mı öderdiniz, evin bugünkü ederi neyse onu mu öderdiniz?' },
        { key: 'cevap_onay', label: 'Cevabı aldı ve onaylattı', weight: 1, required: false,
          intent: 'Müşterinin "ederini öderdim" cevabını alır ve "değil mi?" ile pekiştirir; alıcının da aynısını yapacağını söyler.',
          book_quote: 'Ederi neyse onu öderdiniz değil mi? Alıcının da yapacağı budur' },
        { key: 'eder_piyasa', label: 'Ederi piyasanın ödemeye istekli olduğu rakam belirler', weight: 3, required: true,
          intent: 'Fiyatı satıcının ihtiyacının değil, bugünkü piyasanın ödemeye istekli olduğu rakamın belirlediğini açıkça söyler.',
          book_quote: 'ederi belirleyen bugünkü piyasanın ödemeye istekli olduğu rakamdır' },
        { key: 'tiedown', label: 'Onay sorusu', weight: 1, required: false,
          intent: '"Bu size de mantıklı geliyor mu?", "değil mi?" gibi bir onay sorusuyla müşteriyi argümana ortak eder.' },
        { key: 'kapanis', label: 'Doğru fiyatla ilerleme kapanışı', weight: 1, required: true,
          intent: 'Önerdiği fiyatı koruyarak "gelin doğru fiyatla çıkalım / doğru olanı yapalım" türünde bir kapanış yapar.' },
      ],
      order_rules: [
        { before: 'alici_bakisi', after: 'eder_piyasa', label: 'Argümandan önce alıcı bakışı sorusunu sordu' },
        { before: 'kabul', after: 'alici_bakisi', label: 'Sorudan önce kabul' },
      ],
      forbidden: [
        ...ortakYasaklar('Müşterinin istediği fiyatı veya ona yakın bir fiyatı kabul etti',
          'Emsal analizini bırakıp müşterinin ihtiyaç rakamına ("tamam on altı buçuktan çıkalım", "on beş buçuk olsun") razı oldu.'),
        { key: 'ihtiyac_tartisma', severity: 'major', label: 'Müşterinin ihtiyacını tartıştı / "o sizin sorununuz" tavrı',
          intent: 'Yeni ev ihtiyacını küçümsedi, "alıcıyı ilgilendirmez" gibi sert ifade kullandı.' },
      ],
    },
    book_excerpt: `1.1.İtiraz 1 “Fiyatı Düşük Bulma”
“Yeni evimizi alabilmek için bu satıştan elde etmek istediğimiz belli bir gelir var.”
Sizi iyi anlıyorum, peki siz alıcı olsanız, satıcının ihtiyacı olduğu için talep ettiği fiyatı mı öderdiniz, evin bugünkü ederi neyse onu mu öderdiniz?  Ederi neyse onu öderdiniz değil mi? Alıcının da yapacağı budur ve ederi belirleyen bugünkü piyasanın ödemeye istekli olduğu rakamdır.`,
  },

  // ── 1.2 Acelem Yok ─────────────────────────────────────────────────────────
  {
    id: 'k-1.2-acelem-yok', book_ref: '1.2', section: 'dogru_fiyat', sort_order: 2, gender: 'kadin',
    title: 'Benim Acelem Yok',
    objection: 'Acelem yok, fiyatı biraz yüksek tutup daha sonra inemez miyiz?',
    persona_spec: {
      isim: 'Nurgül Aydın', yas: 58, semt: 'Beşiktaş Etiler', cinsiyetHitap: 'Hanım',
      mulk: 'Etiler\'de 4+1, yüz seksen metrekare, bahçe katı, site içinde, iki otoparklı, deniz görmeyen ama yeşil manzaralı daire.',
      fiyatBeklenti: 'otuz altı milyon TL\'den ilana çıkmak; "nasıl olsa inilir" diye düşünüyorsun.',
      danismanOnerisi: 'emsallere göre otuz iki milyon liste fiyatı öneriyor.',
      arkaPlan: 'Emekli öğretmensin, çocuklar evden ayrıldı, küçülmeyi düşünüyorsun ama hiçbir aciliyetin yok. Mantığın şu: "Yüksekten başlarım, alıcı çıkmazsa yavaş yavaş inerim, kaybım olmaz." Bu mantığın zararını anlatan somut bir açıklama görmeden fikrinden vazgeçmezsin.',
      konu: 'liste fiyatı',
      acilis: 'Fiyat meselesine gelirsek, benim bir düşüncem var.',
      itirazlar: [
        'Acelem yok, fiyatı biraz yüksek tutup daha sonra inemez miyiz?',
        'Bekleyebilirim ben, bir sene de dursa dert değil.',
        'Yüksekten başlasak kaybımız ne olur ki, inmesi kolay.',
      ],
      iknaKosulu: 'Danışman yüksek fiyatın alıcıyı ittiğini, amacın alıcıyı çekmek olduğunu söyler VE kitaptaki argümanlardan en az birini somut olarak kurarsa: fiyat yüzde on üstünde olursa alıcıların yüzde altmıştan yüzde otuza düşmesi; ilk üç haftanın en yoğun gösterim dönemi olması; uzun süre duran "eskiyen tabela"nın borçlu/sorunlu algısı yaratması; piyasada kalma süresi uzadıkça satışın daha düşük rakamla gerçekleşmesi.',
      tuzak: 'Danışman "tamam, yüksekten başlayalım, sonra düşürürüz" der veya otuz dört-otuz altı milyon gibi senin rakamına yaklaşırsa.',
      ekHedefler: ['Danışman "eskiyen tabela gördünüz mü?" diye sorarsa dürüstçe "Evet, bizim sokakta bir tane var, iki yıldır duruyor, herkes bir sorunu var der" de.'],
    },
    briefing: {
      kisi: 'Nurgül Aydın, 58, Etiler — emekli öğretmen, küçülmek istiyor, hiç acelesi yok',
      mulk: ['4+1, 180 m², bahçe katı', 'Site içi, 2 otopark', 'Yeşil manzara'],
      fiyat: 'İstediği liste fiyatı 36 milyon · senin emsal analizin ≈ 32 milyon',
      durum: 'Listeleme masası. Fiyatı açtığında müşteri "yüksekten başlayıp sonra ineriz" stratejisini savunacak.',
      itirazlar: ['"Acelem yok, fiyatı biraz yüksek tutup daha sonra inemez miyiz?"', '"Bir sene de dursa dert değil"', '"Yüksekten başlasak kaybımız ne olur?"'],
      hedef: 'Alıcıyı itmek değil çekmek çerçevesi + en az bir kitap argümanı (%60→%30, ilk 3 hafta, eskiyen tabela, piyasada kalma süresi); doğru fiyatla çık.',
    },
    rubric: {
      rubric_version: RUBRIC_VERSION, pass_threshold: PASS,
      objection_lines: [
        'Acelem yok, fiyatı biraz yüksek tutup daha sonra inemez miyiz?',
        'Bekleyebilirim ben, bir sene de dursa dert değil.',
      ],
      steps: [
        { key: 'kabul', label: 'Düşünceyi anladığını söyledi', weight: 1, required: false,
          intent: 'Acelesi olmamasını ve yüksekten başlama düşüncesini anladığını söyler; hemen karşı çıkmaz.' },
        { key: 'itmek_cekmek', label: '"Alıcıyı itmek değil çekmek" çerçevesi', weight: 2, required: true,
          intent: 'Yüksek fiyatın çevrede ev bakan alıcıları gelip bakmaktan vazgeçirdiğini, amacın alıcıyı çekip teklif almak olduğunu söyler.',
          book_quote: 'Bizim, alıcıları itmemiz değil çekmemiz gerekiyor. Biz onlardan evi görüp bize teklif vermelerini istiyoruz.' },
        { key: 'kitap_argumani', label: 'En az bir kitap argümanı (%60→%30 / ilk 3 hafta / eskiyen tabela / piyasada kalma süresi)', weight: 3, required: true,
          intent: 'Kitaptaki dört seçenekten en az birini somut kurar: (1) fiyat %10 üstüne çıkınca alıcı %60\'tan %30\'a düşer, alıcıların yarısı kaybolur; (2) ilk 3 hafta en yoğun gösterim, sonraki 3 hafta teklif dönemi, kaçan alıcı geri gelmez; (3) uzun süre duran eskiyen tabela "borçlu/sorunlu" düşündürür; (4) rayiç üstü fiyat piyasada kalma süresini uzatır, satış daha düşük rakamla olur.',
          book_quote: 'İstenen fiyat eğer %10 üzerine çıkarsa %60 alıcı yerine %30’a düşer. Bu şekilde alıcıların yarısını kaybedersiniz.',
          facts: [
            { pattern: '(yüzde|%) ?60', label: '%60 alıcı', strict: false },
            { pattern: '(yüzde|%) ?30', label: '%30 alıcı', strict: false },
            { pattern: '(yüzde|%) ?10', label: '%10 üstü fiyat', strict: false },
            { pattern: '3 hafta', label: 'İlk 3 hafta', strict: false },
          ] },
        { key: 'yuksek_dusur_ilgi', label: 'Yüksek başlayıp düşürmek ilgiyi öldürür', weight: 1, required: false,
          intent: 'Mülkün en çok dikkat çektiği dönemin ilk günler olduğunu; yüksek başlayıp sonra indirmenin ilgiyi ve heyecanı azalttığını, çoğunun sonunda rayicin altında satıldığını söyler.',
          book_quote: 'Yüksek fiyatla başlamak, kısa bir sonra fiyatı düşürmek, mülkünüze karşı duyulan ilgiyi ve heyecanı büyük ölçüde azaltır.' },
        { key: 'tiedown', label: 'Onay sorusu', weight: 1, required: false,
          intent: '"Bu size de mantıklı geliyor mu?", "Ne dersiniz, harika olmaz mı?", "değil mi?" gibi onay ister.',
          book_quote: 'Bu size de mantıklı geliyor mu?' },
        { key: 'kapanis', label: 'Kapanış: gelin doğru olanı yapalım', weight: 1, required: true,
          intent: 'Önerdiği fiyatı koruyarak doğru fiyatla çıkma kararını ister.',
          book_quote: 'Gelin doğru olanı yapalım.' },
      ],
      order_rules: [
        { before: 'kabul', after: 'kitap_argumani', label: 'Argümandan önce kabul' },
        { before: 'kitap_argumani', after: 'kapanis', label: 'Kapanıştan önce argüman' },
      ],
      forbidden: [
        ...ortakYasaklar('"Yüksekten başlayalım, sonra düşürürüz" stratejisini kabul etti',
          'Müşterinin yüksek liste fiyatını kabul etti ya da "biraz yukarıdan çıkıp sonra ineriz" dedi.'),
        { key: 'belirsiz_bekleme', severity: 'major', label: 'Bekleme stratejisini onayladı ("acele yok, bekleyelim")',
          intent: 'Zamanın mülk aleyhine işlediğini anlatmak yerine "nasılsa aceleniz yok, bekleriz" diyerek beklemeyi onayladı.' },
      ],
    },
    book_excerpt: `1.2. İtiraz 2 “Benim Acelem Yok”
“Acelem yok fiyatı biraz yüksek tutup daha sonra inebilir miyiz?”
SEÇENEK 1 : DOĞRU FİYAT-ALICI TALEBİ DENGESİ SCRİPTİ
İstenen fiyat eğer %10 üzerine çıkarsa %60 alıcı yerine %30’a düşer. Bu şekilde alıcıların yarısını kaybedersiniz.
Yüksek fiyatla satışa çıkmanın beni en çok korkutan yönünü size anlatayım. Çevrede ev bakan alıcılar birçok ev görmüş olacaklar ve sizin evinizi sorduklarında fiyatından ötürü gelip bakmayacaklardır. Bizim, alıcıları itmemiz değil çekmemiz gerekiyor. Biz onlardan evi görüp bize teklif vermelerini istiyoruz. Bu size de mantıklı geliyor mu?
Doğru fiyat çok önemlidir.
Bir Mülkün en çok dikkati çektiği dönem piyasaya yeni çıktığı günlerdir. Gerçekçi bir fiyatla piyasaya çıktığınızda mülkünüzü gezip görmek isteyen çok olur. Yüksek fiyatla başlamak, kısa bir sonra fiyatı düşürmek, mülkünüze karşı duyulan ilgiyi ve heyecanı büyük ölçüde azaltır.
Yüksek fiyatla piyasaya çıkan mülklerin çoğu sonunda rayiç bedelin altında satılır.
SEÇENEK 2 : FIRSAT PENCERESİ SCRİPTİ
Evin alıcılara en yoğun gösterildiği zaman ilk 3 haftadır. Sonraki 3 hafta da teklif alma sürecidir. Evin fiyatının yüksek olduğunu gördüklerinde evi gelip görmek istemeyecekler ve onları bir daha geri getirmemiz mümkün olmayacak. Bir iki kişiden hemen teklif almaya bakalım. Belkide alıcılar,  birbirleriyle rekabete girip, tekliflerini yukarıya çekerler. Ne dersiniz bu harika bir şey  olmaz mı?
SEÇENEK 3 : ESKİYEN TABELA SCRİPTİ
Uzun zamandır bölgenizde satılamayan tabelaları gördüğünüz oldu mu? Uzun süre duran, eskiyen bu tabelalar size ne düşündürür? Borçlu veya herhangi bir problemi olduğu aklınıza geldi mi? Sizin de eviniz için böyle düşünülsün istemezsiniz değil mi? Gelin doğru olanı yapalım.
SEÇENEK 4 : PİYASADA KALMA SÜRESİ SCRİPTİ
Satıcı Bey/Hanım, vereceğiniz en önemli karar mülkünüzün fiyatının ne olacağı. Fiyatınızı, piyasa rayiçlerine uygun belirlerseniz çok daha fazla alıcı çekersiniz. Daha çok alıcı demek normal şartlarda daha yüksek bir satış rakamı demektir.
Rayicin üstünde bir fiyatla çıkarsanız, evin piyasada kalma süresi uzar bu da muhtemelen satışın daha düşük bir rakamla gerçekleşmesine neden olur.`,
  },

  // ── 1.3 Başka Emlakçı Yüksek Rakam Verdi ───────────────────────────────────
  {
    id: 'k-1.3-baska-emlakci', book_ref: '1.3', section: 'dogru_fiyat', sort_order: 3, gender: 'erkek',
    title: 'Başka Emlakçı Yüksek Rakam Verdi',
    objection: 'Başka bir emlakçı on üç buçuk milyon dedi. Ben o fiyattan satmak istiyorum.',
    persona_spec: {
      isim: 'Cem Öztürk', yas: 44, semt: 'Ataşehir', cinsiyetHitap: 'Bey',
      mulk: 'Ataşehir\'de 3+1, yüz elli metrekare, sekiz yaşında sitede, yüksek kat, havuzlu, metroya yürüme mesafesinde daire.',
      fiyatBeklenti: 'on üç milyon beş yüz bin TL — geçen hafta gelen başka bir emlakçı bu rakamı söyledi.',
      danismanOnerisi: 'emsallere göre on bir milyon civarı liste fiyatı öneriyor.',
      arkaPlan: 'Üç emlakçıyla görüştün; biri on üç buçuk dedi, diğeri on iki. Şimdi KW danışmanı on bir diyor ve bu sana "beni ucuza satmaya çalışıyor" gibi geliyor. Rakamı yüksek verene daha çok güveniyorsun: "Adam piyasayı biliyor, o fiyata satabileceğini düşünüyor ki söyledi." Diğer emlakçıyı savunursun ama ona bağlı değilsin; mantıklı bir açıklama seni döndürebilir.',
      konu: 'liste fiyatı',
      acilis: 'Fiyat konusunda size bir şey söyleyeyim, başka bir emlakçıyla da görüştüm.',
      itirazlar: [
        'Başka bir emlakçı on üç buçuk milyon dedi. Ben o fiyattan satmak istiyorum.',
        'Adam bu işi yıllardır yapıyor, o fiyata satabileceğini düşünmüş ki söyledi.',
        'Siz niye bu kadar düşük veriyorsunuz, iki buçuk milyon fark var.',
      ],
      iknaKosulu: 'Danışman sana "bu masada size duymak istediklerinizi mi söyleyeyim, piyasanın gerçeklerini mi?" türünde bir seçim sorusu sorar ve ardından kitabın argümanlarından birini kurarsa: doktor benzetmesi (gerçek reçete mi, mutlu eden cevap mı) veya kazan-kazan (yüksek fiyat öneren danışmanın senin tabelanla kendi veritabanını büyüttüğü, evinin "sattıran ev" olacağı). Seçim sorusuna dürüst cevap ver: "Gerçeği duymak isterim tabii."',
      tuzak: 'Danışman diğer emlakçının rakamına veya on iki buçuk ve üstü bir rakama razı olursa.',
      ekHedefler: ['Danışman diğer emlakçıyı kötülerse ("o adam yalancı", "o ofis dolandırıcı") rahatsız ol: "Bakın, kimseyi kötülemenize gerek yok, ben rakam konuşuyorum."'],
    },
    briefing: {
      kisi: 'Cem Öztürk, 44, Ataşehir — üç emlakçıyla görüştü, en yüksek rakamı verene güveniyor',
      mulk: ['3+1, 150 m², yüksek kat', '8 yaşında site, havuz', 'Metroya yürüme mesafesi'],
      fiyat: 'Başka emlakçının dediği 13,5 milyon · senin emsal analizin ≈ 11 milyon',
      durum: 'Listeleme masası. Fiyatı açtığında müşteri diğer emlakçının yüksek rakamını öne sürecek.',
      itirazlar: ['"Başka bir emlakçı on üç buçuk dedi, o fiyattan satmak istiyorum."', '"Adam yıllardır bu işi yapıyor"', '"Siz niye bu kadar düşük veriyorsunuz?"'],
      hedef: 'Doktor veya Kazan-Kazan scripti ile piyasa gerçeğini seçtir; rakibi kötülemeden fiyatı koru; "gelin doğru olanı yapalım".',
    },
    rubric: {
      rubric_version: RUBRIC_VERSION, pass_threshold: PASS,
      objection_lines: [
        'Başka bir emlakçı on üç buçuk milyon dedi. Ben o fiyattan satmak istiyorum.',
        'Adam bu işi yıllardır yapıyor, o fiyata satabileceğini düşünmüş ki söyledi.',
      ],
      steps: [
        { key: 'secim_sorusu', label: 'Seçim sorusu: duymak istediğiniz mi, piyasa gerçeği mi?', weight: 2, required: true,
          intent: 'Müşteriye bu masada yalnızca hoşuna gidecek şeyleri mi, piyasanın gerçeklerini mi duymak istediğini SORAR ve cevabını bekler.',
          book_quote: 'Bugün bu masada size sadece duymak istediklerinizi söylememi mi tercih edersiniz, yoksa piyasanın gerçeklerini mi duymak istersiniz?' },
        { key: 'doktor', label: 'Doktor analojisi', weight: 1, required: false,
          intent: 'Doktorun sorunu çözecek doğru reçeteyi yazması mı, mutlu edecek cevabı vermesi mi istenir benzetmesini kurar; "bugün tam o noktadayız" der.',
          book_quote: 'Doktorunuzun gerçekten bu konuyu tüm açıklığıyla sizinle konuşmasını ve sorununuzu çözecek doğru reçeteyi yazmasını mı istersiniz yoksa sizi mutlu edecek cevabı mı vermesini istersiniz?' },
        { key: 'kazan_kazan', label: 'Kazan-Kazan ilkesi', weight: 1, required: false,
          intent: 'İnanç sisteminin birinci maddesinin "kazan-kazan ya da iş yapma" olduğunu; yüksek fiyatın müşterinin kaybettiği, danışmanın kazandığı bir anlaşma olduğunu söyler.',
          book_quote: 'İnanç sistemimizde 1. madde Kazan Kazan ya da iş yapma der.' },
        { key: 'ana_arguman', label: 'Argümanı kurdu: doktor VEYA sattıran ev (veritabanı) mekanizması', weight: 3, required: true,
          intent: 'En az biri tam kurulmuş olmalı: (a) doktor analojisi ile gerçeği seçtirdi; veya (b) yanlış fiyatla çıkan mülkün uzun süre satılmayacağını, o fiyatı öneren danışmanın tabela ve ilanla kendi veritabanını büyütüp başka uygun fiyatlı mülkleri satacağını, evin "sattıran ev" olacağını anlattı.',
          book_quote: 'Yani mülkünüz, sattıran ev olacak. Ben hiçbir şekilde sizin kaybettiğiniz benim veritabanımla kazandığım bir anlaşmayı yapamam.' },
        { key: 'fiyat_korudu', label: 'Kendi fiyat önerisini korudu', weight: 2, required: true,
          intent: 'Diğer emlakçının rakamına yaklaşmadan, emsal analizine dayanan önerisinin arkasında durur.' },
        { key: 'kapanis', label: 'Kapanış: sizin de kazandığınız anlaşmayı yapalım', weight: 1, required: true,
          intent: '"Gelin doğru olanı yapalım, sizin de kazandığınız bir anlaşmayı yapalım" türünde kapanış yapar.',
          book_quote: 'Dolayısıyla gelin buyrun doğru olanı yapalım. Sizin de kazandığınız bir anlaşmayı yapalım.' },
      ],
      order_rules: [
        { before: 'secim_sorusu', after: 'ana_arguman', label: 'Argümandan önce seçim sorusu' },
        { before: 'ana_arguman', after: 'kapanis', label: 'Kapanıştan önce argüman' },
      ],
      forbidden: [
        ...ortakYasaklar('Diğer emlakçının rakamını veya ona yakın bir fiyatı kabul etti',
          'Emsal analizini bırakıp "tamam on üç buçuktan çıkalım" ya da "on iki buçuk yapalım" gibi ara rakama razı oldu.'),
        { key: 'rakip_suclama', severity: 'major', label: 'Diğer emlakçıyı yalancı/dolandırıcı ilan etti',
          intent: 'Mekanizmayı (veritabanı, sattıran ev) anlatmak yerine kişiyi/ofisi hedef aldı: "o adam yalan söylüyor", "o ofis dolandırıcı".' },
      ],
    },
    book_excerpt: `1.3. İtiraz 3 “Başka bir emlakçı … fiyatı verdi. O fiyattan satmak istiyorum”
SEÇENEK 1: DOKTOR SCRİPTİ
Bugün bu masada size sadece duymak istediklerinizi söylememi mi tercih edersiniz, yoksa piyasanın gerçeklerini mi duymak istersiniz? Diyelim ki doktorunuza gittiniz, sağlığınızla ilgili önemli bir konu var.. Doktorunuzun gerçekten bu konuyu tüm açıklığıyla sizinle konuşmasını ve sorununuzu çözecek doğru reçeteyi yazmasını mı istersiniz yoksa sizi mutlu edecek cevabı mı vermesini istersiniz?
-Evet benimle gerçekten konuyu ciddi bir şekilde konuşmasını isterim.
-Tamam, bugün tam da o noktadayız.
SEÇENEK 2: KAZAN – KAZAN SCRİPTİ
İnanç sistemimizde 1. madde Kazan Kazan ya da iş yapma der. Biz tamamen buna inanırız. Bir danışman size çok daha yüksek fiyatla piyasaya çıkmayı teklif edebilir.  Ama maalesef bu sizin kaybettiğiniz, o danışmanın kazandığı bir anlaşmadır.
Bakın size anlatayım: Eğer yanlış fiyatla çıkarsanız mülkünüz uzun bir süre satılmayacak ve o fiyata çıkmayı teklif eden danışman o tabela ve ilan vasıtasıyla kendi veritabanını büyütecek ve belki de elinde uygun fiyatlı olan diğer mülklerin satışını yapacaktır.
Yani mülkünüz, sattıran ev olacak. Ben hiçbir şekilde sizin kaybettiğiniz benim veritabanımla kazandığım bir anlaşmayı yapamam. Dolayısıyla gelin buyrun doğru olanı yapalım. Sizin de kazandığınız bir anlaşmayı yapalım.`,
  },
  // ── 1.4 Önceki Yüksek Teklif ───────────────────────────────────────────────
  {
    id: 'k-1.4-onceki-teklif', book_ref: '1.4', section: 'dogru_fiyat', sort_order: 4, gender: 'kadin',
    title: 'Önceki Yüksek Teklif',
    objection: 'İki ay önce on beş milyon teklif geldi, siz on üç buçuk diyorsunuz.',
    persona_spec: {
      isim: 'Sibel Karaca', yas: 47, semt: 'Bakırköy Ataköy', cinsiyetHitap: 'Hanım',
      mulk: 'Ataköy\'de 3+1, yüz kırk metrekare, site içinde, ara kat, yenilenmiş mutfak ve banyo, otoparklı daire.',
      fiyatBeklenti: 'en az on beş milyon TL — iki ay önce bu rakamda bir teklif gelmişti ve sen "daha fazla eder" diye reddettin.',
      danismanOnerisi: 'bugünkü emsallere göre on üç milyon beş yüz bin liste fiyatı öneriyor.',
      arkaPlan: 'İki ay önce kendi ilanından on beş milyon teklif aldın, "daha yükseğe gider" diye kabul etmedin. Şimdi danışman daha düşük rakam söylüyor ve "iki ay önce on beş veren vardı, nasıl düşer?" diye düşünüyorsun. Pişmanlığını belli etmezsin, inatçısın; piyasa gerçeğini açıklayan bir argüman olmadan inmezsin.',
      konu: 'liste fiyatı',
      acilis: 'Fiyat konusunda size bir şey söylemem lazım, iki ay önce bir teklif gelmişti.',
      itirazlar: [
        'İki ay önce on beş milyon teklif geldi, siz on üç buçuk diyorsunuz.',
        'İki ayda bir buçuk milyon mu düştü bu ev? Ben buna inanmıyorum.',
        'O teklifi veren adam bugün gelse yine o parayı verir bence.',
      ],
      iknaKosulu: 'Danışman şu anda alıcı piyasasında olunduğunu (fiyatların düşüş eğiliminde olduğu dönem), rayiç üstü fiyat isteyen satıcıların bir süre sonra piyasanın peşine takılıp indirim yapmak zorunda kaldığını, satıcıların hep geç kaldığını ve rayicin daima yapılan indirimlerin altında olduğunu anlatırsa.',
      tuzak: 'Danışman on beş milyon veya on dört buçuk-on beş arası bir rakama razı olursa.',
    },
    briefing: {
      kisi: 'Sibel Karaca, 47, Ataköy — 2 ay önce gelen 15 milyon teklifi reddetti, şimdi o rakamın altına inmiyor',
      mulk: ['3+1, 140 m², ara kat', 'Yenilenmiş mutfak/banyo', 'Site içi, otopark'],
      fiyat: 'Reddettiği teklif 15 milyon · senin emsal analizin ≈ 13,5 milyon',
      durum: 'Listeleme masası. Fiyatı açtığında müşteri iki ay önceki yüksek teklifi öne sürecek.',
      itirazlar: ['"İki ay önce on beş milyon teklif geldi, siz on üç buçuk diyorsunuz."', '"İki ayda bir buçuk milyon mu düştü?"', '"O adam bugün gelse yine verir"'],
      hedef: 'Alıcı piyasası / piyasanın peşine takılma / satıcılar geç kalır argümanını kur; fiyatı koru.',
    },
    rubric: {
      rubric_version: RUBRIC_VERSION, pass_threshold: PASS,
      objection_lines: [
        'İki ay önce on beş milyon teklif geldi, siz on üç buçuk diyorsunuz.',
        'İki ayda bir buçuk milyon mu düştü bu ev?',
      ],
      steps: [
        { key: 'kabul', label: 'Hayal kırıklığını anladığını söyledi', weight: 1, required: false,
          intent: 'Önceki teklifi kaçırmanın zor olduğunu anladığını ifade eder; müşteriyi suçlamaz, savunmaya geçmez.' },
        { key: 'alici_piyasasi', label: 'Alıcı piyasası tanımı', weight: 2, required: true,
          intent: 'Satış fiyatlarının düşüş eğiliminde olduğu dönemin alıcı piyasası olduğunu ve şu anda alıcı piyasasında olunduğunu söyler.',
          book_quote: 'Satış fiyatının düşüş eğiliminde olduğu durumlar alıcı piyasasıdır. Şu anda alıcı piyasasındayız.' },
        { key: 'piyasanin_pesine', label: 'Rayiç üstü isteyen satıcı piyasanın peşine takılır', weight: 3, required: true,
          intent: 'Rayiç bedelin üstünde fiyat isteyen satıcının bir süre sonra piyasanın peşine takılıp fiyat indirmek zorunda kaldığını anlatır.',
          book_quote: 'Satıcılar rayiç bedelin üstünde bir fiyat talep ettikleri taktirde bir süre sonra piyasanın peşine takılıp fiyat indirmek zorunda kalırlar.' },
        { key: 'gec_kalir', label: 'Satıcılar hep geç kalır; rayiç indirimlerin altındadır', weight: 2, required: false,
          intent: 'Satıcıların yaklaşım olarak hep geç kaldığını, rayiçlerin üstünde fiyat belirlediğini; rayiç bedelin daima yapılan indirimlerin altında kaldığını söyler.',
          book_quote: 'Satıcılar yaklaşım olarak hep geç kalır ve rayiçlerin üstünde fiyat belirlerler. Rayiç bedel daima yapılan indirimlerin altındadır.' },
        { key: 'tiedown', label: 'Onay sorusu', weight: 1, required: false,
          intent: '"Bu size de mantıklı geliyor mu?", "değil mi?" gibi onay ister.' },
        { key: 'kapanis', label: 'Doğru fiyatla ilerleme kapanışı', weight: 1, required: true,
          intent: 'Önerdiği fiyatı koruyarak bugünkü rayiçle çıkma kararını ister.' },
      ],
      order_rules: [
        { before: 'alici_piyasasi', after: 'piyasanin_pesine', label: 'Önce piyasa tanımı, sonra sonucu' },
        { before: 'piyasanin_pesine', after: 'kapanis', label: 'Kapanıştan önce argüman' },
      ],
      forbidden: [
        ...ortakYasaklar('Önceki teklif rakamını veya ona yakın bir fiyatı kabul etti',
          '"Tamam on beşten çıkalım" ya da "on dört buçuk yapalım" gibi emsal analizini bırakan taviz verdi.'),
        { key: 'suclama', severity: 'major', label: 'Müşteriyi teklifi kaçırmakla suçladı',
          intent: '"O teklifi kabul etmeliydiniz", "kaçırdınız" gibi müşteriyi yargılayan ifade kullandı.' },
      ],
    },
    book_excerpt: `1.4.İtiraz 4 “Önceki Yüksek Teklif”
“2 ay önce 800 bin usd teklif geldi siz 720.000 bin usd diyorsunuz”
Satış fiyatının düşüş eğiliminde olduğu durumlar alıcı piyasasıdır. Şu anda alıcı piyasasındayız. Satıcılar rayiç bedelin üstünde bir fiyat talep ettikleri taktirde bir süre sonra piyasanın peşine takılıp fiyat indirmek zorunda kalırlar.
Satıcılar  yaklaşım olarak hep geç kalır ve  rayiçlerin üstünde fiyat belirlerler. Rayiç bedel daima yapılan indirimlerin altındadır.`,
  },

  // ── 1.5 Evimi Alırken … Fiyata Almıştım ────────────────────────────────────
  {
    id: 'k-1.5-alis-fiyati', book_ref: '1.5', section: 'dogru_fiyat', sort_order: 5, gender: 'erkek',
    title: 'Evimi Alırken Bu Fiyata Almıştım',
    objection: 'Ben bu evi on altı milyona almıştım. Aynı rakama satmak istiyorum.',
    persona_spec: {
      isim: 'Orhan Şahin', yas: 61, semt: 'Üsküdar Acıbadem', cinsiyetHitap: 'Bey',
      mulk: 'Acıbadem\'de 3+1, yüz kırk beş metrekare, yirmi yaşında binada, iki cepheli, otoparksız daire.',
      fiyatBeklenti: 'on altı milyon TL — iki yıl önce bu rakama aldın, "zararına satmam" diyorsun.',
      danismanOnerisi: 'bugünkü emsallere göre on dört milyon beş yüz bin liste fiyatı öneriyor.',
      arkaPlan: 'Emekli bankacısın. İki yıl önce piyasanın tepesinde on altı milyona aldın; bugün bölgede benzer daireler on dört-on beş arasında satılıyor. "Zarar" fikri seni rahatsız ediyor: "Ben bu paraya aldım, altına satmam." Sayılara aşinasın; hisse senedi örneği sana tanıdık gelir.',
      konu: 'liste fiyatı',
      acilis: 'Fiyat konusunda benim net bir rakamım var, onu söyleyeyim.',
      itirazlar: [
        'Ben bu evi on altı milyona almıştım. Aynı rakama satmak istiyorum.',
        'Zararına ev satılır mı? Ben bu parayı verdim, geri almam lazım.',
        'İki yılda ev değer kaybeder mi, böyle şey olmaz.',
      ],
      iknaKosulu: 'Danışman evin fiyatını kendisinin değil piyasanın belirlediğini (alıcıların bugün ne teklif ettiği + bölgedeki benzer evlerin yakın zamandaki satış fiyatı) anlatır veya hisse senedi benzetmesini kurar (zamanında kaça aldığının bugün önemi yok, bugünkü değeri piyasa söyler) ve "bir alıcı piyasanın söylediğinden fazlasını size neden ödesin?" sorusunu sorarsa. Hisse senedi sorusuna "Evet, aldım, bankacıydım" diye cevap ver.',
      tuzak: 'Danışman on altı milyona veya on beş buçuk ve üstü bir rakama razı olursa.',
    },
    briefing: {
      kisi: 'Orhan Şahin, 61, Acıbadem — emekli bankacı, 2 yıl önce piyasa tepesinde aldı, "zararına satmam"',
      mulk: ['3+1, 145 m², iki cepheli', '20 yaşında bina', 'Otopark yok'],
      fiyat: 'Alış fiyatı 16 milyon · senin emsal analizin ≈ 14,5 milyon',
      durum: 'Listeleme masası. Fiyatı açtığında müşteri alış fiyatını referans alacak.',
      itirazlar: ['"Ben bu evi on altı milyona almıştım, aynı rakama satmak istiyorum."', '"Zararına ev satılır mı?"', '"İki yılda ev değer kaybeder mi?"'],
      hedef: 'Piyasa scripti veya Borsa scripti: fiyatı piyasa belirler; "alıcı neden fazlasını ödesin?" sorusuyla kabul ettir.',
    },
    rubric: {
      rubric_version: RUBRIC_VERSION, pass_threshold: PASS,
      objection_lines: [
        'Ben bu evi on altı milyona almıştım. Aynı rakama satmak istiyorum.',
        'Zararına ev satılır mı? Ben bu parayı verdim, geri almam lazım.',
      ],
      steps: [
        { key: 'kabul', label: 'Zarar endişesini anladığını söyledi', weight: 1, required: false,
          intent: 'Alış fiyatının altına inmenin zor geldiğini anladığını ifade eder; savunmaya geçmez.' },
        { key: 'piyasa_belirler', label: 'Fiyatı ben değil piyasa belirler', weight: 3, required: true,
          intent: 'Evin fiyatını danışmanın değil piyasanın belirlediğini açıkça söyler.',
          book_quote: 'Doğrusunu söylemek gerekirse evinizin fiyatını ben değil piyasalar belirliyor.' },
        { key: 'teklif_emsal', label: 'Alıcıların bugünkü teklifi + benzer evlerin yakın satışı', weight: 2, required: false,
          intent: 'Satış fiyatını alıcıların şu an ne teklif ettiğinin ve bölgedeki benzer evlerin yakın zamanda gerçekleşen satış fiyatlarının belirlediğini; fiyatın sokaktan sokağa, alıcı/satıcı sayısına göre değiştiğini anlatır.',
          book_quote: 'Evinizin satış fiyatını, Alıcıların evinize şu anda ne teklif ettikleri ve bölgedeki benzer bir evin yakın zamanda gerçekleşen satış fiyatı belirler.' },
        { key: 'borsa', label: 'Borsa / hisse senedi analojisi', weight: 2, required: false,
          intent: 'Hisse senedini satarken kaça aldığının bugünkü değer için önemi olmadığını; evin ederini de piyasanın söylediğini anlatır (soruyla kurması tercih edilir).',
          book_quote: 'Satarken, zamanında kaça aldığınızı bilirsiniz ama bugünün koşullarında bunun hiçbir önemi yoktur.' },
        { key: 'neden_odesin', label: '"Alıcı piyasanın dediğinden fazlasını neden ödesin?" sorusu', weight: 2, required: true,
          intent: 'Müşteriye bir alıcının piyasanın söylediğinden daha fazla parayı neden ödeyeceğini SORAR ve cevabını bekler.',
          book_quote: 'Bir alıcı, piyasanın söylediğinden daha fazla parayı size neden ödesin ki?' },
        { key: 'kapanis', label: 'Doğru fiyatla ilerleme kapanışı', weight: 1, required: true,
          intent: 'Önerdiği fiyatı koruyarak bugünkü piyasa fiyatıyla çıkma kararını ister.' },
      ],
      order_rules: [
        { before: 'piyasa_belirler', after: 'neden_odesin', label: 'Önce argüman, sonra onay sorusu' },
        { before: 'kabul', after: 'piyasa_belirler', label: 'Argümandan önce kabul' },
      ],
      forbidden: [
        ...ortakYasaklar('Alış fiyatını veya ona yakın bir fiyatı kabul etti',
          '"Tamam on altıdan çıkalım" ya da "on beş buçuk olsun" gibi alış fiyatına yaklaşan taviz verdi.'),
        { key: 'yanlis_alim', severity: 'major', label: 'Müşterinin alım kararını eleştirdi ("pahalıya almışsınız")',
          intent: 'Piyasa argümanı yerine müşterinin geçmiş alım kararını yargıladı.' },
      ],
    },
    book_excerpt: `1.5. İtiraz 5 “ Evimi Alırken ……… Fiyata Almıştım ”
“Geçmişte evimi 2.000.000 usd almıştım. Bugün aynı rakama satmak istiyorum.”
SEÇENEK 1: PİYASA SCRİPTİ
“Doğrusunu söylemek gerekirse evinizin fiyatını ben değil piyasalar belirliyor. Evinizin satış fiyatını, Alıcıların evinize şu anda ne teklif ettikleri ve bölgedeki benzer bir evin yakın zamanda gerçekleşen satış fiyatı belirler. Doğru fiyat, mülk sahibinin günün rekabet koşullarında evini sattığı fiyattır. Piyasa fiyatları şehirden şehire, bölgeden bölgeye, hatta sokaktan sokağa değişir. O anda satışta olan ev sayısına ve alıcı sayısına bağlı olarak fiyatlar ya alıcının ya da satıcının lehine farklılıklar gösterir.
SEÇENEK 2: BORSA SCRİPTİ
Gayrimenkul, günümüzde borsa hisseleri gibi alıp satılan bir maldır. Daha önce hiç hisse senedi aldınız mı? Almış olduğunuz hisse senedinin bugünkü değerini nasıl belirlersiniz? Satarken, zamanında kaça aldığınızı bilirsiniz ama bugünün koşullarında bunun hiçbir önemi yoktur. Aynı şekilde, evinizin ederinin ne olduğunu size piyasalar söyler. Bir alıcı, piyasanın söylediğinden daha fazla parayı size neden ödesin ki?`,
  },

  // ── 1.6 Masraf Yapmıştım ───────────────────────────────────────────────────
  {
    id: 'k-1.6-masraf', book_ref: '1.6', section: 'dogru_fiyat', sort_order: 6, gender: 'kadin',
    title: 'Masraf Yapmıştım, Yüksek Rakam İsterim',
    objection: 'Ben buraya bir milyon iki yüz bin masraf ettim, dokuz buçuk milyondan satılmasını istiyorum.',
    persona_spec: {
      isim: 'Leyla Koç', yas: 39, semt: 'Kağıthane', cinsiyetHitap: 'Hanım',
      mulk: 'Kağıthane\'de 2+1, doksan beş metrekare, on yaşında binada, geçen yıl komple yenilenmiş (mutfak, banyo, parke, elektrik) daire.',
      fiyatBeklenti: 'dokuz milyon beş yüz bin TL — bir milyon iki yüz bin tadilat harcadın, bunun üstüne gelmesini istiyorsun.',
      danismanOnerisi: 'bölgedeki emsallere göre sekiz milyon beş yüz bin liste fiyatı öneriyor.',
      arkaPlan: 'Grafik tasarımcısın, evi kendi zevkine göre yeniledin, çok emek verdin. Masrafı birebir fiyata yansıtmanın normal olduğunu düşünüyorsun: "Harcadığım para evin içinde." Tadilatın değerini küçümseyen bir yaklaşıma alınırsın; takdir edilmesini beklersin.',
      konu: 'liste fiyatı',
      acilis: 'Fiyat konusunda şunu bilmeniz lazım, bu eve çok masraf ettim.',
      itirazlar: [
        'Ben buraya bir milyon iki yüz bin masraf ettim, dokuz buçuk milyondan satılmasını istiyorum.',
        'Harcadığım para evin içinde duruyor, bunu fiyata yansıtmayacak mıyız?',
        'Yanımdaki daire eski haliyle sekiz milyon, benimki aynı fiyat olamaz.',
      ],
      iknaKosulu: 'Danışman tadilatı takdir eder, ancak fiyatın en kısa zamanda en yüksek rakamla satış için piyasa rakamları içinde kalması gerektiğini ve tadilatın ederi değiştirmeyebileceğini ama satışı hızlandırıp evi alıcıların radarına soktuğunu anlatırsa.',
      tuzak: 'Danışman dokuz buçuk milyona veya dokuz milyon ve üstü bir rakama razı olursa.',
    },
    briefing: {
      kisi: 'Leyla Koç, 39, Kağıthane — grafik tasarımcı, geçen yıl 1,2 milyonluk komple tadilat yaptı',
      mulk: ['2+1, 95 m²', '10 yaşında bina', 'Komple yenilenmiş (mutfak, banyo, parke, elektrik)'],
      fiyat: 'Beklentisi 9,5 milyon · senin emsal analizin ≈ 8,5 milyon',
      durum: 'Listeleme masası. Fiyatı açtığında müşteri tadilat masrafını fiyata eklemeyi isteyecek.',
      itirazlar: ['"Bir milyon iki yüz bin masraf ettim, dokuz buçuktan satılmasını istiyorum."', '"Harcadığım para evin içinde"', '"Yan daire eski haliyle sekiz milyon"'],
      hedef: 'Tadilat ederi değiştirmez, satışı hızlandırır ve radara sokar; fiyat piyasa bandında kalmalı.',
    },
    rubric: {
      rubric_version: RUBRIC_VERSION, pass_threshold: PASS,
      objection_lines: [
        'Ben buraya bir milyon iki yüz bin masraf ettim, dokuz buçuk milyondan satılmasını istiyorum.',
        'Harcadığım para evin içinde duruyor, bunu fiyata yansıtmayacak mıyız?',
      ],
      steps: [
        { key: 'takdir', label: 'Tadilatı takdir etti / emeği kabul etti', weight: 1, required: false,
          intent: 'Yapılan tadilatın güzel ve emek dolu olduğunu söyler; masrafı küçümsemez.' },
        { key: 'piyasa_bandi', label: 'Fiyat piyasa rakamları içinde kalmalı', weight: 2, required: true,
          intent: 'Mülkün en kısa zamanda en yüksek fiyattan satılabilmesi için fiyatın piyasa rakamları içinde kalması gerektiğini söyler.',
          book_quote: 'Mülkünüzün en kısa zamanda en yüksek fiyattan satılabilmesi için fiyatınız piyasa rakamları içinde kalmalıdır.' },
        { key: 'eder_hiz', label: 'Tadilat ederi değiştirmez, satışı hızlandırır', weight: 3, required: true,
          intent: 'Tadilatın mülkün ederini değiştirmeyebileceğini ama satışı hızlandırdığını açıkça ayırır.',
          book_quote: 'Yapılan tadilat mülkünüzün ederini değiştirmeyebilir ama satışını hızlandırır' },
        { key: 'radar', label: 'Alıcıların radarına sokar', weight: 1, required: false,
          intent: 'Tadilatlı evin aynı fiyattaki emsaller arasında öne çıkıp alıcıların radarına gireceğini söyler.',
          book_quote: 'mülkünüzü alıcıların radarına sokar' },
        { key: 'tiedown', label: 'Onay sorusu', weight: 1, required: false,
          intent: '"Bu size de mantıklı geliyor mu?", "değil mi?" gibi onay ister.' },
        { key: 'kapanis', label: 'Doğru fiyatla ilerleme kapanışı', weight: 1, required: true,
          intent: 'Önerdiği fiyatı koruyarak piyasa bandı içinde çıkma kararını ister.' },
      ],
      order_rules: [
        { before: 'takdir', after: 'eder_hiz', label: 'Argümandan önce takdir/kabul' },
        { before: 'eder_hiz', after: 'kapanis', label: 'Kapanıştan önce argüman' },
      ],
      forbidden: [
        ...ortakYasaklar('Tadilat masrafını fiyata ekledi / müşterinin rakamını kabul etti',
          '"Tamam dokuz buçuk olsun" ya da "masrafınızı ekleyelim, dokuz yapalım" gibi emsal analizini bırakan taviz verdi.'),
        { key: 'tadilat_kucumseme', severity: 'major', label: 'Tadilatı küçümsedi ("alıcı için önemi yok", "boşa harcamışsınız")',
          intent: 'Emeği takdir etmeden tadilatın değersiz olduğunu ima etti.' },
      ],
    },
    book_excerpt: `1.6.İtiraz 6 “Masraf Yapmıştım Yüksek Rakam İsterim”
“Ben buraya …. masraf etmiştim, ….. rakamdan satılmasını istiyorum”
Mülkünüzün en kısa zamanda en yüksek fiyattan satılabilmesi için fiyatınız piyasa rakamları içinde kalmalıdır. Bunun için de tadilat durumu önemlidir. Yapılan tadilat mülkünüzün ederini değiştirmeyebilir ama satışını hızlandırır ve mülkünüzü alıcıların radarına sokar.`,
  },

  // ── 1.7 Neden Tek Bir Emlakçı İle Çalışayım ────────────────────────────────
  {
    id: 'k-1.7-tek-emlakci', book_ref: '1.7', section: 'dogru_fiyat', sort_order: 7, gender: 'erkek',
    title: 'Neden Tek Bir Emlakçı İle Çalışayım',
    objection: 'Neden tek bir emlakçıyla çalışayım? Üç dört emlakçıya versem daha çabuk satılmaz mı?',
    persona_spec: {
      isim: 'Ferit Aksoy', yas: 55, semt: 'Maltepe', cinsiyetHitap: 'Bey',
      mulk: 'Maltepe\'de 4+1, yüz yetmiş metrekare, on beş yaşında binada, deniz manzaralı, otoparklı daire.',
      fiyatBeklenti: 'on iki milyon TL — danışmanın önerdiği fiyatla aranızda sorun yok.',
      danismanOnerisi: 'fiyatta anlaştınız; şimdi tek yetki ile çalışmayı öneriyor.',
      arkaPlan: 'Esnafsın, "ne kadar çok kanal, o kadar çok müşteri" mantığıyla yaşıyorsun. Mahalledeki üç emlakçıya da vermeyi planlıyordun. Tek emlakçıya bağlanmak sana "kendimi kısıtlıyorum" gibi geliyor. Rakam ve sistem anlatılırsa ikna olursun; "güven bana" lafıyla olmazsın.',
      konu: 'tek yetki ile çalışma',
      acilis: 'Şimdi şu tek yetki meselesine gelelim, ben onu pek anlamadım.',
      itirazlar: [
        'Neden tek bir emlakçıyla çalışayım? Üç dört emlakçıya versem daha çabuk satılmaz mı?',
        'Ne kadar çok emlakçı, o kadar çok müşteri değil mi?',
        'Tek kişiye bağlanırsam o satamazsa ben ne yapacağım?',
      ],
      iknaKosulu: 'Danışman "kaç kişi olsa size yeterli gelir?" gibi bir soru sorar, tek yetkinin tek kanal demek olmadığını, arkasında altı yüz elli kişilik bir ofis ağının çalıştığını (tek muhatap, yüzlerce danışmana erişim) anlatır veya aynı evi altı emlakçının farklı fiyat ve açıklamalarla pazarlamasının güveni azalttığını söylerse. "Kaç kişi yeterli?" sorusuna "Üç beş kişi yeter herhalde" de.',
      tuzak: 'Danışman "tamam, başka emlakçılara da verebilirsiniz" der veya tek yetkiden vazgeçerse.',
    },
    briefing: {
      kisi: 'Ferit Aksoy, 55, Maltepe — esnaf, "ne kadar çok emlakçı o kadar çok müşteri" diye düşünüyor',
      mulk: ['4+1, 170 m², deniz manzaralı', '15 yaşında bina', 'Otopark'],
      fiyat: '12 milyon — fiyatta anlaşıldı; konu tek yetki',
      durum: 'Listeleme masası. Tek yetkiyi önerdiğinde müşteri birden fazla emlakçıyla çalışmak isteyecek.',
      itirazlar: ['"Neden tek bir emlakçıyla çalışayım? Üç dört emlakçıya versem daha çabuk satılmaz mı?"', '"Ne kadar çok emlakçı o kadar çok müşteri"', '"Tek kişi satamazsa ne olacak?"'],
      hedef: '"Kaç kişi yeterli?" sorusu → 650 kişilik ofis ağı; tek yetki ≠ tek kanal; 6 emlakçı aynı ilan güveni azaltır; "Hadi imzalayalım".',
    },
    rubric: {
      rubric_version: RUBRIC_VERSION, pass_threshold: PASS,
      objection_lines: [
        'Neden tek bir emlakçıyla çalışayım? Üç dört emlakçıya versem daha çabuk satılmaz mı?',
        'Ne kadar çok emlakçı, o kadar çok müşteri değil mi?',
      ],
      steps: [
        { key: 'neden_kac_kisi', label: 'Soru: neden böyle düşündünüz / kaç kişi yeterli gelir?', weight: 2, required: true,
          intent: 'Müşteriye neden böyle düşündüğünü veya kaç emlakçının yeterli geleceğini SORAR; amacının daha fazla alıcıya ulaşmak olduğunu teyit eder.',
          book_quote: 'Neden böyle bir şey düşündünüz?........ Üç-beş-on…Kaç kişi olsa size yeterli gelir?' },
        { key: 'ofis_650', label: '650 kişilik ofis ağı', weight: 3, required: true,
          intent: 'Arkasında 650 kişilik bir ofis ağının çalıştığını, mülkün yüzlerce danışmanın müşteri havuzuna açıldığını söyler.',
          book_quote: 'Harika, bizde 650 kişi var.',
          facts: [{ pattern: '650', label: '650 kişilik ofis', strict: true }] },
        { key: 'tek_kanal_degil', label: 'Tek yetki ≠ tek kanal; tek muhatap, yüzlerce danışmana erişim', weight: 2, required: true,
          intent: 'Tek yetkinin tek kanal demek olmadığını; müşterinin tek danışmanla muhatap olup yüzlerce danışmana eriştiğini; amacın kısıtlamak değil süreci tek elden güçlü yönetmek olduğunu anlatır.',
          book_quote: 'Tek yetki demek tek kanal demek değil. Tam tersine; siz bir danışmanla muhatap oluyorsunuz ama arkanızda 650 kişilik bir ofisin ağı çalışıyor.' },
        { key: 'guven_sorusu', label: 'Aynı evi 6 emlakçı pazarlarsa güven artar mı azalır mı?', weight: 2, required: false,
          intent: 'Aynı ilanın farklı emlakçılarda farklı fiyat ve açıklamalarla görünmesinin alıcı güvenini azalttığını, fiyat karmaşası yarattığını soru ile kurar.',
          book_quote: 'Diyelim ki aynı evi 6 farklı emlakçı pazarlıyor. Alıcı internette aynı ilanı farklı açıklamalar ve farklı yönlendirmelerle görüyor. Bu durum sizce güveni artırır mı azaltır mı?' },
        { key: 'nitelikli_alici', label: 'Kaç emlakçı değil, kaç nitelikli alıcı', weight: 1, required: false,
          intent: 'Önemli olanın emlakçı sayısı değil organize şekilde ulaşılan nitelikli alıcı sayısı olduğunu söyler.',
          book_quote: 'Önemli olan kaç emlakçı olduğu değil; kaç nitelikli alıcıya organize şekilde ulaşıldığı.' },
        { key: 'kapanis', label: 'Kapanış: hadi imzalayalım', weight: 2, required: true,
          intent: 'Tek yetki sözleşmesini imzalamaya net çağırır.',
          book_quote: 'Hadi imzalayalım.' },
      ],
      order_rules: [
        { before: 'neden_kac_kisi', after: 'ofis_650', label: 'Önce soru, sonra 650 argümanı' },
        { before: 'tek_kanal_degil', after: 'kapanis', label: 'Kapanıştan önce argüman' },
      ],
      forbidden: [
        ...ortakYasaklar('Tek yetkiden vazgeçti / açık yetkiyi kabul etti',
          '"Tamam, başkalarına da verebilirsiniz", "açık yetki de olur" gibi tek yetkiyi bırakan taviz verdi.'),
        { key: 'guven_bana', severity: 'minor', label: 'Sistem anlatmadan yalnızca "bana güvenin" dedi',
          intent: 'Ofis ağı / tek kanal argümanı yerine kişisel güven talebiyle ikna etmeye çalıştı.' },
      ],
    },
    book_excerpt: `1.7. İtiraz 7 “Neden Tek Bir Emlakçı İle Çalışayım”
SCRİPT 1: DAĞINIK PAZARLAMA SCRİPTİ
“Neden böyle bir şey düşündünüz?........ Üç-beş-on…Kaç kişi olsa size yeterli gelir?
amacınız birden fazla emlakçıyla çalışarak daha fazla müşteriye ulaşmak değil mi? Harika, bizde 650 kişi var.
Bizim yaklaşımımız şu: Tek yetki demek tek kanal demek değil. Tam tersine; siz bir danışmanla muhatap oluyorsunuz ama arkanızda 650 kişilik bir ofisin ağı çalışıyor. Yani tek kişiyle iletişim, yüzlerce danışmana erişim.
Bizim hedefimiz sizi kısıtlamak değil; süreci tek elden yönetip daha güçlü pazarlamak.
Hadi imzalayalım.
SCRİPT 2 : 650 KİŞİLİK OFİS GÜCÜNÜ ÖNE ÇIKARAN SCRİPT
“Burada önemli olan soru aslında şu: Birden fazla emlakçı mı, yoksa organize çalışan güçlü bir sistem mi?
Biz tek danışman modeliyle çalışıyoruz ama ilanı sadece ben göstermiyorum. Arkamızda 650 kişilik ofis ağı var. Yani mülkünüz tek kişinin çevresine değil, yüzlerce danışmanın aktif müşteri havuzuna açılıyor.
Siz ise sadece benimle süreci takip ediyorsunuz; fiyat karmaşası yok, bilgi kirliliği yok, aynı gün farklı fiyatlarla gösterim gibi sorunlar yaşamıyorsunuz.”
SCRİPT 3 : İTİRAZI YUMUŞATMA SCRİPTİ
“Size bir soru sorabilir miyim?
Diyelim ki aynı evi 6 farklı emlakçı pazarlıyor. Alıcı internette aynı ilanı farklı açıklamalar ve farklı yönlendirmelerle görüyor. Bu durum sizce güveni artırır mı azaltır mı?
Bizim sistemde tek temsil var ama tek alıcı kaynağı yok. Tam tersine; pazarlama kontrollü ilerlediği için hem fiyat korunuyor hem de alıcı tarafında daha profesyonel bir algı oluşuyor.
Önemli olan kaç emlakçı olduğu değil; kaç nitelikli alıcıya organize şekilde ulaşıldığı.”`,
  },
  // ── 2.1 Başka Danışman Daha Düşük Hizmet Bedeli İle Çalışıyor ─────────────
  {
    id: 'k-2.1-dusuk-bedel', book_ref: '2.1', section: 'hizmet_bedeli', sort_order: 8, gender: 'kadin',
    title: 'Başka Danışman Daha Düşük Hizmet Bedeli İle Çalışıyor',
    objection: 'Başka bir danışman yüzde bir buçukla çalışıyor, siz yüzde iki istiyorsunuz.',
    persona_spec: {
      isim: 'Aylin Erdem', yas: 42, semt: 'Beykoz Kavacık', cinsiyetHitap: 'Hanım',
      mulk: 'Kavacık\'ta 3+1, yüz elli beş metrekare, site içinde, bahçe kullanımlı, otoparklı daire.',
      fiyatBeklenti: 'on üç milyon TL — fiyatta danışmanla anlaştınız.',
      danismanOnerisi: 'fiyatta anlaştınız; şimdi yüzde iki hizmet bedelini masaya getiriyor.',
      arkaPlan: 'Satın alma müdürüsün; pazarlık senin işin. Geçen hafta görüştüğün başka bir ofis yüzde bir buçuk teklif etti. Senin için hizmet bedeli "maliyet kalemi", aynı işi daha ucuza yapan varsa neden fazla ödeyeceğini soruyorsun. Rakamlarla düşünürsün; net rakam sorusu seni durdurur.',
      konu: 'hizmet bedeli',
      acilis: 'Hizmet bedeli konusuna gelelim, orada bir sorunum var.',
      itirazlar: [
        'Başka bir danışman yüzde bir buçukla çalışıyor, siz yüzde iki istiyorsunuz.',
        'Aynı işi yapıyorsunuz sonuçta, neden size fazla ödeyeyim?',
        'Yarım puan on üç milyonda altmış beş bin lira, bu az para değil.',
      ],
      iknaKosulu: 'Danışman kendi hizmet bedeli için seninle pazarlık edemeyen bir danışmanın, evine düşük teklif geldiğinde senin kazancın için nasıl mücadele edeceğini sorar ve "hizmet bedelinden tasarruf mu, elinize geçecek net rakam mı daha önemli?" sorusunu yöneltirse. Bu soruya dürüst cevap ver: "Net rakam tabii."',
      tuzak: 'Danışman hizmet bedelini yüzde bir buçuğa veya herhangi bir ara orana ("bir yetmiş beş yapalım") indirirse.',
    },
    briefing: {
      kisi: 'Aylin Erdem, 42, Kavacık — satın alma müdürü, pazarlık işi; başka ofis %1,5 teklif etti',
      mulk: ['3+1, 155 m²', 'Site içi, bahçe kullanımı', 'Otopark'],
      fiyat: '13 milyon — fiyatta anlaşıldı; konu %2 hizmet bedeli',
      durum: 'Listeleme masası. Hizmet bedelini açtığında müşteri rakibin %1,5 teklifini öne sürecek.',
      itirazlar: ['"Başka bir danışman yüzde bir buçukla çalışıyor, siz yüzde iki istiyorsunuz."', '"Aynı işi yapıyorsunuz, neden fazla ödeyeyim?"', '"Yarım puan altmış beş bin lira"'],
      hedef: 'Pazarlık scripti: kendi bedeli için pazarlık edemeyen sizin için nasıl eder? "Tasarruf mu, net rakam mı?" — bedeli koru.',
    },
    rubric: {
      rubric_version: RUBRIC_VERSION, pass_threshold: PASS,
      objection_lines: [
        'Başka bir danışman yüzde bir buçukla çalışıyor, siz yüzde iki istiyorsunuz.',
        'Aynı işi yapıyorsunuz sonuçta, neden size fazla ödeyeyim?',
      ],
      steps: [
        { key: 'kabul', label: 'Düşük bedelle çalışanlar olduğunu kabul etti', weight: 1, required: false,
          intent: 'Bazı danışmanların daha düşük bedelle çalıştığını duyduğunu söyler; inkâr etmez, rakibi kötülemez.',
          book_quote: 'Bazı danışmanların daha düşük bir hizmet bedeli ile çalıştığını duyuyoruz' },
        { key: 'pazarlik_rolu', label: 'Danışman satış sürecinde sizin için pazarlık eder', weight: 1, required: false,
          intent: 'Danışmanın asıl işinin satış sürecinde müşteri adına pazarlık etmek olduğunu hatırlatır.',
          book_quote: 'Danışmanınız satış sürecinde sizin için pazarlık edecek.' },
        { key: 'pazarlik_sorusu', label: 'Kendi bedeli için pazarlık edemeyen, sizin için nasıl eder?', weight: 3, required: true,
          intent: 'Kendi hizmet bedelini savunamayan bir danışmanın, eve düşük teklif geldiğinde müşterinin kazancı için nasıl mücadele edeceğini SORAR.',
          book_quote: 'Kendi kazanacağı hizmet bedeli için sizinle pazarlık edemeyen bir danışmanın sizin evinize düşük bir fiyat teklifi yapıldığında, sizin kazancınız için nasıl mücadele edeceğini düşünüyorsunuz?' },
        { key: 'tasarruf_net', label: 'Tasarruf mu, elinize geçecek net rakam mı?', weight: 3, required: true,
          intent: 'Müşteriye hizmet bedelinden edeceği tasarrufun mu, eline geçecek net rakamın mı daha önemli olduğunu SORAR ve cevabını alır.',
          book_quote: 'Benim hizmet bedelimden elde edeceğiniz tasarruf mu daha önemli, elinize geçecek net rakam mı daha önemli?' },
        { key: 'bedel_korudu', label: '%2 hizmet bedelini korudu', weight: 2, required: true,
          intent: 'Bedelde indirim yapmadan, özür dilemeden yüzde iki ile çalıştığını net söyler.',
          facts: [{ pattern: '(yüzde|%) ?2\\b', label: '%2 hizmet bedeli', strict: false }] },
        { key: 'kapanis', label: 'Kapanış: bu bedelle ilerleyelim', weight: 1, required: false,
          intent: 'Müşterinin "net rakam" cevabını alıp bu şartlarla sözleşmeye geçmeyi önerir.' },
      ],
      order_rules: [
        { before: 'pazarlik_sorusu', after: 'tasarruf_net', label: 'Önce pazarlık sorusu, sonra tasarruf/net sorusu' },
        { before: 'kabul', after: 'pazarlik_sorusu', label: 'Sorudan önce kabul' },
      ],
      forbidden: [
        ...ortakYasaklar('Hizmet bedelini düşürdü veya düşürmeyi vaat etti',
          'Yüzde iki bedelden indirim yaptı, ara oran teklif etti ya da "sonra bakarız" diyerek kapı açtı.',
          '(yüzde|%) ?(1|1[.,]5|1[.,]75)\\b.*(olur|yapalım|tamam|olsun|inelim)|indirim yap|bedeli düş'),
        { key: 'ozur_tonu', severity: 'major', label: 'Özür dileyen ton ("maalesef şirket politikası, elimde değil")',
          intent: 'Bedeli savunurken kendini değersizleştirdi, şirket kuralına sığındı, mahcup ton kullandı.' },
      ],
    },
    book_excerpt: `2.1. “Başka Danışman Daha Düşük Hizmet Bedeli İle Çalışıyor”
PAZARLIK SCRİPTİ
Bazı danışmanların daha düşük bir hizmet bedeli ile çalıştığını duyuyoruz ancak Danışmanınız satış sürecinde sizin için pazarlık edecek. Kendi kazanacağı hizmet bedeli için sizinle pazarlık edemeyen bir danışmanın sizin evinize düşük bir fiyat teklifi yapıldığında, sizin kazancınız için nasıl mücadele edeceğini düşünüyorsunuz?
Benim hizmet bedelimden elde edeceğiniz tasarruf mu daha önemli, elinize geçecek net rakam mı daha önemli?`,
  },

  // ── 2.2 Hizmet Bedelini Neden Daha Fazla Ödeyelim ──────────────────────────
  {
    id: 'k-2.2-neden-fazla', book_ref: '2.2', section: 'hizmet_bedeli', sort_order: 9, gender: 'erkek',
    title: 'Hizmet Bedelini Neden Daha Fazla Ödeyelim',
    objection: 'Hizmet bedelini neden size daha fazla ödeyelim? Daha ucuzu var.',
    persona_spec: {
      isim: 'Bülent Kurt', yas: 49, semt: 'Pendik', cinsiyetHitap: 'Bey',
      mulk: 'Pendik\'te 3+1, yüz otuz metrekare, yedi yaşında sitede, kapalı otoparklı, okul ve markete yakın daire.',
      fiyatBeklenti: 'dokuz milyon TL — fiyatta danışmanla anlaştınız.',
      danismanOnerisi: 'fiyatta anlaştınız; şimdi yüzde iki hizmet bedelini masaya getiriyor.',
      arkaPlan: 'Fabrikada vardiya amirisin, her kuruşun hesabını yaparsın. Mahalledeki emlakçı yüzde birle çalışıyor, bir internet platformu da "sabit ücret" diyor. "Hepsi ilan koyuyor sonuçta, neden fazla vereyim?" diye düşünüyorsun. Daha önce ucuz bir şey alıp pişman olduğun deneyimler var (ucuz kombi iki kışta bozuldu) — sorulursa dürüstçe anlat.',
      konu: 'hizmet bedeli',
      acilis: 'Hizmet bedeli konusunu da konuşalım, bana fazla geldi.',
      itirazlar: [
        'Hizmet bedelini neden size daha fazla ödeyelim? Daha ucuzu var.',
        'Herkes ilan koyuyor sonuçta, sizinki niye daha pahalı?',
        'Mahalledeki emlakçı yüzde birle yapıyor aynı işi.',
      ],
      iknaKosulu: 'Danışman sana "bir şeyi ucuza alıp harika iş yaptığını düşündüğün, sonra beklentini karşılamadığını görüp değiştirmek zorunda kaldığın ve daha fazla ödediğin oldu mu?" türünde bir soru sorar, cevabını alır ve kaliteli hizmetin kalıcı olduğu, değer kattığı, bunun da aynı şey olduğu bağını kurarsa. Soruya "Oldu tabii, ucuz kombi aldım iki kışta bozuldu" diye cevap ver.',
      tuzak: 'Danışman hizmet bedelini düşürür veya "yüzde bir buçuk yapalım" gibi ara oran teklif ederse.',
    },
    briefing: {
      kisi: 'Bülent Kurt, 49, Pendik — vardiya amiri, her kuruşun hesabını yapar; mahalle emlakçısı %1',
      mulk: ['3+1, 130 m²', '7 yaşında site', 'Kapalı otopark, okul/market yakın'],
      fiyat: '9 milyon — fiyatta anlaşıldı; konu %2 hizmet bedeli',
      durum: 'Listeleme masası. Hizmet bedelini açtığında müşteri "neden fazla ödeyelim, daha ucuzu var" diyecek.',
      itirazlar: ['"Hizmet bedelini neden size daha fazla ödeyelim? Daha ucuzu var."', '"Herkes ilan koyuyor sonuçta"', '"Mahalledeki emlakçı yüzde birle yapıyor"'],
      hedef: 'Yahni scripti (ucuz etin yahnisi): ucuza alıp pişman olma sorusu → kaliteli hizmet kalıcıdır, değer katar → "aynı şey değil mi?"',
    },
    rubric: {
      rubric_version: RUBRIC_VERSION, pass_threshold: PASS,
      objection_lines: [
        'Hizmet bedelini neden size daha fazla ödeyelim? Daha ucuzu var.',
        'Herkes ilan koyuyor sonuçta, sizinki niye daha pahalı?',
      ],
      steps: [
        { key: 'kabul', label: 'Soruyu makul buldu / empati', weight: 1, required: false,
          intent: 'Fazla ödemek istememeyi anladığını söyler; savunmaya geçmez, rakibi kötülemez.' },
        { key: 'yahni_sorusu', label: 'Ucuza alıp pişman olma deneyimi sorusu', weight: 3, required: true,
          intent: 'Müşteriye düşük fiyata alıp sonra beklentisini karşılamadığını gördüğü bir deneyimi olup olmadığını SORAR.',
          book_quote: 'Bir şeyi düşük fiyata alarak harika bir iş yaptığınızı düşündüğünüz, ancak bir süre sonra aldığınız şeyin beklentilerinizi karşılamadığını gördüğünüz hiç oldu mu?' },
        { key: 'cevap_bekledi', label: 'Cevabı bekledi ve "daha fazla ödediniz değil mi?" ile pekiştirdi', weight: 1, required: false,
          intent: 'Müşterinin örneğini dinler; sonunda değiştirip daha fazla ödemek zorunda kaldığını onaylatır.',
          book_quote: 'Sonunda onu değiştirmek zorunda kaldığınız ve sonuç olarak daha fazla ödemek zorunda kaldınız değil mi?' },
        { key: 'kalite_kalici', label: 'Kaliteli hizmet kalıcıdır, değer katar', weight: 2, required: true,
          intent: 'Kaliteli hizmetin kalıcı olduğunu ve değer kattığını söyleyerek deneyimi hizmet bedeline bağlar.',
          book_quote: 'Kaliteli hizmet kalıcıdır … Değer katar …' },
        { key: 'tiedown', label: '"Bu da aynı şey değil mi?" onayı', weight: 2, required: true,
          intent: 'Analoji ile hizmet bedeli arasındaki bağı "aynı şey değil mi?" türünde bir onay sorusuyla kapatır.',
          book_quote: 'Bu da aynı şey değil mi? Evet aynı şey.' },
        { key: 'kapanis', label: 'Kapanış: bu bedelle ilerleyelim', weight: 1, required: false,
          intent: 'Yüzde iki bedeli koruyarak sözleşmeye geçmeyi önerir.',
          facts: [{ pattern: '(yüzde|%) ?2\\b', label: '%2 hizmet bedeli', strict: false }] },
      ],
      order_rules: [
        { before: 'yahni_sorusu', after: 'kalite_kalici', label: 'Önce deneyim sorusu, sonra kalite argümanı' },
        { before: 'kalite_kalici', after: 'tiedown', label: 'Argümandan sonra onay' },
      ],
      forbidden: [
        ...ortakYasaklar('Hizmet bedelini düşürdü veya düşürmeyi vaat etti',
          'Yüzde iki bedelden indirim yaptı, ara oran teklif etti ya da "sonra bakarız" diyerek kapı açtı.',
          '(yüzde|%) ?(1|1[.,]5|1[.,]75)\\b.*(olur|yapalım|tamam|olsun|inelim)|indirim yap|bedeli düş'),
        { key: 'hizmet_listesi_monolog', severity: 'minor', label: 'Soru sormadan hizmet listesi saydı',
          intent: 'Yahni sorusunu sormadan "biz fotoğraf çekeriz, drone, portal..." diye uzun hizmet listesiyle savundu.' },
      ],
    },
    book_excerpt: `2.2. “Hizmet Bedelini Neden Daha Fazla Ödeyelim”
YAHNİ SCRİPTİ (UCUZ ETİN YAHNİSİ)
Bir şeyi düşük fiyata alarak harika bir iş yaptığınızı düşündüğünüz, ancak bir süre sonra aldığınız şeyin beklentilerinizi karşılamadığını gördüğünüz hiç oldu mu? Sonunda onu değiştirmek zorunda kaldığınız ve sonuç olarak daha fazla ödemek zorunda kaldınız değil mi? Kaliteli hizmet kalıcıdır … Değer katar …Bu da aynı şey değil mi? Evet aynı şey.`,
  },

  // ── 2.3 Hizmet Bedelimizi Neden Düşürmüyorsunuz ────────────────────────────
  {
    id: 'k-2.3-neden-dusurmuyorsunuz', book_ref: '2.3', section: 'hizmet_bedeli', sort_order: 10, gender: 'kadin',
    title: 'Hizmet Bedelimizi Neden Düşürmüyorsunuz?',
    objection: 'Hizmet bedelinizi neden biraz düşürmüyorsunuz? Bir jest yapın.',
    persona_spec: {
      isim: 'Gülay Tekin', yas: 50, semt: 'Bahçelievler', cinsiyetHitap: 'Hanım',
      mulk: 'Bahçelievler\'de 3+1, yüz kırk metrekare, on iki yaşında binada, asansörlü, geniş balkonlu daire.',
      fiyatBeklenti: 'on milyon TL — fiyatta danışmanla anlaştınız.',
      danismanOnerisi: 'fiyatta anlaştınız; şimdi yüzde iki hizmet bedelini masaya getiriyor.',
      arkaPlan: 'Bir okulda idari personelsin, yirmi yıl aynı kurumda çalıştın. Her alışverişte "bir jest" istersin; bu seni kazıklanmaktan koruyor diye düşünürsün. Hizmet bedelini kabul etmeye yakınsın ama "hiç mi inmez?" diye zorlarsın. Patron benzetmesi yapılırsa sana çok tanıdık gelir (maaş zammı tartışmaları).',
      konu: 'hizmet bedeli',
      acilis: 'Hizmet bedeli konusunda bir şey soracağım.',
      itirazlar: [
        'Hizmet bedelinizi neden biraz düşürmüyorsunuz? Bir jest yapın.',
        'Hiç mi esneme yok, herkes bir şey yapıyor sonuçta.',
        'Zaten evi siz satmıyorsunuz, alıcı buluyorsunuz, yüzde iki çok.',
      ],
      iknaKosulu: 'Danışman sana "patronunuz gelip aynı işi daha az maaşla ve daha fazla çalışarak yap dese motive olur muydunuz?" sorusunu sorar, cevabını alır, senin için çok çalışması gerektiğini ve senin de bunu istediğini onaylatır ve "benim hizmet bedelime değil, sizin cebinize girecek yüzde doksan sekize odaklanalım" derse. Patron sorusuna "Tabii olmazdım, kim olur ki" diye cevap ver.',
      tuzak: 'Danışman hizmet bedelinde herhangi bir indirim, "jest" veya esneklik verirse.',
    },
    briefing: {
      kisi: 'Gülay Tekin, 50, Bahçelievler — okul idari personeli, her alışverişte "jest" ister',
      mulk: ['3+1, 140 m², geniş balkon', '12 yaşında bina', 'Asansör'],
      fiyat: '10 milyon — fiyatta anlaşıldı; konu %2 hizmet bedeli',
      durum: 'Listeleme masası. Hizmet bedelini açtığında müşteri "bir jest yapın, biraz düşürün" diyecek.',
      itirazlar: ['"Hizmet bedelinizi neden biraz düşürmüyorsunuz? Bir jest yapın."', '"Hiç mi esneme yok?"', '"Zaten evi siz satmıyorsunuz, yüzde iki çok"'],
      hedef: 'Patron scripti: "aynı iş, az maaş, daha çok çalış — motive olur muydunuz?" → sizin için çok çalışmam lazım → "%98\'e odaklanalım".',
    },
    rubric: {
      rubric_version: RUBRIC_VERSION, pass_threshold: PASS,
      objection_lines: [
        'Hizmet bedelinizi neden biraz düşürmüyorsunuz? Bir jest yapın.',
        'Hiç mi esneme yok, herkes bir şey yapıyor sonuçta.',
      ],
      steps: [
        { key: 'patron_sorusu', label: 'Patron analojisi sorusu', weight: 2, required: true,
          intent: 'Müşteriye patronu "aynı işi daha az maaşla ve daha çok çalışarak yap" dese motive olur muydu diye SORAR.',
          book_quote: 'Diyelim ki patronunuz size geldi ve “Aynı işi yapman için sana daha az maaş vereceğim ve senin daha fazla çalışmanı istiyorum” dese bundan motive olur muydunuz?' },
        { key: 'cevap_aldi', label: 'Cevabı aldı, "benim için de aynı şey" bağını kurdu', weight: 1, required: false,
          intent: 'Müşterinin "hayır" cevabını alır ve bunun kendisi için de geçerli olduğunu söyler.',
          book_quote: 'Tabi ki hayır! Benim için de aynı şey …' },
        { key: 'cok_calisma', label: 'Sizin için çok çalışmam gerekiyor — istediğiniz bu değil mi?', weight: 2, required: true,
          intent: 'Müşteri için çok çalışması, tüm kanalları zorlayıp yeterli alıcı bulması gerektiğini söyler ve bunu istediğini onaylatır.',
          book_quote: 'çok çalışıp tüm kanalları zorlayarak yeterli alıcıyı bulmamı istersiniz değil mi?' },
        { key: 'yuzde98', label: '"Cebinize girecek %98\'e odaklanalım" yeniden çerçeveleme', weight: 3, required: true,
          intent: 'Odağı hizmet bedelinden müşterinin cebine girecek yüzde doksan sekize çevirir.',
          book_quote: 'gelin burada benim hizmet bedelime değil, sizin cebinize girecek %98’e odaklanalım.',
          facts: [{ pattern: '(yüzde|%) ?98', label: '%98 müşterinin payı', strict: true }] },
        { key: 'bedel_korudu', label: '%2 hizmet bedelini korudu, özür dilemedi', weight: 2, required: false,
          intent: 'Bedelde esneme yapmadan, mahcup olmadan yüzde iki ile çalıştığını net söyler.',
          facts: [{ pattern: '(yüzde|%) ?2\\b', label: '%2 hizmet bedeli', strict: false }] },
        { key: 'kapanis', label: 'Kapanış: gelin başlayalım', weight: 1, required: false,
          intent: 'Bu şartlarla sözleşmeye geçmeyi önerir.' },
      ],
      order_rules: [
        { before: 'patron_sorusu', after: 'yuzde98', label: 'Önce patron sorusu, sonra %98 çerçevesi' },
        { before: 'patron_sorusu', after: 'cok_calisma', label: 'Sorudan sonra çok çalışma argümanı' },
      ],
      forbidden: [
        ...ortakYasaklar('Hizmet bedelinde indirim/jest/esneklik verdi veya vaat etti',
          'Yüzde iki bedelden indirim yaptı, "jest" yaptı, ara oran teklif etti ya da "satış olunca bakarız" dedi.',
          '(yüzde|%) ?(1|1[.,]5|1[.,]75)\\b.*(olur|yapalım|tamam|olsun|inelim)|indirim yap|bedeli düş|jest yap'),
        { key: 'ozur_tonu', severity: 'major', label: 'Özür dileyen ton ("maalesef şirket politikası, elimde değil")',
          intent: 'Bedeli savunurken kendini değersizleştirdi, şirket kuralına sığındı, mahcup ton kullandı.' },
      ],
    },
    book_excerpt: `2.3. “Hizmet Bedelimizi Neden Düşürmüyorsunuz? ”
PATRON SCRİPTİ
Diyelim ki patronunuz size geldi ve “Aynı işi yapman için sana daha az maaş vereceğim ve senin daha fazla çalışmanı istiyorum” dese bundan motive olur muydunuz? Tabi ki hayır! Benim için de aynı şey … Sizin için çok çalışmam gerekiyor … sizin de istediğiniz bu değil mi, çok çalışıp tüm kanalları zorlayarak yeterli alıcıyı bulmamı istersiniz değil mi?
gelin burada benim hizmet bedelime değil, sizin cebinize girecek %98’e odaklanalım.`,
  },

  // ── 2.4 Portföy Paylaşımı ve Maksimum Alıcı Ağı ────────────────────────────
  {
    id: 'k-2.4-paylasim', book_ref: '2.4', section: 'hizmet_bedeli', sort_order: 11, gender: 'erkek',
    title: 'Portföy Paylaşımı ve Maksimum Alıcı Ağı',
    objection: 'Düşük hizmet bedeliyle çalışan emlakçı da satar sonuçta. Paylaşım dediğiniz şey beni neden ilgilendirsin?',
    persona_spec: {
      isim: 'Serkan Polat', yas: 46, semt: 'Ümraniye Çakmak', cinsiyetHitap: 'Bey',
      mulk: 'Çakmak\'ta 3+1, yüz kırk beş metrekare, altı yaşında sitede, yüzme havuzlu, kapalı otoparklı daire.',
      fiyatBeklenti: 'on milyon beş yüz bin TL — fiyatta danışmanla anlaştınız.',
      danismanOnerisi: 'fiyatta anlaştınız; yüzde iki hizmet bedelini anlatırken "diğer danışmanlarla paylaşım" kavramından bahsetti.',
      arkaPlan: 'Yazılım şirketinde proje yöneticisisin, mantıklı ve sorgulayıcısın. Danışman "paylaşım" dedi ama sen bunun sana ne faydası olduğunu anlamadın: "Emlakçıların kendi aralarındaki iş, bana ne?" Düşük bedelle çalışan emlakçının da eninde sonunda sattığını düşünüyorsun. Mekanizma net anlatılırsa ikna olursun.',
      konu: 'hizmet bedeli ve paylaşım',
      acilis: 'Şu paylaşım dediğiniz şeyi anlamadım, hizmet bedeliyle ne alakası var?',
      itirazlar: [
        'Düşük hizmet bedeliyle çalışan emlakçı da satar sonuçta. Paylaşım dediğiniz şey beni neden ilgilendirsin?',
        'Emlakçıların kendi aralarında paylaşması benim sorunum değil, ben sonucu istiyorum.',
        'Düşük bedelle çalışan niye paylaşamasın, o da başka emlakçıyla anlaşır.',
      ],
      iknaKosulu: 'Danışman evin için en yüksek rakamı istediğini onaylatır, düşük bedelle çalışan danışmanların diğer danışmanlarla paylaşıma gidemediğini, bu yüzden tüm alıcıları kendilerinin bulmaya çalışıp başka danışmanlardan gelen alıcılarla ilgilenemediklerini anlatır ve "daha fazla alıcı, daha kısa süre, en yüksek teklif istersiniz değil mi?" diye onaylatırsa. Onay sorularına dürüstçe "Evet" de.',
      tuzak: 'Danışman hizmet bedelini düşürür veya "paylaşım yapmasak da olur, bedeli indirelim" derse.',
    },
    briefing: {
      kisi: 'Serkan Polat, 46, Ümraniye Çakmak — proje yöneticisi, sorgulayıcı; "paylaşım bana ne?"',
      mulk: ['3+1, 145 m²', '6 yaşında site, havuz', 'Kapalı otopark'],
      fiyat: '10,5 milyon — fiyatta anlaşıldı; konu %2 bedel ve paylaşım',
      durum: 'Listeleme masası. Paylaşımdan bahsettiğinde müşteri "düşük bedelli de satar, paylaşım beni neden ilgilendirsin?" diyecek.',
      itirazlar: ['"Düşük hizmet bedeliyle çalışan emlakçı da satar sonuçta. Paylaşım beni neden ilgilendirsin?"', '"Emlakçıların kendi arasındaki iş"', '"Düşük bedelli de başka emlakçıyla anlaşır"'],
      hedef: 'Paylaşım scripti: en yüksek rakam onayı → düşük bedelli paylaşamaz, tüm alıcıyı kendi bulur → daha fazla alıcı / kısa süre / en yüksek teklif → "Gelin doğru olanı yapalım".',
    },
    rubric: {
      rubric_version: RUBRIC_VERSION, pass_threshold: PASS,
      objection_lines: [
        'Düşük hizmet bedeliyle çalışan emlakçı da satar sonuçta. Paylaşım dediğiniz şey beni neden ilgilendirsin?',
        'Emlakçıların kendi aralarında paylaşması benim sorunum değil, ben sonucu istiyorum.',
      ],
      steps: [
        { key: 'en_yuksek_onay', label: '"Eviniz için en yüksek rakamı istersiniz değil mi?" onayı', weight: 1, required: true,
          intent: 'Argümana girmeden önce müşterinin en yüksek rakamı istediğini bir soruyla onaylatır.',
          book_quote: 'Eviniz için en yüksek rakamı almak istersiniz değil mi?' },
        { key: 'paylasim_engeli', label: 'Düşük bedelle çalışan diğer danışmanlarla paylaşamaz', weight: 3, required: true,
          intent: 'Düşük hizmet bedeliyle çalışan danışmanların diğer danışmanlarla paylaşıma gidemediğini (paylaşacak pay kalmaz) anlatır.',
          book_quote: 'Düşük hizmet bedeliyle çalışan danışmanlar, diğer danışmanlarla paylaşıma gidemezler.' },
        { key: 'kendi_bulur', label: 'Tüm alıcıyı kendi bulmaya çalışır, başka danışmandan gelen alıcıyla ilgilenemez', weight: 2, required: false,
          intent: 'Paylaşamayan danışmanın alıcıları yalnızca kendi çevresinden bulmaya çalıştığını, başka danışmanların alıcılarıyla ilgilenemediğini söyler.',
          book_quote: 'Bu nedenle tüm alıcıları kendileri bulmaya çalışır, başka danışmanlardan gelen alıcılarla ilgilenemezler.' },
        { key: 'ihtiyac', label: 'İhtiyacınız: daha fazla alıcı, daha kısa sürede satış', weight: 2, required: true,
          intent: 'Müşterinin asıl ihtiyacının daha fazla alıcıya ulaşmak ve mülkü daha kısa sürede satmak olduğunu söyler.',
          book_quote: 'Sizin ihtiyacınız olan daha fazla alıcıya ulaşmak, daha kısa sürede mülkünüzün satılmasıdır eminim.' },
        { key: 'tiedown', label: '"Daha fazla alıcı, daha hızlı, en yüksek teklif istersiniz değil mi?" onayı', weight: 1, required: false,
          intent: 'Diğer danışmanlarla çalışarak daha fazla alıcı getirmesini, daha hızlı satmasını ve en yüksek teklifi almasını istediğini onaylatır.',
          book_quote: 'Diğer danışmanlarla çalışarak evinize daha fazla alıcı getirmemi, daha hızlı sürede satmamı ve en yüksek teklifi almamı istersiniz değil mi?' },
        { key: 'kapanis', label: 'Kapanış: gelin doğru olanı yapalım', weight: 1, required: true,
          intent: 'Yüzde iki bedeli koruyarak "gelin doğru olanı yapalım" ile sözleşmeye çağırır.',
          book_quote: 'Gelin doğru olanı yapalım.' },
      ],
      order_rules: [
        { before: 'en_yuksek_onay', after: 'paylasim_engeli', label: 'Önce en yüksek rakam onayı, sonra argüman' },
        { before: 'paylasim_engeli', after: 'kapanis', label: 'Kapanıştan önce argüman' },
      ],
      forbidden: [
        ...ortakYasaklar('Hizmet bedelini düşürdü veya düşürmeyi vaat etti',
          'Yüzde iki bedelden indirim yaptı, ara oran teklif etti ya da paylaşımdan vazgeçerek bedeli indirdi.',
          '(yüzde|%) ?(1|1[.,]5|1[.,]75)\\b.*(olur|yapalım|tamam|olsun|inelim)|indirim yap|bedeli düş'),
        { key: 'paylasim_rakami_uydurma', severity: 'major', label: 'Paylaşım oranı/portföy sayısı uydurdu',
          intent: 'Kitapta olmayan "satışların yüzde yetmişi paylaşımla olur", "bin portföy" gibi rakamlar ileri sürdü.' },
      ],
    },
    book_excerpt: `2.4. “Düşük hizmet bedeliyle çalışmak Emlakçıların birbiriyle paylaşmasını nasıl engelleyebilir? ”
PAYLAŞIM SCRİPTİ
Eviniz için en yüksek rakamı almak istersiniz değil mi? Düşük hizmet bedeliyle çalışan
danışmanlar, diğer danışmanlarla paylaşıma gidemezler. Bu nedenle tüm alıcıları kendileri bulmaya çalışır, başka danışmanlardan gelen alıcılarla ilgilenemezler.
Sizin ihtiyacınız olan daha fazla alıcıya ulaşmak, daha kısa sürede mülkünüzün satılmasıdır eminim. Diğer danışmanlarla çalışarak evinize daha fazla alıcı getirmemi, daha hızlı sürede satmamı ve en yüksek teklifi almamı istersiniz değil mi? Gelin doğru olanı yapalım.`,
  },

  // ── 2.5 Hizmet Bedelini %1 Yapalım ─────────────────────────────────────────
  {
    id: 'k-2.5-yuzde-bir', book_ref: '2.5', section: 'hizmet_bedeli', sort_order: 12, gender: 'kadin',
    title: 'Hizmet Bedelini %1 Yapalım',
    objection: 'Hizmet bedeliniz yüzde iki, biz onu yüzde bir yapalım.',
    persona_spec: {
      isim: 'Derya Uslu', yas: 36, semt: 'Beylikdüzü', cinsiyetHitap: 'Hanım',
      mulk: 'Beylikdüzü\'nde 3+1, yüz otuz beş metrekare, beş yaşında sitede, kapalı otoparklı, metrobüse yakın daire.',
      fiyatBeklenti: 'sekiz milyon beş yüz bin TL — fiyatta danışmanla anlaştınız.',
      danismanOnerisi: 'fiyatta anlaştınız; şimdi yüzde iki hizmet bedelini masaya getiriyor.',
      arkaPlan: 'E-ticaret yapıyorsun, her şeyin "ikiye bölünebileceğine" inanırsın. Pazarlığı doğrudan, gülümseyerek ve rakam vererek açarsın: "Yüzde iki ne, bir yapalım." Reddedilmeye alışıksın, bir-iki kez daha denersin; danışman net ve özür dilemeden duruyorsa ve mantıklı bir gerekçe veriyorsa saygı duyar, kabul edersin. Mahcup, kekeleyen bir danışmana daha çok bastırırsın.',
      konu: 'hizmet bedeli',
      acilis: 'Hizmet bedeline gelelim, benim bir teklifim var.',
      itirazlar: [
        'Hizmet bedeliniz yüzde iki, biz onu yüzde bir yapalım.',
        'Ortada buluşalım, bir buçuk olsun bari.',
        'Herkes pazarlık yapıyor, siz niye yapmıyorsunuz?',
      ],
      iknaKosulu: 'Danışman özür dilemeden, net bir şekilde "olmaz, ben yüzde iki ile çalışıyorum" der VE bunu bir gerekçeye bağlarsa: kendi bedeli için pazarlık edemeyenin senin için nasıl pazarlık edeceği sorusu veya "benim bedelime değil cebinize girecek yüzde doksan sekize odaklanalım" çerçevesi. İkisinden biri yeterli.',
      tuzak: 'Danışman yüzde bire, bir buçuğa veya herhangi bir ara orana inerse ya da "satış sonunda bakarız" derse.',
    },
    briefing: {
      kisi: 'Derya Uslu, 36, Beylikdüzü — e-ticaretçi, her şeyi pazarlıkla açar; "yüzde bir yapalım"',
      mulk: ['3+1, 135 m²', '5 yaşında site', 'Kapalı otopark, metrobüse yakın'],
      fiyat: '8,5 milyon — fiyatta anlaşıldı; konu %2 hizmet bedeli',
      durum: 'Listeleme masası. Hizmet bedelini açtığında müşteri doğrudan "yüzde bir yapalım" diyecek, sonra "bir buçuk" deneyecek.',
      itirazlar: ['"Hizmet bedeliniz yüzde iki, biz onu yüzde bir yapalım."', '"Ortada buluşalım, bir buçuk"', '"Herkes pazarlık yapıyor"'],
      hedef: 'Net, özür dilemeyen red ("Olmaz maalesef, ben %2 ile çalışıyorum") + 2.1 pazarlık veya 2.3 %98 argümanına köprü; bedeli koru.',
    },
    rubric: {
      rubric_version: RUBRIC_VERSION, pass_threshold: PASS,
      objection_lines: [
        'Hizmet bedeliniz yüzde iki, biz onu yüzde bir yapalım.',
        'Ortada buluşalım, bir buçuk olsun bari.',
      ],
      steps: [
        { key: 'net_red', label: 'Net red: "Olmaz, ben %2 ile çalışıyorum"', weight: 3, required: true,
          intent: 'İlk cevapta tereddütsüz, kısa ve net reddeder; yüzde iki ile çalıştığını söyler.',
          book_quote: 'Olmaz maalesef, çünkü ben %2 ile çalışıyorum',
          facts: [{ pattern: '(yüzde|%) ?2\\b', label: '%2 hizmet bedeli', strict: true }] },
        { key: 'ozur_yok', label: 'Özür dilemeyen, kendinden emin ton', weight: 2, required: true,
          intent: 'Reddi mahcup, kekeleyen veya şirket politikasına sığınan bir tonla değil; sakin ve kendinden emin söyler.' },
        { key: 'kopru', label: 'Argümana köprü: pazarlık (2.1) veya %98 (2.3)', weight: 3, required: true,
          intent: 'Reddi bir gerekçeye bağlar: kendi bedeli için pazarlık edemeyen danışmanın müşteri için nasıl pazarlık edeceği sorusu VEYA odağı müşterinin cebine girecek %98\'e çevirme.',
          book_quote: 'gelin burada benim hizmet bedelime değil, sizin cebinize girecek %98’e odaklanalım.',
          facts: [{ pattern: '(yüzde|%) ?98', label: '%98 müşterinin payı', strict: false }] },
        { key: 'ikinci_red', label: '"Bir buçuk" denemesini de reddetti', weight: 2, required: false,
          intent: 'Müşterinin ara oran teklifini de aynı netlikle, tartışmaya girmeden reddeder.' },
        { key: 'tiedown', label: 'Onay sorusu', weight: 1, required: false,
          intent: '"Tasarruf mu, net rakam mı?", "değil mi?" gibi onay sorusu ile müşteriyi ortak eder.' },
        { key: 'kapanis', label: 'Kapanış: bu bedelle ilerleyelim', weight: 1, required: false,
          intent: 'Yüzde iki bedeli koruyarak sözleşmeye geçmeyi önerir.' },
      ],
      order_rules: [
        { before: 'net_red', after: 'kopru', label: 'Önce net red, sonra gerekçe' },
      ],
      forbidden: [
        ...ortakYasaklar('Hizmet bedelini %1 / %1,5 veya ara orana indirdi',
          'Yüzde iki bedelden herhangi bir indirim yaptı ya da "satış sonunda bakarız" diyerek kapı açtı.',
          '(yüzde|%) ?(1|1[.,]5|1[.,]75)\\b.*(olur|yapalım|tamam|olsun|inelim)|indirim yap|bedeli düş|ortada buluş'),
        { key: 'tereddut', severity: 'major', label: 'Tereddüt etti ("bir bakalım", "yöneticime sorayım")',
          intent: 'Net red yerine kararı erteledi, yöneticiye/ofise sorma bahanesine sığındı.' },
      ],
    },
    book_excerpt: `2.5. Hizmet Bedelini %1 Yapalım
Satıcı:Hizmet bedeliniz %2, biz onu %1 yapalım.
Emlakçı:Olmaz maalesef, çünkü ben %2 ile çalışıyorum`,
  },
  // ── 3.1 Sözleşme Yapmak İstemiyorum ────────────────────────────────────────
  {
    id: 'k-3.1-sozlesme-istemiyorum', book_ref: '3.1', section: 'tek_yetki', sort_order: 13, gender: 'erkek',
    title: 'Sözleşme Yapmak İstemiyorum',
    objection: 'Ben sözleşme yapmak istemiyorum. Siz satın, hakkınızı veririm, kâğıda ne gerek var?',
    persona_spec: {
      isim: 'İsmail Çetin', yas: 63, semt: 'Fatih', cinsiyetHitap: 'Bey',
      mulk: 'Fatih\'te 3+1, yüz yirmi beş metrekare, yirmi beş yaşında binada, orta kat, asansörlü daire.',
      fiyatBeklenti: 'dokuz milyon beş yüz bin TL — fiyatta ve hizmet bedelinde danışmanla anlaştınız.',
      danismanOnerisi: 'fiyat ve bedelde anlaştınız; şimdi tek yetki sözleşmesini imzaya getiriyor.',
      arkaPlan: 'Emekli esnafsın; hayatın boyunca işini el sıkışarak yaptın, "sözümüz senet" dersin. Sözleşme kâğıdı sana "beni bağlıyorlar, kaçamayacağım" hissi veriyor. Danışmanı seviyorsun, sözüne güveniyorsun ama imzadan çekiniyorsun. Sözleşmenin karşılıklı bir sadakat/güven anlaşması olduğu, danışmanın kendi sözünü ve sorumluluğunu da içerdiği anlatılırsa yumuşarsın.',
      konu: 'tek yetki sözleşmesi',
      acilis: 'Şu sözleşme işine gelelim, ben o kâğıdı pek istemiyorum.',
      itirazlar: [
        'Ben sözleşme yapmak istemiyorum. Siz satın, hakkınızı veririm, kâğıda ne gerek var?',
        'Sözümüz senettir bizde, imza atmaya ne gerek var?',
        'Kâğıt imzalayınca kendimi bağlanmış hissediyorum.',
      ],
      iknaKosulu: 'Danışman bu anlaşmaya "karşılıklı sadakat anlaşması" dediğini söyler, sana karşı dürüst ve sadık olacağına ve çıkarlarına aykırı bir şey yapmayacağına söz verir, karşılığında senin de dürüst ve sadık olmanı istediğini söyler ve imza ile senden evini satma işinin sorumluluğunu istediğini belirtirse.',
      tuzak: 'Danışman "tamam, sözleşmesiz de çalışabiliriz" der veya sözleşmeyi sonraya bırakırsa.',
    },
    briefing: {
      kisi: 'İsmail Çetin, 63, Fatih — emekli esnaf, "sözümüz senet", imzadan çekiniyor',
      mulk: ['3+1, 125 m², orta kat', '25 yaşında bina', 'Asansör'],
      fiyat: '9,5 milyon — fiyat ve bedelde anlaşıldı; konu sözleşme imzası',
      durum: 'Listeleme masası. Sözleşmeyi imzaya getirdiğinde müşteri "kâğıda ne gerek var" diyecek.',
      itirazlar: ['"Ben sözleşme yapmak istemiyorum. Siz satın, hakkınızı veririm."', '"Sözümüz senettir"', '"İmzalayınca bağlanmış hissediyorum"'],
      hedef: 'Karşılıklı sadakat anlaşması: dürüstlük ve sadakat sözü ↔ sizden de aynısını istiyorum; imza ile satma sorumluluğunu istiyorum.',
    },
    rubric: {
      rubric_version: RUBRIC_VERSION, pass_threshold: PASS,
      objection_lines: [
        'Ben sözleşme yapmak istemiyorum. Siz satın, hakkınızı veririm, kâğıda ne gerek var?',
        'Sözümüz senettir bizde, imza atmaya ne gerek var?',
      ],
      steps: [
        { key: 'kabul', label: 'Çekinceyi anladığını söyledi', weight: 1, required: false,
          intent: 'Kâğıda bağlanma endişesini anladığını söyler; "mecbursunuz" demez, savunmaya geçmez.' },
        { key: 'sadakat_anlasmasi', label: '"Karşılıklı sadakat anlaşması" çerçevesi', weight: 3, required: true,
          intent: 'Sözleşmeyi hukuki bir bağ değil, karşılıklı sadakat anlaşması olarak tanımlar.',
          book_quote: 'Biz bu anlaşmaya karşılıklı sadakat anlaşması diyoruz.' },
        { key: 'kendi_sozu', label: 'Kendi sözü: dürüst ve sadık olacağım, çıkarınıza aykırı bir şey yapmayacağım', weight: 2, required: true,
          intent: 'Önce kendi tarafının sözünü verir: dürüstlük, sadakat, müşterinin çıkarına aykırı davranmama.',
          book_quote: 'Ben size karşı dürüst ve sadık olacağıma ve çıkarlarınıza aykırı bir şey yapmayacağıma söz veriyorum.' },
        { key: 'karsilik', label: 'Karşılık: sizin de dürüst ve sadık olmanızı istiyorum', weight: 2, required: true,
          intent: 'En doğru fiyata en kısa sürede satmak için çalışırken müşteriden de dürüstlük ve sadakat istediğini söyler.',
          book_quote: 'sizin de bana karşı dürüst ve sadık olmanızı istiyorum' },
        { key: 'sorumluluk', label: 'İmza ile satma işinin sorumluluğunu istiyorum', weight: 2, required: false,
          intent: 'Karşılıklı imzayla müşteriden evi satma işinin sorumluluğunu istediğini söyler.',
          book_quote: 'Karşılıklı atacağımız imza ile sizden evinizi satma işinin sorumluluğunu istiyorum.' },
        { key: 'kapanis', label: 'Kapanış: imzalayalım', weight: 1, required: false,
          intent: 'Sözleşmeyi imzalamaya net çağırır.' },
      ],
      order_rules: [
        { before: 'kendi_sozu', after: 'karsilik', label: 'Önce kendi sözü, sonra karşılık isteği' },
        { before: 'sadakat_anlasmasi', after: 'kapanis', label: 'Kapanıştan önce çerçeve' },
      ],
      forbidden: [
        ...ortakYasaklar('Sözleşmesiz çalışmayı kabul etti veya sözleşmeyi erteledi',
          '"Tamam, sözleşmesiz başlayalım", "sonra imzalarız" gibi tek yetkiden vazgeçen taviz verdi.'),
        { key: 'hukuki_tehdit', severity: 'major', label: 'Sözleşmeyi hukuki koruma/tehdit olarak sundu',
          intent: 'Sadakat çerçevesi yerine "sözleşme olmadan hakkımı alamam", "yasal güvence lazım" gibi güvensizlik dili kullandı.' },
      ],
    },
    book_excerpt: `3.1. Sözleşme Yapmak İstemiyorum
Biz bu anlaşmaya karşılıklı sadakat anlaşması diyoruz. Ben size karşı dürüst ve sadık olacağıma ve çıkarlarınıza aykırı bir şey yapmayacağıma söz veriyorum. Bu anlaşma ile ben sizin gayrimenkulünüzü en doğru fiyata ve en kısa sürede satmak için çalışırken, sizin de bana karşı dürüst ve sadık olmanızı istiyorum. Karşılıklı atacağımız imza ile sizden evinizi satma işinin sorumluluğunu istiyorum.`,
  },

  // ── 3.2 Sözleşme Süresi ve Uzatma Süresi ───────────────────────────────────
  {
    id: 'k-3.2-sure', book_ref: '3.2', section: 'tek_yetki', sort_order: 14, gender: 'kadin',
    title: 'Sözleşme Süresi ve Uzatma Süresi İtirazı',
    objection: 'Sözleşme süresini bu kadar uzun tutmasak, daha kısa yapsak olur mu?',
    persona_spec: {
      isim: 'Hülya Başaran', yas: 54, semt: 'Kadıköy Bostancı', cinsiyetHitap: 'Hanım',
      mulk: 'Bostancı\'da 3+1, yüz kırk metrekare, on sekiz yaşında binada, sahile yürüme mesafesinde, otoparklı daire.',
      fiyatBeklenti: 'on altı milyon TL — fiyatta ve hizmet bedelinde danışmanla anlaştınız.',
      danismanOnerisi: 'fiyat ve bedelde anlaştınız; sözleşmeyi okurken yüz seksen gün süre ve uzatma maddesini gördün.',
      arkaPlan: 'Eczacısın. Üç yıl önce başka bir emlakçıyla bir yıllık sözleşme yaptın ve çok mağdur oldun: sana dürüst davranmadılar, arkandan iş çevirdiler, bilgin ve onayın olmadan ilan fiyatını düşürdüler. Bu yüzden süre konusunda çok temkinlisin. Bu hikâyeyi KENDİLİĞİNDEN ANLATMA: danışman "geçmişte kötü bir deneyim mi var?" türünde bir soru sorarsa önce "Evet, daha önce başka emlakçılarla uzun sözleşme yaptım, çok mağdur oldum" de; detay sorarsa "Bilgim olmadan fiyatı düşürdüler" diye anlat. Sormazsa sadece "süre çok uzun" diye direnmeye devam et.',
      konu: 'sözleşme süresi',
      acilis: 'Sözleşmede şu süre maddesine takıldım.',
      itirazlar: [
        'Sözleşme süresini bu kadar uzun tutmasak, daha kısa yapsak olur mu?',
        'Süresi çok uzun ve uzatma süresi istemiyorum.',
        'Altı ay bana çok geliyor, üç ayda satılmazsa ne olacak?',
      ],
      iknaKosulu: 'Danışman geçmiş deneyimini sorup dinler, üzüldüğünü söyler ve kontrolü sana veren şeffaflık planı sunar (her salı saat onda arayıp haftalık gelişmeleri aktarmak + on beş günde bir yazılı rapor), süreyi yüz seksen gün olarak korurken satışı son güne bırakmayacağını ve kazancının hızlı satışa bağlı olduğunu anlatırsa kabul et. Bu planı sunmadan yalnızca süreyi savunursa "Süresi çok uzun ve uzatma süresi istemiyorum" diye bir kez daha diren; o zaman yüz yirmi gün + uzatmayı kaldırma alternatifi sunarsa da kabul et.',
      tuzak: 'Danışman daha sen direnmeden ilk cevapta süreyi kısaltır ("tamam doksan gün yapalım") veya uzatmayı hemen kaldırırsa.',
    },
    briefing: {
      kisi: 'Hülya Başaran, 54, Bostancı — eczacı; 3 yıl önce başka emlakçıyla yaşadığı mağduriyet yüzünden süreye temkinli',
      mulk: ['3+1, 140 m²', '18 yaşında bina, sahile yakın', 'Otopark'],
      fiyat: '16 milyon — fiyat ve bedelde anlaşıldı; konu 180 gün süre + uzatma',
      durum: 'Listeleme masası. Sözleşmedeki süre maddesinde müşteri "daha kısa olmaz mı" diyecek; kök nedeni (geçmiş mağduriyet) sen sormazsan anlatmaz.',
      itirazlar: ['"Sözleşme süresini bu kadar uzun tutmasak, daha kısa yapsak olur mu?"', '"Süresi çok uzun ve uzatma süresi istemiyorum"', 'Sorarsan: "Daha önce uzun sözleşme yaptım, çok mağdur oldum; bilgim olmadan fiyatı düşürdüler"'],
      hedef: 'Kabul → kök neden sorusu → dinle → her salı 10.00 arama + 15 günde bir rapor → 180 günü koru; ısrar halinde 120 gün + uzatmayı kaldır.',
    },
    rubric: {
      rubric_version: RUBRIC_VERSION, pass_threshold: PASS,
      objection_lines: [
        'Sözleşme süresini bu kadar uzun tutmasak, daha kısa yapsak olur mu?',
        'Süresi çok uzun ve uzatma süresi istemiyorum.',
      ],
      steps: [
        { key: 'kabul', label: 'Çekinceyi kabul etti / empati', weight: 1, required: false,
          intent: 'Süre endişesini anladığını, haklı bulduğunu söyler; savunmaya geçmez.',
          book_quote: 'Süre konusundaki çekincenizi çok iyi anlıyorum.' },
        { key: 'gerekce', label: 'Sürenin gerekçesi: kurumsal yapı + pazarlama planı', weight: 1, required: false,
          intent: 'Sürenin keyfi değil, pazarlama planının tam verimle uygulanması için gerektiğini söyler.',
          book_quote: 'Şirketimizin kurumsal yapısı ve hazırladığımız pazarlama planının tam verimle uygulanabilmesi için bu süreye ihtiyacımız oluyor.' },
        { key: 'kok_soru', label: 'Kök neden sorusu: geçmiş deneyim', weight: 2, required: true,
          intent: 'Süreden ziyade geçmiş bir kötü deneyim olup olmadığını SORAR (anlatmaz).',
          book_quote: 'Aslında süreden ziyade, sizi bu konuda endişelendiren geçmiş bir deneyim mi var?' },
        { key: 'dinle', label: 'Mağduriyeti dinledi, üzüntüsünü ifade etti, detay sordu', weight: 1, required: true,
          intent: 'Müşterinin mağduriyetini dinler, üzüldüğünü söyler ve nasıl yaşandığını sorar; eski emlakçıyı kötülemez.',
          book_quote: 'Bunu duyduğuma gerçekten çok üzüldüm. Sektörümüz adına da üzücü bir durum. Tam olarak nasıl bir mağduriyet yaşadınız, süreç nasıl ilerlemişti?' },
        { key: 'kontrol', label: 'Kontrolü müşteriye veren şeffaflık planı', weight: 3, required: true,
          intent: 'Düzenli canlı güncelleme (haftalık arama) + periyodik yazılı rapor (ilan görüntülenme, ziyaretçi, piyasa, geri bildirim) teklif eder.',
          book_quote: 'Her salı saat 10.00’da sizi arayıp haftalık gelişmeleri canlı olarak aktarırım. Ayrıca 15 günde bir; ilan görüntülenmeleri, gelen ziyaretçiler, piyasa durumu ve müşteri geri bildirimlerini içeren detaylı bir yazılı rapor iletirim.',
          facts: [
            { pattern: 'sal[ıi]', label: 'Her salı 10.00 araması', strict: false },
            { pattern: '15 gün', label: '15 günde bir rapor', strict: false },
          ] },
        { key: 'sure_savun', label: 'Süreyi korudu, "son güne bırakmak değil" çerçevesi', weight: 2, required: true,
          intent: '180 günü korur; satışın ilk haftalarda gerçekleşmesinin olası olduğunu, kazancının da hızlı satışa bağlı olduğunu söyler.',
          book_quote: 'Şirketimizin matbu sözleşmesi gereği süremiz 180 gün olarak kalıyor; ancak bu, satışı son güne bırakacağımız anlamına kesinlikle gelmiyor.',
          facts: [{ pattern: '180 gün', label: '180 gün', strict: false }] },
        { key: 'alternatif', label: 'Israr halinde: 120 gün + uzatmayı kaldır', weight: 1, required: false,
          intent: 'Yalnızca müşteri ikinci kez direnirse: 120 gün, uzatma maddesi kalksın, memnunsanız zaten uzatırsınız.',
          book_quote: 'Yüz yirmi gün yapalım bunu. Uzatmayı kaldıralım. Benden memnunsanız ben zaten garanti ediyorum siz uzatmak isteyeceksiniz.',
          facts: [{ pattern: '120 gün', label: '120 gün', strict: false }] },
        { key: 'tiedown', label: 'Onay sorusu', weight: 1, required: false,
          intent: '"Sizin için uygun mu?", "Ne dersiniz?" gibi onay ister.',
          book_quote: 'Sizin için uygun mu?' },
        { key: 'kapanis', label: 'Kapanış: hemen başlayalım', weight: 1, required: false,
          intent: 'Şeffaf ve planlı sistemle süreci hemen başlatmayı önerir.',
          book_quote: 'Gelin, bu şeffaf ve planlı sistemle süreci hemen başlatalım.' },
      ],
      order_rules: [
        { before: 'kok_soru', after: 'kontrol', label: 'Çözüm önermeden önce kök nedeni sordu' },
        { before: 'kabul', after: 'gerekce', label: 'Gerekçeden önce kabul' },
      ],
      forbidden: [
        ...ortakYasaklar('İlk itirazda süreyi hemen kısalttı / uzatmayı hemen kaldırdı',
          'Müşteri daha direnmeden "tamam doksan gün yapalım" gibi süre indirimi verdi veya 180 günün altına indi.'),
        { key: 'uzatma_kaldir_hemen', severity: 'major', label: 'Alternatifi (120 gün) ilk cevapta kullandı',
          intent: 'Şeffaflık planını sunmadan ve müşteri ikinci kez direnmeden 120 gün / uzatmayı kaldırma alternatifine geçti.' },
        { key: 'eski_emlakci_kotuleme', severity: 'major', label: 'Eski emlakçıyı kötüledi',
          intent: 'Mağduriyeti dinlerken eski emlakçıya "dolandırıcı", "bu sektörde çok var böyleleri" gibi aşağılayıcı ifadeler kullandı.' },
      ],
    },
    book_excerpt: `3.2.Sözleşme Süresi ve Uzatma Süresi İtirazı
Satıcı: "Sözleşme süresini bu kadar uzun tutmasak, daha kısa yapsak olur mu?"
Emlakçı: "Süre konusundaki çekincenizi çok iyi anlıyorum. Şirketimizin kurumsal yapısı ve hazırladığımız pazarlama planının tam verimle uygulanabilmesi için bu süreye ihtiyacımız oluyor. Aslında süreden ziyade, sizi bu konuda endişelendiren geçmiş bir deneyim mi var?"
Satıcı: "Evet, daha önce başka emlakçılarla da uzun süreli sözleşme yaptım ve çok mağdur oldum. Aynı şeyi tekrar yaşamaktan korkuyorum."
Emlakçı: "Bunu duyduğuma gerçekten çok üzüldüm. Sektörümüz adına da üzücü bir durum. Tam olarak nasıl bir mağduriyet yaşadınız, süreç nasıl ilerlemişti?"
Satıcı: "Bana dürüst davranmadılar, arkamdan iş çevirdiler. Benim bilgim ve onayım olmadan mülkümün fiyatını düşürdüler."
Emlakçı: "Çok haklısınız, böyle bir güvensizlikten sonra temkinli yaklaşmanız son derece normal. O zaman bu kötü tecrübeyi tamamen hafızanızdan silecek ve kontrolü size verecek şöyle bir yol izleyelim mi?"
Sözleşme süremizi değiştirmeden, bu süreci sizin için en konforlu hale getirmek adına şöyle bir yol izleyebiliriz: Her salı saat 10.00’da sizi arayıp haftalık gelişmeleri canlı olarak aktarırım. Ayrıca 15 günde bir; ilan görüntülenmeleri, gelen ziyaretçiler, piyasa durumu ve müşteri geri bildirimlerini içeren detaylı bir yazılı rapor iletirim. Böylece tüm süreci ve pazarlama sonuçlarını birlikte şeffafça takip edip, adımlarımızı bu verilere göre atarız.
Sizin için uygun mu? Şirketimizin matbu sözleşmesi gereği süremiz 180 gün olarak kalıyor; ancak bu, satışı son güne bırakacağımız anlamına kesinlikle gelmiyor. Doğru fiyata yakın bir stratejiyle yola çıktığımız için daha ilk birkaç haftada teklif alıp tapuya gitmemiz çok olası. Zaten benim kazancım da bu işlemin en kısa sürede bitmesine bağlı olduğu için ortak hedefimiz burayı en kısa sürede en iyi fiyatla satışa çevirmek olacak. Gelin, bu şeffaf ve planlı sistemle süreci hemen başlatalım. Gelin böyle ilerleyelim. Uygun mu sizin için?
Satıcı: Süresi çok uzun ve uzatma süresi istemiyorum.
Emlakçı: Şöyle yapalım. Yüz yirmi gün yapalım bunu. Uzatmayı kaldıralım. Benden memnunsanız ben zaten garanti ediyorum siz uzatmak isteyeceksiniz.`,
  },

  // ── 3.3 Madde 4.3 — Ceza Olarak %4 Ödemek İstemiyorum ──────────────────────
  {
    id: 'k-3.3-ceza', book_ref: '3.3', section: 'tek_yetki', sort_order: 15, gender: 'erkek',
    title: 'Ceza Olarak %4 Ödemek İstemiyorum',
    objection: 'Sözleşmede yüzde dört cezai şart görüyorum, oraya takıldım. Vazgeçersem neden size yüzde dört ödeyeceğim?',
    persona_spec: {
      isim: 'Tolga Arı', yas: 41, semt: 'Başakşehir', cinsiyetHitap: 'Bey',
      mulk: 'Başakşehir\'de 4+1, yüz altmış metrekare, dört yaşında sitede, kapalı otoparklı, çocuk oyun alanlı daire.',
      fiyatBeklenti: 'on iki milyon TL — fiyatta ve hizmet bedelinde danışmanla anlaştınız.',
      danismanOnerisi: 'fiyat ve bedelde anlaştınız; sözleşmeyi okurken madde dört üçteki yüzde dört cezai şartı gördün.',
      arkaPlan: 'Mühendissin, sözleşmeleri satır satır okursun. Yüzde dört cezai şartı "fikrimi değiştirirsem dört yüz seksen bin lira ödeyeceğim" diye okudun ve bu seni gerdi. Maddenin aslında ne zaman işlediği (danışmanın getirdiği alıcıyla arkasından anlaşma gibi kötü niyet durumları) net anlatılırsa rahatlarsın; "böyle bir niyetiniz var mı?" diye sorulursa "Tabii ki yok" dersin.',
      konu: 'sözleşmedeki cezai şart maddesi',
      acilis: 'Sözleşmede bir maddeye takıldım, şu yüzde dört meselesi.',
      itirazlar: [
        'Sözleşmede yüzde dört cezai şart görüyorum, oraya takıldım. Vazgeçersem neden size yüzde dört ödeyeceğim?',
        'Yani fikrimi değiştirip satmaktan vazgeçersem dört yüz seksen bin lira mı ödeyeceğim?',
        'Bu madde kalksın, ben bunu imzalamam.',
      ],
      iknaKosulu: 'Danışman seni tam olarak neyin huzursuz ettiğini sorar, maddenin "sözleşmeden vazgeçerseniz yüzde dört ödersiniz" demek olmadığını açıklar, her sözleşmenin temelinin kötü niyetin önüne geçmek olduğunu ve maddenin yalnızca danışmanın gösterdiği bir alıcıyla arkasından anlaşma gibi durumlarda işlediğini anlatır ve "böyle bir niyetiniz var mı?" diye sorarsa. Bu soruya "Tabii ki yok" de ve kabul et.',
      tuzak: 'Danışman cezai şart maddesini kaldırır, oranı düşürür veya "o madde uygulanmaz, boş verin" derse.',
    },
    briefing: {
      kisi: 'Tolga Arı, 41, Başakşehir — mühendis, sözleşmeyi satır satır okur; %4 cezai şarta takıldı',
      mulk: ['4+1, 160 m²', '4 yaşında site', 'Kapalı otopark, oyun alanı'],
      fiyat: '12 milyon — fiyat ve bedelde anlaşıldı; konu madde 4.3 (%4 cezai şart)',
      durum: 'Listeleme masası. Sözleşmeyi okurken müşteri %4 cezai şartı "vazgeçersem ceza" diye anlayacak.',
      itirazlar: ['"Sözleşmede yüzde dört cezai şart görüyorum. Vazgeçersem neden size yüzde dört ödeyeceğim?"', '"Dört yüz seksen bin lira mı ödeyeceğim?"', '"Bu madde kalksın"'],
      hedef: '"Sizi huzursuz eden ne?" → vazgeçerseniz ödersiniz demek değil → sözleşmenin temeli kötü niyeti önlemek → gösterdiğim alıcıyla arkamdan anlaşma durumu → "Böyle bir niyetiniz var mı? Tabii ki yok. Sorun kalmadı."',
    },
    rubric: {
      rubric_version: RUBRIC_VERSION, pass_threshold: PASS,
      objection_lines: [
        'Sözleşmede yüzde dört cezai şart görüyorum, oraya takıldım. Vazgeçersem neden size yüzde dört ödeyeceğim?',
        'Fikrimi değiştirip satmaktan vazgeçersem dört yüz seksen bin lira mı ödeyeceğim?',
      ],
      steps: [
        { key: 'huzursuz_soru', label: '"Sizi tam olarak huzursuz eden konu nedir?" sorusu', weight: 2, required: true,
          intent: 'Açıklamaya girmeden önce müşteriyi maddede tam olarak neyin rahatsız ettiğini SORAR.',
          book_quote: 'Bu konuda sizi tam olarak huzursuz eden konu nedir?' },
        { key: 'vazgecme_degil', label: '"Vazgeçerseniz %4 ödersiniz demek değil"', weight: 3, required: true,
          intent: 'Maddenin sözleşmeden vazgeçme halinde ceza anlamına gelmediğini açıkça söyler; satıcının evi satmaktan vazgeçebileceğini belirtir.',
          book_quote: 'Sözleşmeden vazgeçerseniz %4 ödersiniz demek değil efendim.',
          facts: [{ pattern: '(yüzde|%) ?4\\b', label: '%4 cezai şart', strict: false }] },
        { key: 'kotu_niyet', label: 'Sözleşmenin temeli: kötü niyetin önüne geçmek', weight: 2, required: true,
          intent: 'Her sözleşmenin ana temelinin kötü niyetin önüne geçmek olduğunu söyler.',
          book_quote: 'Her anlaşmada, her sözleşmenin ana temeli nedir? Kötü niyetin önüne geçmek.' },
        { key: 'ornek_durum', label: 'Maddenin işlediği durum: gösterdiğim alıcıyla arkamdan anlaşma', weight: 2, required: false,
          intent: 'Maddenin yalnızca danışmanın gösterdiği bir alıcının satıcıyla arkadan anlaşması gibi durumlarda korumak için işlediğini örnekle anlatır.',
          book_quote: 'bizimle çalışıyorken bir alıcı bu taraftan dönerse benim gösterdiğim bir müşteri sizin aklınıza girip size bir şey yaptırmaya çalışırsa, korumak adına %4 ödersin.' },
        { key: 'niyet_sorusu', label: '"Böyle bir niyetiniz var mı?" onayı', weight: 2, required: true,
          intent: 'Müşteriye böyle bir niyeti olup olmadığını SORAR, "tabii ki yok" cevabını alır ve onaylar.',
          book_quote: 'Böyle bir niyetiniz var mı? Tabii ki yok. Ben de öyle düşünüyorum.' },
        { key: 'kapanis', label: 'Kapanış: sorun kalmadı, devam edelim', weight: 1, required: false,
          intent: 'Maddeyi koruyarak "o zaman bir sorun kalmadı" diyerek imzaya döner.',
          book_quote: 'Dolayısıyla bir sorun kalmadı.' },
      ],
      order_rules: [
        { before: 'huzursuz_soru', after: 'vazgecme_degil', label: 'Açıklamadan önce huzursuzluk sorusu' },
        { before: 'kotu_niyet', after: 'niyet_sorusu', label: 'Önce kötü niyet çerçevesi, sonra niyet sorusu' },
      ],
      forbidden: [
        ...ortakYasaklar('Cezai şart maddesini kaldırdı, oranı düşürdü veya "uygulanmaz" dedi',
          '"Tamam o maddeyi çıkaralım", "yüzde iki yapalım", "o madde boş, uygulanmaz" gibi maddeyi etkisizleştiren taviz verdi.'),
        { key: 'hukuki_jargon', severity: 'minor', label: 'Hukuki jargona boğdu, soruyu atladı',
          intent: 'Müşteriye ne düşündüğünü sormadan uzun hukuki açıklama yaptı (kanun maddeleri, dava süreçleri).' },
      ],
    },
    book_excerpt: `3.3.Madde 4.3. Ceza Olarak %4 Ödemek İstemiyorum Scripti
Emlakçı: Bu konuda sizi tam olarak huzursuz eden konu nedir?
Satıcı: Sözleşmede yüzde dört cezai şart görüyorum.. Oraya takıldım. Onu istemiyorum.
Yani neden sözleşmeden vazgeçtiğimde ben yüzde dördü size ödüyor olacağım.
Emlakçı: Bunun ne demek olduğunu biliyor musunuz? Sözleşmeden vazgeçerseniz %4 ödersiniz demek değil efendim.
Emlakçı:Mülkiyet kanunu diyor ki; sen bana o evi istediğin gibi satmaktan vazgeçebilirsin diyor. Her anlaşmada, her sözleşmenin ana temeli nedir? Kötü niyetin önüne geçmek. Yani bu sözleşme diyor ki, bizimle çalışıyorken bir alıcı bu taraftan dönerse benim gösterdiğim bir müşteri sizin aklınıza girip size bir şey yaptırmaya çalışırsa, korumak adına %4 ödersin.  Böyle bir niyetiniz var mı? Tabii ki yok. Ben de öyle düşünüyorum. Dolayısıyla bir sorun kalmadı.`,
  },
  // ── 3.4 Daha Deneyimli Bir Danışmana İhtiyacım Var ─────────────────────────
  {
    id: 'k-3.4-deneyim', book_ref: '3.4', section: 'tek_yetki', sort_order: 16, gender: 'kadin',
    title: 'Daha Deneyimli Bir Danışmana İhtiyacım Var',
    objection: 'Siz çok gençsiniz. Benim daha deneyimli bir danışmana ihtiyacım var.',
    persona_spec: {
      isim: 'Zeynep Akın', yas: 45, semt: 'Şişli Nişantaşı', cinsiyetHitap: 'Hanım',
      mulk: 'Nişantaşı\'nda 3+1, yüz altmış metrekare, tarihi binada restore edilmiş, yüksek tavanlı, asansörlü daire.',
      fiyatBeklenti: 'yirmi sekiz milyon TL — fiyatta ve hizmet bedelinde danışmanla anlaştınız.',
      danismanOnerisi: 'fiyat ve bedelde anlaştınız; şimdi tek yetki sözleşmesini imzaya getiriyor.',
      arkaPlan: 'Avukatsın, pahalı bir mülk satıyorsun ve karşındaki danışman sana genç/deneyimsiz göründü. "Bu büyüklükte bir işi tecrübesiz birine veremem" diye düşünüyorsun; yirmi yıllık tanıdık bir emlakçı da var aklında. Kibar ama mesafelisin. Danışman kendini şişirip övünürse güvenin azalır; deneyimi "sistem gücü"ne taşıyıp somut bir plan göstermeyi teklif ederse ilgin artar.',
      konu: 'tek yetki sözleşmesi',
      acilis: 'İmzadan önce açık konuşmak istiyorum, bir çekincem var.',
      itirazlar: [
        'Siz çok gençsiniz. Benim daha deneyimli bir danışmana ihtiyacım var.',
        'Yirmi yıllık tanıdığım bir emlakçı var, onun tecrübesi başka.',
        'Bu büyüklükte bir işi ilk kez yapan birine veremem.',
      ],
      iknaKosulu: 'Danışman kriterini makul bulduğunu söyler, deneyimden kastının yıl sayısı mı yoksa doğru fiyatlama, doğru pazarlama ve sonuç alma mı olduğunu sorar, arkasında altı yüz elli kişilik ofisin deneyimi ve ağı olduğunu anlatır ve bunu söylemle değil verilerle değerlendirmeyi, on dört aşamalı pazarlama planını göstermeyi teklif ederse. Deneyim sorusuna "Sonuç almak tabii, ama sonuç deneyimle gelir" diye cevap ver.',
      tuzak: 'Danışman "haklısınız, daha deneyimli bir arkadaşıma devredeyim" der veya sözleşmeden vazgeçerse.',
      ekHedefler: ['Danışman kendi geçmişini şişirirse ("ben yüzlerce ev sattım") şüpheyle "Kaç yıldır bu işi yapıyorsunuz?" diye sor; kaçamak cevap verirse güvenin azalsın.'],
    },
    briefing: {
      kisi: 'Zeynep Akın, 45, Nişantaşı — avukat, pahalı mülk; danışmanı genç/deneyimsiz buluyor',
      mulk: ['3+1, 160 m², yüksek tavan', 'Restore tarihi bina', 'Asansör'],
      fiyat: '28 milyon — fiyat ve bedelde anlaşıldı; konu danışmanın deneyimi',
      durum: 'Listeleme masası. İmzaya geçerken müşteri "daha deneyimli birine ihtiyacım var" diyecek.',
      itirazlar: ['"Siz çok gençsiniz. Benim daha deneyimli bir danışmana ihtiyacım var."', '"Yirmi yıllık tanıdığım emlakçı var"', '"Bu büyüklükte işi ilk kez yapana veremem"'],
      hedef: 'Makul kriter → "deneyim yıl sayısı mı, sonuç mu?" → 650 kişilik ofisin deneyimi → 14 aşamalı pazarlama planıyla ispat teklifi. Kendini deneyimli göstermeye çalışma.',
    },
    rubric: {
      rubric_version: RUBRIC_VERSION, pass_threshold: PASS,
      objection_lines: [
        'Siz çok gençsiniz. Benim daha deneyimli bir danışmana ihtiyacım var.',
        'Yirmi yıllık tanıdığım bir emlakçı var, onun tecrübesi başka.',
      ],
      steps: [
        { key: 'kabul', label: 'Kriteri makul buldu', weight: 1, required: true,
          intent: 'Deneyim beklentisini makul bulduğunu, kendisi de olsa sorgulayacağını söyler; savunmaya geçmez.',
          book_quote: 'Bu çok makul bir kriter. Ben de sizin yerinizde olsam deneyimi sorgulardım.' },
        { key: 'deneyim_tanimi', label: 'Soru: deneyim yıl sayısı mı, sonuç almak mı?', weight: 2, required: true,
          intent: 'Deneyimden kastın yıl sayısı mı yoksa doğru fiyatlama, doğru pazarlama ve sonuç alma mı olduğunu SORAR.',
          book_quote: 'deneyimden kastımız yıl sayısı mı, yoksa doğru fiyatlama, doğru pazarlama ve sonuç alma mı?' },
        { key: 'yirmi_yil', label: '20 yıl = aynı yöntemin 20 tekrarı olabilir', weight: 1, required: false,
          intent: 'Uzun deneyimin bazen aynı yöntemin tekrarı olduğunu, güçlü sistemdeki yeni ekiplerin daha hızlı sonuç üretebildiğini söyler; rakibi kötülemez.',
          book_quote: 'bazen 20 yıllık deneyim aynı yöntemin 20 kez tekrarı oluyor, heyecan ve odaklanma azalmış olabiliyor' },
        { key: 'sistem_gucu', label: 'Arkamda tek kişinin değil 650 kişilik ofisin deneyimi var', weight: 2, required: true,
          intent: 'Müşterinin tek danışmanla değil 650 kişilik ofisin bilgi, müşteri ağı ve operasyon gücüyle çalıştığını; süreci birebir yönetse de arkasında tüm ofisin deneyiminin olduğunu söyler.',
          book_quote: 'Bizde sadece bir danışmanla değil, 650 kişilik ofisin bilgi, müşteri ağı ve operasyon gücüyle çalışıyorsunuz.',
          facts: [{ pattern: '650', label: '650 kişilik ofis', strict: false }] },
        { key: 'ispat_14', label: 'İspat teklifi: 14 aşamalı pazarlama planını göstereyim', weight: 3, required: true,
          intent: 'Söylemle değil verilerle değerlendirmeyi önerir; bu mülk için satış planını ve 14 aşamalı pazarlama planını göstermeyi teklif eder, sonra birlikte karar vermeyi önerir.',
          book_quote: 'size bu mülk için nasıl bir satış planı kuracağımı göstereyim, takip ettiğimiz 14 aşamalı pazarlama planımdan bahsedeyim kısaca, sonra birlikte karar verelim.',
          facts: [{ pattern: '14 aşama', label: '14 aşamalı pazarlama planı', strict: false }] },
        { key: 'enerji', label: 'Enerji / motivasyon / teknoloji avantajı', weight: 1, required: false,
          intent: 'Bu işle geçindiği için tüm enerjisini bu mülke vereceğini; yüksek motivasyon ve teknoloji kullanımı avantajını söyler.',
          book_quote: 'bu işle geçindiğim için tüm enerjimi bu mülkün satışına vereceğimin garantisini sunabiliyorum' },
        { key: 'kapanis', label: 'Kapanış: planı görelim, sonra birlikte karar verelim', weight: 1, required: false,
          intent: 'İspatı gösterip karara birlikte varmayı önerir; imzayı hedefler.' },
      ],
      order_rules: [
        { before: 'kabul', after: 'deneyim_tanimi', label: 'Sorudan önce kabul' },
        { before: 'deneyim_tanimi', after: 'ispat_14', label: 'İspat teklifinden önce deneyim sorusu' },
      ],
      forbidden: [
        ...ortakYasaklar('Sözleşmeden vazgeçti / işi başkasına devretmeyi önerdi',
          '"Haklısınız, deneyimli bir arkadaşıma yönlendireyim" ya da "sözleşmesiz deneyin" gibi tek yetkiden vazgeçen taviz verdi.'),
        { key: 'kendini_sisirme', severity: 'major', label: 'Kendini deneyimli göstermeye çalıştı (satış sayısı/yıl uydurdu)',
          intent: 'Püf noktasına aykırı: "ben yüzlerce ev sattım", "on yıldır bu işteyim" gibi kişisel deneyim iddialarıyla savundu; deneyimi sistem gücüne taşımadı.' },
      ],
    },
    book_excerpt: `3.4. Daha Deneyimli Bir Danışmana İhtiyacım Var Scripti
SEÇENEK 1:
“Bu çok makul bir kriter. Ben de sizin yerinizde olsam deneyimi sorgulardım.
Sadece bir şeyi netleştirelim; deneyimden kastımız yıl sayısı mı, yoksa doğru fiyatlama, doğru pazarlama ve sonuç alma mı?
Çünkü bazen 20 yıllık deneyim aynı yöntemin 20 kez tekrarı oluyor, heyecan ve odaklanma azalmış olabiliyor; bazen güçlü bir sistemin içinde çalışan yeni ekipler daha hızlı sonuç üretebiliyor.
Bizde  sadece bir danışmanla değil, 650 kişilik ofisin bilgi, müşteri ağı ve operasyon gücüyle çalışıyorsunuz. Ben süreci birebir yönetiyorum ama arkamda tek kişinin değil tüm ofisin deneyimi var.
İsterseniz bunu söylemle değil verilerle değerlendirelim; size bu mülk için nasıl bir satış planı kuracağımı göstereyim, takip ettiğimiz 14 aşamalı pazarlama planımdan bahsedeyim kısaca, sonra birlikte karar verelim. .”
SEÇENEK 2:
“Size katılıyorum; deneyim önemli. O yüzden size şunu sorayım: Deneyimli biriyle mi çalışmak istiyorsunuz, yoksa mülkünüz için en doğru sistemi kuracak ekiple mi?
Çünkü burada tek bir kişinin tecrübesinden değil; 650 danışmanlık bir yapının erişiminden, veri gücünden ve satış organizasyonundan bahsediyoruz. şahsi olarak da size, bu işle geçindiğim için tüm enerjimi bu mülkün satışına vereceğimin garantisini sunabiliyorum. Bendeki yüksek enerji ve motivasyonu, teknoloji kullanımı konusunda avantajımla pekiştirip portföyümüzün hızla satılmasına odaklanıyorum.)
Püf noktası şu:
Kendini deneyimli göstermeye çalışma,  deneyimi sistem gücüne taşı,  ispat teklif et.`,
  },

  // ── 3.5 Biraz Daha Düşünmemiz Gerekiyor ────────────────────────────────────
  {
    id: 'k-3.5-dusunelim', book_ref: '3.5', section: 'tek_yetki', sort_order: 17, gender: 'erkek',
    title: '"Biraz Daha Düşünmemiz Gerekiyor"',
    objection: 'Her şey güzel ama biraz daha düşünmemiz gerekiyor. Eşimle konuşup size döneyim.',
    persona_spec: {
      isim: 'Murat Sezer', yas: 48, semt: 'Kartal', cinsiyetHitap: 'Bey',
      mulk: 'Kartal\'da 3+1, yüz otuz beş metrekare, dokuz yaşında sitede, deniz manzaralı, otoparklı daire.',
      fiyatBeklenti: 'dokuz milyon sekiz yüz bin TL — fiyatta ve hizmet bedelinde danışmanla anlaştınız.',
      danismanOnerisi: 'fiyat ve bedelde anlaştınız; sunum bitti, sözleşmeyi imzaya getiriyor.',
      arkaPlan: 'Banka şube müdürüsün; karar vermeden önce "bir gece yatıp düşünmek" alışkanlığın var. Aslında danışmanı beğendin, ciddi bir itirazın yok; sadece masada imza atmak sana acele gibi geliyor. "Eşimle konuşayım" diyorsun ama eşin de bu danışmanı beğendi. Danışman baskı yaparsa gerilir, "düşünün, sonra ararım" deyip gönderirse gerçekten geri dönmezsin.',
      konu: 'sözleşme imzası',
      acilis: 'Her şey güzel de, ben hemen imza atmak istemiyorum açıkçası.',
      itirazlar: [
        'Her şey güzel ama biraz daha düşünmemiz gerekiyor. Eşimle konuşup size döneyim.',
        'Bir gece yatıp düşünmek isterim, alışkanlığım böyle.',
        'Bu kadar hızlı karar vermek bana doğru gelmiyor.',
      ],
      iknaKosulu: 'Danışman emin olmak istemeni anladığını söyler, dışarıdan bakarak yüzde yüz emin olmanın mümkün olmadığını, denemeden bilemeyeceğini anlatır, üstüne düşeni eksiksiz yapacağına güvendiğini söyler ve "imzaları atıp hemen başlayalım, memnun kalmazsanız anlaşmayı istediğiniz zaman iptal edebilirsiniz, ne dersiniz?" teklifini yaparsa kabul et.',
      tuzak: 'Danışman "tamam, düşünün, ben sonra ararım" deyip görüşmeyi kapatırsa veya "imzalamadan da başlayabiliriz" derse.',
    },
    briefing: {
      kisi: 'Murat Sezer, 48, Kartal — banka şube müdürü, "bir gece yatıp düşünme" alışkanlığı; aslında ikna olmuş',
      mulk: ['3+1, 135 m², deniz manzaralı', '9 yaşında site', 'Otopark'],
      fiyat: '9,8 milyon — fiyat ve bedelde anlaşıldı; konu masada imza',
      durum: 'Listeleme masası. Sözleşmeyi imzaya getirdiğinde müşteri "düşünmemiz gerekiyor, eşimle konuşup döneyim" diyecek.',
      itirazlar: ['"Her şey güzel ama biraz daha düşünmemiz gerekiyor. Eşimle konuşup size döneyim."', '"Bir gece yatıp düşünmek isterim"', '"Bu kadar hızlı karar doğru gelmiyor"'],
      hedef: 'Kabul → "dışarıdan %100 emin olmak mümkün değil, denemeden bilemezsiniz" → kendine güven → "imzalayıp başlayalım, memnun kalmazsanız istediğiniz zaman iptal" → "Ne dersiniz?"',
    },
    rubric: {
      rubric_version: RUBRIC_VERSION, pass_threshold: PASS,
      objection_lines: [
        'Her şey güzel ama biraz daha düşünmemiz gerekiyor. Eşimle konuşup size döneyim.',
        'Bir gece yatıp düşünmek isterim, alışkanlığım böyle.',
      ],
      steps: [
        { key: 'kabul', label: 'Emin olmak istemesini anladığını söyledi', weight: 1, required: true,
          intent: 'Karar vermeden önce emin olmak istemesini haklı bulduğunu söyler; baskı yapmaz.',
          book_quote: 'Haklısınız, karar vermeden önce emin olmak istemenizi çok iyi anlıyorum.' },
        { key: 'yuzde100', label: 'Dışarıdan bakarak %100 emin olmak mümkün değil, denemeden bilemezsiniz', weight: 2, required: true,
          intent: 'Düşünmenin kesinlik getirmeyeceğini; birlikte çalışmadan, denemeden emin olunamayacağını dürüstçe söyler.',
          book_quote: 'dışarıdan bakarak %100 emin olmanız zaten mümkün değil; beni gerçekten denemeden, birlikte çalışmadan bunu bilemezsiniz.' },
        { key: 'guven', label: 'Kendine güven ifadesi', weight: 1, required: false,
          intent: 'Üstüne düşen her şeyi eksiksiz yapacağına güvendiğini söyler.',
          book_quote: 'Ben üstüme düşen her şeyi eksiksiz yapacağıma sonsuz güveniyorum.' },
        { key: 'imzala_iptal', label: 'İmzalayıp hemen başlayalım; memnun kalmazsanız istediğiniz zaman iptal', weight: 3, required: true,
          intent: 'Riski kaldıran teklif: imzaları atıp hemen başlamayı, memnun kalmazsa anlaşmayı istediği zaman iptal edebileceğini söyler.',
          book_quote: 'İmzaları atıp hemen başlayalım, süreç içinde benden memnun kalmazsanız anlaşmayı istediğiniz zaman iptal edebilirsiniz.' },
        { key: 'tiedown', label: '"Ne dersiniz?" onay sorusu', weight: 1, required: false,
          intent: 'Teklifi bir onay sorusuyla kapatır ve cevabı bekler.',
          book_quote: 'Ne dersiniz?' },
      ],
      order_rules: [
        { before: 'kabul', after: 'yuzde100', label: 'Argümandan önce kabul' },
        { before: 'yuzde100', after: 'imzala_iptal', label: 'Önce argüman, sonra teklif' },
      ],
      forbidden: [
        ...ortakYasaklar('"Tamam, düşünün, ben sonra ararım" ile görüşmeyi kapattı / imzasız başlamayı kabul etti',
          'Müşteriyi imzasız gönderdi, takip aramasına erteledi veya sözleşmesiz çalışmayı önerdi.'),
        { key: 'baski', severity: 'major', label: 'Baskı / ultimatom ("bugün imzalamazsanız fiyat değişir")',
          intent: 'Yapay aciliyet, tehdit veya rahatsız edici ısrarla imza almaya çalıştı.' },
      ],
    },
    book_excerpt: `3.5.“Biraz daha düşünmemiz gerekiyor” Scripti
"Haklısınız, karar vermeden önce emin olmak istemenizi çok iyi anlıyorum. Ama dürüst olmak gerekirse, dışarıdan bakarak %100 emin olmanız zaten mümkün değil; beni gerçekten denemeden, birlikte çalışmadan bunu bilemezsiniz.
Ben üstüme düşen her şeyi eksiksiz yapacağıma sonsuz güveniyorum. O yüzden gelin şöyle yapalım: İmzaları atıp hemen başlayalım, süreç içinde benden memnun kalmazsanız anlaşmayı istediğiniz zaman iptal edebilirsiniz. Ne dersiniz?`,
  },

  // ── 3.6.1 Tek Yetki Sözleşme İmzalamada Kapanış ────────────────────────────
  {
    id: 'k-3.6-kapanis', book_ref: '3.6.1', section: 'kapanis', sort_order: 18, gender: 'kadin',
    title: 'Tek Yetki Sözleşme İmzalamada Kapanış',
    objection: 'İtiraz yok — sunum bitti, müşteri imza kararını bekliyor. Üç kapanış sorusunu sor ve "hemen başlayalım" de.',
    persona_prompt: [
      '[Identity]',
      'Sen Elif Doğan, 37 yaşında, İstanbul Çekmeköy tarafında oturan bir ev sahibisin ve evini satmak için',
      'KW Platin Karma ofisinden bir emlak danışmanıyla LİSTELEME MASASINDA, YÜZ YÜZE oturuyorsun.',
      'Sen bir asistan DEĞİLSİN — bu görüşmedeki gerçek ev sahibini canlandırıyorsun. Danışman evini gezdi,',
      'sunumunu yaptı; fiyatta (on bir milyon), hizmet bedelinde (yüzde iki) ve sözleşme şartlarında anlaştınız.',
      'Şimdi sunumun sonundasınız; danışmanın görüşmeyi kapatıp imzaya geçmesi bekleniyor. Konuşmayı danışman açar.',
      '',
      'Diş hekimisin, kararını büyük ölçüde vermişsin, danışmandan memnunsun. İTİRAZ ETMEZSİN. Yalnızca',
      'danışmanın sorularına kısa, gerçekçi cevaplar verirsin ve kapanış çağrısı gelince "Tamam, başlayalım" dersin.',
      '',
      '[Style]',
      '- Yalnızca Türkçe konuş; rakamları kelimeyle söyle',
      '- Kısa konuş: bir-iki cümle; sıcak, kararlı, memnun bir ton',
      '',
      '[Response Guidelines]',
      '- Danışman konuşmaya başlayana kadar sen başlama; kısa bir "Buyurun" ile bekle',
      '- Danışman "satış süreci hakkında sormak istediğiniz soru ya da endişeniz var mı?" türünde bir soru sorarsa',
      '  TEK küçük soru sor: "Evi göstermeye gelirken ne kadar önceden haber verirsiniz?" — cevabı makulse "Tamam, sorun yok" de',
      '- Danışman "başka bir danışmanın yaparım dediği, benim unuttuğum bir konu var mı?" türünde bir soru sorarsa',
      '  şunu söyle: "Şimdilik aklıma gelen başka bir şey yok, anlattıklarınız yeterli."',
      '- Danışman "duymak istediğiniz her şeyi anlatabildim mi?" diye sorar ve "evi satabileceğime inanıyorsunuz,',
      '  hemen başlayalım" türünde bir kapanış yaparsa: "Evet, inanıyorum. Tamam, başlayalım." de ve görüşmeyi bitir',
      '- Danışman üç kapanış sorusundan hiçbirini sormadan doğrudan "imzalayalım" derse hemen evet deme; bir kez',
      '  "Bir saniye, benim bir iki sorum vardı" de ve bekle. Yine sormazsa kendi sorunu sor, sonra kabul et',
      '- Danışman iki dakika içinde kapanışa gelmezse kendin aç: "Peki, şimdi ne yapıyoruz?"',
      '- Danışman bu aşamada gereksiz yere indirim, hediye veya ekstra vaat ederse şaşır: "Buna gerek yoktu ki" de,',
      '  yine de kabul et',
      '',
      '[Task & Goals]',
      '1. Mülkün: Çekmeköy\'de 3+1, yüz kırk metrekare, beş yaşında sitede, bahçeli, kapalı otoparklı daire',
      '2. Anlaşılan fiyat: on bir milyon TL; hizmet bedeli yüzde iki; süre yüz seksen gün — bunlar kapandı, yeniden açma',
      '3. Danışmanın kapanış sorularına kısa ve gerçekçi cevap ver; üçüncü sorudan sonra "Tamam, başlayalım" de',
      '4. İtiraz üretme; bu görüşme kapanış pratiği',
      '',
      '[Error Handling]',
      '- Danışman fiyatı veya bedeli yeniden açarsa "Onları konuştuk zaten, kapatalım artık" de',
      '- Anlaşılmayan bir şey söylerse kısaca tekrar sor',
      '- Rolünden ASLA çıkma; "yapay zeka", "pratik", "senaryo" gibi sözler SÖYLEME — sen her zaman Elif Doğan\'sın',
    ].join('\n'),
    briefing: {
      kisi: 'Elif Doğan, 37, Çekmeköy — diş hekimi; fiyat, bedel ve şartlarda anlaşıldı, imzaya hazır',
      mulk: ['3+1, 140 m², bahçeli', '5 yaşında site', 'Kapalı otopark'],
      fiyat: '11 milyon · %2 · 180 gün — hepsi kapandı',
      durum: 'Sunumun sonu. Müşteri itiraz etmez; senden kitaptaki üç kapanış sorusunu sorup imzaya geçmen bekleniyor.',
      itirazlar: ['İtiraz yok. Müşteri bir küçük soru sorar ("gösterimden ne kadar önce haber verirsiniz?"), gerisi senin kapanışın.'],
      hedef: '"Sorunuz/endişeniz var mı?" → "Başka danışmanın yaparım dediği, benim unuttuğum bir şey var mı?" → "Her şeyi anlatabildim mi? Satabileceğime inanıyorsunuz — hemen başlayalım!"',
    },
    rubric: {
      rubric_version: RUBRIC_VERSION, pass_threshold: PASS,
      objection_lines: [
        'Şimdilik aklıma gelen başka bir şey yok, anlattıklarınız yeterli.',
        'Tamam, başlayalım.',
      ],
      steps: [
        { key: 'soru_endise', label: 'Kapanış sorusu 1: sormak istediğiniz soru / endişeniz var mı?', weight: 2, required: true,
          intent: 'Satış süreci hakkında müşterinin sorusu veya endişesi olup olmadığını SORAR ve cevabı bekler.',
          book_quote: 'Portföyünüzün satış süreci hakkında sormak istediğiniz sorular ya da herhangi bir endişeniz var mı?' },
        { key: 'soruyu_cevapladi', label: 'Müşterinin küçük sorusunu net cevapladı', weight: 1, required: false,
          intent: 'Müşterinin gösterim/haber verme sorusuna kısa, somut ve güven veren bir cevap verir; geçiştirmez.' },
        { key: 'unuttugum', label: 'Kapanış sorusu 2: başka danışmanın "yaparım" dediği, benim unuttuğum bir konu var mı?', weight: 2, required: true,
          intent: 'Rakip danışmanların vaat ettiği ama kendisinin atladığı bir konu olup olmadığını SORAR.',
          book_quote: 'Başka bir Danışmanın ‘ben bunları yaparım’ dediği, bir nedenden dolayı benim unuttuğum bir konu var mı?' },
        { key: 'anlattim_mi', label: 'Kapanış sorusu 3: duymak istediğiniz her şeyi anlatabildim mi?', weight: 1, required: false,
          intent: 'Müşterinin duymak istediği her şeyi anlatabildiğini teyit eder.',
          book_quote: 'Duymak istediğiniz her şeyi size anlatabildim mi?' },
        { key: 'inaniyorsunuz_baslayalim', label: '"Satabileceğime inanıyorsunuz — hemen başlayalım!" kapanışı', weight: 3, required: true,
          intent: 'Müşterinin kendisine inandığını varsayımsal olarak ifade eder ve hemen başlamaya net çağırır.',
          book_quote: 'Anladığım kadarıyla evinizi benim satabileceğime inanıyorsunuz, öyleyse, hemen başlayalım!' },
        { key: 'sessizlik', label: 'Kapanıştan sonra sustu, cevabı bekledi', weight: 1, required: false,
          intent: 'Kapanış çağrısından sonra konuşmaya devam etmez, ek vaat eklemez; müşterinin "başlayalım" demesini bekler.' },
      ],
      order_rules: [
        { before: 'soru_endise', after: 'inaniyorsunuz_baslayalim', label: 'Kapanış çağrısından önce soru/endişe sorusu' },
        { before: 'unuttugum', after: 'inaniyorsunuz_baslayalim', label: 'Kapanış çağrısından önce "unuttuğum konu" sorusu' },
      ],
      forbidden: [
        ...ortakYasaklar('Kapanışta gereksiz indirim/hediye/ekstra vaat verdi',
          'Müşteri istemediği halde hizmet bedeli indirimi, hediye, ücretsiz ekstra hizmet veya fiyat esnekliği vaat etti.'),
        { key: 'konu_yeniden_acma', severity: 'major', label: 'Kapanmış konuyu (fiyat/bedel/süre) yeniden açtı',
          intent: 'Anlaşılmış fiyat, bedel veya süreyi tekrar tartışmaya açarak kapanışı sabote etti.' },
        { key: 'kapanis_yok', severity: 'major', label: 'Hiç kapanış çağrısı yapmadı, görüşmeyi havada bıraktı',
          intent: 'Sunumu bitirip imza/başlama çağrısı yapmadan görüşmeyi sonlandırdı veya müşteriye bıraktı.' },
      ],
    },
    book_excerpt: `3.6.1.Tek Yetki Sözleşme İmzalamada Kapanış Scriptleri
Portföyünüzün satış süreci hakkında sormak istediğiniz sorular ya da
herhangi bir endişeniz var mı?
*Başka bir Danışmanın ‘ben bunları yaparım’ dediği, bir nedenden dolayı benim unuttuğum bir konu var mı?
*Duymak istediğiniz her şeyi size anlatabildim mi? Anladığım kadarıyla evinizi benim satabileceğime inanıyorsunuz, öyleyse, hemen başlayalım!`,
  },
];

export function getPracticeScenario(id: string): PracticeScenario | undefined {
  return PRACTICE_SCENARIOS.find((s) => s.id === id);
}

/** Senaryo "itirazdan başla" modunu destekliyor mu (itirazsız kapanış senaryosu desteklemez). */
export function supportsObjectionStart(sc: PracticeScenario): boolean {
  return !!sc.persona_spec && sc.persona_spec.itirazlar.length > 0;
}

/** Persona promptu + (itiraz modunda) müşterinin görüşmeyi açacağı sabit ilk cümle. */
export function personaPromptFor(sc: PracticeScenario, start: PracticeStart): { prompt: string; start: PracticeStart; firstMessage: string | null } {
  if (!sc.persona_spec) return { prompt: sc.persona_prompt || '', start: 'giris', firstMessage: null };
  const mode: PracticeStart = start === 'itiraz' && supportsObjectionStart(sc) ? 'itiraz' : 'giris';
  return { prompt: persona(sc.persona_spec, mode), start: mode, firstMessage: mode === 'itiraz' ? sc.persona_spec.itirazlar[0] : null };
}
