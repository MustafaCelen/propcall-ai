// Vapi endCallPhrases — asistan bu kalıplardan birini SÖYLEDİĞİ anda Vapi aramayı
// kapatır (konum fark etmez: açılışta da söylese kapatır). Tek kaynak burası;
// src/vapi.ts asistan yapılandırmasında aynı listeyi kullanır.
//
// Neden koruma var (2026-12-30, Kaan Atakol Alsit kampanyası): açılış cümlesine
// "Merhaba {{customerName}}! İyi günler! Ben ..." yazıldı; 253 denemenin 79'unda
// asistan açılışı söyler söylemez aramayı kapattı (8–9 sn). Serbest metin bir
// prompt'ta bunu kuralla anlatmak yetmiyor; kayıt anında engelliyoruz.
export const END_CALL_PHRASES: readonly string[] = [
  'güle güle', 'hoşça kal', 'hoşça kalın', 'hoşçakal', 'iyi günler', 'iyi akşamlar',
  'iyi çalışmalar', 'kapatıyorum', 'görüşmek üzere', 'teşekkürler iyi günler',
  'iyi geceler', 'bay bay', 'kapatın lütfen', 'tamam kapatalım', 'tamam görüşürüz',
];

export interface EndCallPhraseHit {
  phrase: string;
  where: 'açılış' | 'açılış varyantı' | 'ara replik';
  snippet: string;
}

// Türkçe küçük harfe indirme: toLowerCase 'I'→'i' yapar, biz 'I'→'ı', 'İ'→'i' isteriz.
function trLower(s: string): string {
  return s.replace(/İ/g, 'i').replace(/I/g, 'ı').toLowerCase();
}

function phrasesIn(text: string): string[] {
  const t = trLower(text);
  return END_CALL_PHRASES.filter(p => t.includes(p));
}

// Bir satırın asistanın ağzından çıkacak bir replik olup olmadığı: tırnak içinde
// metin taşıyor. Talimat satırları ("... 'İyi günler' gibi ifadeler YASAK") da
// tırnak içerebilir; bunları ayırmak için satırın tırnak DIŞINDA kalan kısmına
// bakıyoruz — "de", "söyle", ":" ile biten yönlendirmeler replik sayılır,
// "yasak", "deme", "kullanma", "asla" geçen satırlar talimat sayılır.
function quotedParts(line: string): string[] {
  const out: string[] = [];
  const re = /"([^"]{6,})"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line))) out.push(m[1]);
  return out;
}
function isNegatedInstruction(line: string): boolean {
  const outside = trLower(line.replace(/"[^"]*"/g, ' '));
  return /\b(yasak|deme|demeyin|söyleme|kullanma|asla|olmasın|yazma)\b/.test(outside);
}

// Kalıptan SONRA replik devam ediyor mu? Kapanış cümlelerinde kalıp sonda olur
// ("... Teşekkürler, iyi günler." / "Görüşmek üzere, iyi günler dilerim."). Kalıbın
// ardından soru ya da uzun metin geliyorsa bu bir ara repliktir: Vapi cümlenin
// ortasında kapatır.
function continuesAfterPhrase(quote: string, phrase: string): boolean {
  const t = trLower(quote);
  const rest = t.slice(t.indexOf(phrase) + phrase.length);
  return rest.includes('?') || rest.replace(/[\s.,!…]/g, '').length >= 30;
}

// Replikten sonraki birkaç satırda "DERHAL kes" / "aramayı bitir" / endCall varsa
// bu bir kapanış cümlesidir — kalıp orada OLMALI, uyarmayız.
function closesRightAfter(lines: string[], i: number): boolean {
  const window = lines.slice(i, i + 3).join(' ');
  return /derhal kes|aramayı bitir|aramayi bitir|endcall|<kes>|kes>|\bkes\b/i.test(window);
}

/**
 * Senaryo kaydedilirken çağrılır. Açılış adımındaki replikler, açılış varyantları ve
 * hemen ardından "kes" gelmeyen ara replikler endCallPhrases içeriyorsa bulguları
 * döndürür. Boş liste = kaydetmek güvenli.
 */
export function findEndCallPhrasesInPrompt(
  systemPrompt: string,
  openingVariants?: { label?: string; text: string }[] | null,
): EndCallPhraseHit[] {
  const hits: EndCallPhraseHit[] = [];
  const lines = (systemPrompt || '').split(/\r?\n/);

  // Açılış bloğu: "AÇILIŞ" başlığından bir sonraki numaralı adıma kadar.
  let inOpening = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*(\d+\.\s*)?AÇILIŞ(\s|:|—|-|$)/i.test(line) || /\[AÇILIŞ/i.test(line)) { inOpening = true; }
    else if (inOpening && /^\s*\d+\.\s+[A-ZÇĞİÖŞÜ]/.test(line) && !/AÇILIŞ/i.test(line)) { inOpening = false; }
    else if (inOpening && /^\s*\[[^\]]+\]\s*$/.test(line)) { inOpening = false; }

    if (isNegatedInstruction(line)) continue;
    for (const q of quotedParts(line)) {
      for (const p of phrasesIn(q)) {
        if (inOpening) {
          hits.push({ phrase: p, where: 'açılış', snippet: q.slice(0, 90) });
        } else if (!closesRightAfter(lines, i) && continuesAfterPhrase(q, p)) {
          hits.push({ phrase: p, where: 'ara replik', snippet: q.slice(0, 90) });
        }
      }
    }
  }

  for (const v of openingVariants || []) {
    for (const p of phrasesIn(v.text || '')) {
      hits.push({ phrase: p, where: 'açılış varyantı', snippet: `${v.label ? v.label + ': ' : ''}${(v.text || '').slice(0, 90)}` });
    }
  }
  return hits;
}

export function describeEndCallPhraseHits(hits: EndCallPhraseHit[]): string {
  const items = hits.slice(0, 4).map(h => `"${h.phrase}" (${h.where}: “${h.snippet}${h.snippet.length >= 90 ? '…' : ''}”)`).join('; ');
  return `Senaryo kaydedilmedi: asistan şu kapanış kalıbını açılışta ya da görüşme ortasında söyleyecek — ${items}. ` +
    `Sistem bu kalıpları duyduğu anda aramayı otomatik kapatır; kalıp yalnızca "DERHAL kes" ile biten kapanış cümlelerinde olabilir. ` +
    `Açılış için "Merhaba {{customerName}}! Ben ..." gibi kapanış kalıbı içermeyen bir cümle kullanın.`;
}
