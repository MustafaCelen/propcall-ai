// KRB "Değerleme kabulleri" motoru — SAF fonksiyonlar (DB/HTTP yok).
// Tek doğruluk kaynağı: docs/DEGERLEME_KABULLERI_V1.md (Andaç Şahinkaya, sürüm 1.0, 23.12.2026).
// Belgedeki kurallar numara sırasıyla uygulanır; belgede olmayan kural eklenmedi.
// Eski motor (engine.ts) başka bir felsefeyle yazılmıştır; bu dosya ondan tamamen bağımsızdır.
// Belgedeki 8. bölümün üç örneği tests/krb/kabuller.test.js ile birebir doğrulanır.
import { haversineMeters } from './geo';

// ─── Tipler ──────────────────────────────────────────────────────────────────
export type Islem = 'satilik' | 'kiralik';
export type MulkTipi = 'konut' | 'ofis_ticari' | 'bina' | 'otel' | 'arsa' | 'tarla';
export type EmsalDurum = 'satilik_ilan' | 'kiralik_ilan' | 'gerceklesen_satis';

// Alan kalemi (kat, balkon, teras…). Katsayı verilmezse addan §2 tablosuyla bulunur.
export interface AlanKalemi { ad: string; m2: number; katsayi?: number }

export interface KonuMulk {
  islem: Islem;
  tip: MulkTipi;
  mahalle?: string | null;
  net_m2?: number | null;                 // arsa ve tarlada parsel alanı
  brut_m2?: number | null;                // danışman elle verdiyse
  alanlar?: AlanKalemi[] | null;
  oda?: string | null;                    // "3+1"
  kat?: string | number | null;
  bina_kat_sayisi?: number | null;        // zemin dahil, bodrum hariç
  bina_yasi?: number | null;
  yapi_durumu?: string | null;
  lat?: number | null; lng?: number | null;
  site?: boolean | null; asansor?: boolean | null; otopark?: boolean | null;
  duzeltme?: number | null;               // oran (ör. -0.05); danışman girer, yoksa 0
  pazarlik?: number | null;               // oran; yoksa §2 varsayılan tablosu
}

export interface Emsal {
  id: string;
  fiyat: number;                          // TL (kiralıkta TL/ay)
  m2: number;                             // brüt m²
  durum: EmsalDurum;
  tip?: string | null;                    // serbest metin ("villa", "dükkan"…); yazmayan kalır
  mahalle?: string | null;
  oda?: string | null;
  kat?: string | number | null;           // serbest metin olabilir ("zemin", "kot 1", "3"…)
  bina_kat_sayisi?: number | null;
  bina_yasi?: number | null;
  kaynak?: string | null;                 // ilan sitesi (kopya/mükerrer önceliği için)
  tarih?: Date | string | null;
  devren?: boolean | null;
  link?: string | null;
  lat?: number | null; lng?: number | null;
  site?: boolean | null; asansor?: boolean | null; otopark?: boolean | null;
  yapi_durumu?: string | null;
}

export interface Secenekler {
  simdi: Date;                            // 365 günden eski ilan kuralı için referans
  secim?: 'kural' | 'benzer12';           // varsayılan: kural seçimi (§3)
  ortalamaYontemi?: 'ortalama' | 'medyan';// varsayılan: düz ortalama (§5.2)
  elleSecilen?: string[];                 // danışmanın elle seçtikleri — hiçbir kural dokunmaz
  elleCikarilan?: string[];               // danışmanın elle çıkardıkları — her zaman dışarıda
}

export interface EmsalSonucu {
  id: string;
  sonuc: 'secili' | 'elendi';
  neden?: string;                         // eleme kuralının kısa adı (belgedeki tablo diliyle)
  uyarilar: string[];                     // "oda", "mahalle", "yaş", "yüksek bina", "uç fiyat"
  bilinmeyen: string[];                   // "kat bilinmiyor", "yaş bilinmiyor"
  m2Fiyati: number;                       // §5.1: fiyat/m²; gerçekleşen satışta /(1 − pazarlık)
  benzerlik?: number;                     // %, yalnız "en benzer 12" adaylarında
}

export interface DegerlemeSonucu {
  emsaller: EmsalSonucu[];
  hesapAlani: number | null;              // §5.4 (alan listesi varken yuvarlanmaz)
  ortalama: number | null;                // seçili m² fiyatlarının ortalaması/medyanı (ham)
  birim: number | null;                   // ortalama × (1 − pazarlık) × (1 + düzeltme) (ham)
  deger: number | null;                   // birim × hesap alanı, TL'ye yuvarlı
  aralik: { alt: number; ust: number } | null;  // §6
  tekRakam: number | null;                // değer en yakın adıma yuvarlı
  uyarilar: string[];                     // "emsal az, elle kontrol" vb
  pazarlik: number;
  duzeltme: number;
}

// ─── Sabitler (§2) ───────────────────────────────────────────────────────────
// Pazarlık payı varsayılanı; danışman konu.pazarlik ile değiştirebilir.
export function varsayilanPazarlik(islem: Islem, tip: MulkTipi): number {
  if (islem === 'kiralik') return 0.10;
  return tip === 'arsa' || tip === 'tarla' ? 0.20 : 0.15;
}

// Alan katsayıları — ad serbest metin; özel adlar genel adlardan ÖNCE denenir
// ("kış bahçesi" bahçeden, "dükkanın bodrum deposu" depodan önce).
const ALAN_KATSAYILARI: Array<[RegExp, number]> = [
  [/kış bahçesi|kis bahcesi/, 0.75],
  [/d[üu]kk[âa]n[ıi]n?\s.*depo/, 0.25],   // yalnız "dükkanın bodrum deposu"; sıradan "bodrum depo" aşağıda depo=0,30
  [/havuz/, 0.25],                        // havuz ve havuz altı
  [/bahçe alt[ıi]|bahce alti/, 0.50],
  [/bodrum d[üu]kk[âa]n/, 0.50],
  [/teras|çardak|cardak|yaz mutfa[ğg][ıi]|otopark/, 0.50],
  [/dek/, 0.40],
  [/asma/, 0.33],
  [/bahçe|bahce|depo/, 0.30],
];
export function alanKatsayisi(ad: string): number {
  const t = ad.toLocaleLowerCase('tr');
  for (const [re, k] of ALAN_KATSAYILARI) if (re.test(t)) return k;
  return 1;                               // normal kat, zemin, bodrum kat, çatı katı, balkon
}
const balkonVeyaTeras = (ad: string) => /balkon|teras/.test(ad.toLocaleLowerCase('tr'));

// Bina yaşı grupları: 0–5 · 6–10 · 11–15 · 16–20 · 21–25 · 26–30 · 30+
export function yasGrubu(yas: number): number {
  return yas <= 5 ? 0 : yas <= 10 ? 1 : yas <= 15 ? 2 : yas <= 20 ? 3 : yas <= 25 ? 4 : yas <= 30 ? 5 : 6;
}

// ─── Kat çözümleme (§1) ──────────────────────────────────────────────────────
// Kat grupları: bodrum (kot dahil) · zemin · bahçe · yüksek giriş · sayı · çatı (dubleks, teras kat dahil).
export type KatGrubu = 'bodrum' | 'zemin' | 'bahce' | 'yuksek_giris' | 'cati' | 'sayi';
export interface KatBilgisi { grup: KatGrubu; sayi?: number }

export function katCozumle(kat: string | number | null | undefined): KatBilgisi | null {
  if (kat == null || kat === '') return null;
  if (typeof kat === 'number') {
    if (!Number.isFinite(kat)) return null;
    return kat < 0 ? { grup: 'bodrum' } : kat === 0 ? { grup: 'zemin' } : { grup: 'sayi', sayi: Math.floor(kat) };
  }
  const k = String(kat).toLocaleLowerCase('tr').trim();
  if (!k) return null;
  if (/bodrum|kot/.test(k)) return { grup: 'bodrum' };                 // "bodrum", "yarı bodrum", "kot 1"
  if (/çatı|cati|dubleks|teras/.test(k)) return { grup: 'cati' };      // "çatı", "dubleks", "teras kat"
  if (/y[üu]ksek\s*giri[şs]/.test(k)) return { grup: 'yuksek_giris' };
  if (/bahçe|bahce/.test(k)) return { grup: 'bahce' };
  if (/zemin|giri[şs]/.test(k)) return { grup: 'zemin' };
  const m = k.match(/-?\d+/);                                          // "3", "3. kat", "kat 3"
  if (!m) return null;
  const n = parseInt(m[0], 10);
  return n < 0 ? { grup: 'bodrum' } : n === 0 ? { grup: 'zemin' } : { grup: 'sayi', sayi: n };
}

// İlk dört grup "zemin seviyesi" sayılır.
export const zeminSeviyesinde = (kb: KatBilgisi): boolean =>
  kb.grup === 'bodrum' || kb.grup === 'zemin' || kb.grup === 'bahce' || kb.grup === 'yuksek_giris';

// Benzerlik tablosundaki kat türü: bodrum · zemin seviyesi · ara · üst (en üst kat ve çatı).
// En üst kat = bina kat sayısı − 1; kat bundan büyük yazılmışsa en üst sayılır.
export type KatTuru = 'bodrum' | 'zemin_seviyesi' | 'ara' | 'ust';
export function katTuru(kb: KatBilgisi | null, binaKatSayisi?: number | null): KatTuru | null {
  if (!kb) return null;
  if (kb.grup === 'bodrum') return 'bodrum';
  if (kb.grup === 'zemin' || kb.grup === 'bahce' || kb.grup === 'yuksek_giris') return 'zemin_seviyesi';
  if (kb.grup === 'cati') return 'ust';
  const enUst = binaKatSayisi != null ? binaKatSayisi - 1 : null;
  return enUst != null && kb.sayi! >= enUst ? 'ust' : 'ara';
}

// ─── Küçük yardımcılar ───────────────────────────────────────────────────────
// Oda toplamı: "3+1" → 4. Karşılaştırmalar (±1 oda, benzerlik) toplam oda sayısıyla yapılır.
export function odaToplami(oda: string | null | undefined): number | null {
  if (oda == null) return null;
  const s = String(oda).trim();
  const m = s.match(/(\d+)\s*\+\s*(\d+)/);
  if (m) return Number(m[1]) + Number(m[2]);
  return /^\d+$/.test(s) ? Number(s) : null;
}

// Mahalle karşılaştırma anahtarı ("Örnek Mah." ≡ "örnek mahallesi").
export function mahalleAnahtari(m: string | null | undefined): string | null {
  if (!m) return null;
  const t = m.toLocaleLowerCase('tr').replace(/\s*mah(allesi|alle|\.)?\s*$/, '').trim();
  return t || null;
}

// Yapı derecesi (§4): yapım aşamasında 0 · yeni 0,5 · mükemmel ya da yeni yenilenmiş 1,5 ·
// iyi 2,5 · yenileme gerekiyor 4. Sıra önemli: "yenilenmiş" "yenileme gerekiyor"dan önce denenir.
export function yapiDerecesi(s: string | null | undefined): number | null {
  if (!s) return null;
  const t = s.toLocaleLowerCase('tr');
  if (/yap[ıi]m|in[şs]aat/.test(t)) return 0;
  if (/m[üu]kemmel|yenilenmi[şs]|yenilendi/.test(t)) return 1.5;
  if (/yenileme|tadilat|gerek/.test(t)) return 4;
  if (/iyi/.test(t)) return 2.5;
  if (/yeni|s[ıi]f[ıi]r/.test(t)) return 0.5;
  return null;
}

export function medyan(xs: number[]): number | null {
  if (!xs.length) return null;
  const a = [...xs].sort((x, y) => x - y), m = a.length >> 1;
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

// Çeyreklik, doğrusal ara değerle: sıra = (n − 1) × q (kural 14'ün kendi tanımı).
export function ceyrek(sirali: number[], q: number): number {
  const r = (sirali.length - 1) * q;
  const alt = Math.floor(r), ust = Math.ceil(r);
  return sirali[alt] + (sirali[ust] - sirali[alt]) * (r - alt);
}

// ─── Hesap alanı (§5.4) ──────────────────────────────────────────────────────
// Alan listesi varsa: (balkon ve teras dışındakilerin m² × katsayı toplamı) × 1,30
//   + balkon ve terasların m² × katsayı toplamı — yuvarlama YOK (Örnek 3: 97,5 m² kalır).
// Alan listesi yoksa ve net ölçüldüyse: net × 1,30, tam sayıya yuvarlanır.
// Alan listesi yokken brüt elle verildiyse o kullanılır; arsa ve tarlada parsel alanı.
// (Örnekler 1–3'te brüt verili OLSA DA alan listesi önceliklidir; 8. bölüm böyle hesaplar.)
export function hesapAlaniHesapla(konu: KonuMulk): number | null {
  if (konu.tip === 'arsa' || konu.tip === 'tarla') return konu.net_m2 ?? null;
  const alanlar = (konu.alanlar ?? []).filter(a => a.m2 > 0);
  if (alanlar.length) {
    let ic = 0, balkonTeras = 0;
    for (const a of alanlar) {
      const t = a.m2 * (a.katsayi ?? alanKatsayisi(a.ad));
      if (balkonVeyaTeras(a.ad)) balkonTeras += t; else ic += t;   // balkon ve teras 1,30 ile çarpılmaz
    }
    return ic * 1.30 + balkonTeras;
  }
  if (konu.brut_m2 != null) return konu.brut_m2;
  if (konu.net_m2 != null) return Math.round(konu.net_m2 * 1.30);
  return null;
}

// Kural 10 ve benzerlik "brüt m²" için konu alanı: brüt; yoksa net × 1,30; arsa/tarlada parsel.
function konuBrutAlan(konu: KonuMulk): number | null {
  if (konu.tip === 'arsa' || konu.tip === 'tarla') return konu.net_m2 ?? null;
  return konu.brut_m2 ?? (konu.net_m2 != null ? konu.net_m2 * 1.30 : null);
}

// ─── Yuvarlama ve aralık (§6) ────────────────────────────────────────────────
export function adimBul(islem: Islem, tutar: number): number {
  if (islem === 'satilik') return tutar >= 5_000_000 ? 500_000 : tutar >= 1_000_000 ? 100_000 : 10_000;
  return tutar >= 50_000 ? 5_000 : 1_000;
}

// Üst = değer kendi adımına göre YUKARI; alt = değer × 0,95 KENDİ adımına göre EN YAKINA;
// alt ≥ üst ise alt = üst − bir adım. Tek rakam = değer en yakın adıma.
export function aralikHesapla(islem: Islem, deger: number): { aralik: { alt: number; ust: number }; tekRakam: number } {
  const adimUst = adimBul(islem, deger);
  const ust = Math.ceil(deger / adimUst - 1e-9) * adimUst;
  const altHam = deger * 0.95;
  const adimAlt = adimBul(islem, altHam);
  let alt = Math.round(altHam / adimAlt) * adimAlt;
  if (alt >= ust) alt = ust - adimUst;
  return { aralik: { alt, ust }, tekRakam: Math.round(deger / adimUst) * adimUst };
}

// ─── Ana fonksiyon ───────────────────────────────────────────────────────────
interface Durum {
  e: Emsal;
  kb: KatBilgisi | null;
  hamF: number;                 // düz fiyat/m² (kural 14 sınırları bununla hesaplanır)
  hesapF: number;               // §5.1 m² fiyatı: gerçekleşen satışta /(1 − pazarlık)
  secili: boolean;
  neden?: string;
  uyarilar: string[];
  bilinmeyen: string[];
  benzerlik?: number;
  ucFiyat?: boolean;
}

export function degerle(konu: KonuMulk, emsalListesi: Emsal[], secenekler: Secenekler): DegerlemeSonucu {
  const secim = secenekler.secim ?? 'kural';
  const yontem = secenekler.ortalamaYontemi ?? 'ortalama';
  const pazarlik = konu.pazarlik ?? varsayilanPazarlik(konu.islem, konu.tip);
  const duzeltme = konu.duzeltme ?? 0;
  const elleSecilen = new Set(secenekler.elleSecilen ?? []);
  const elleCikarilan = new Set(secenekler.elleCikarilan ?? []);

  const konuKat = katCozumle(konu.kat);
  const konuEnUst = konu.bina_kat_sayisi != null ? konu.bina_kat_sayisi - 1 : null;
  const konuAlan = konuBrutAlan(konu);
  const konuOda = odaToplami(konu.oda);
  const konuYas = konu.bina_yasi ?? null;
  const konuMah = mahalleAnahtari(konu.mahalle);
  const konuYapi = yapiDerecesi(konu.yapi_durumu);
  const konuKatTuru = katTuru(konuKat, konu.bina_kat_sayisi);
  const hesapAlani = hesapAlaniHesapla(konu);

  // Fiyatı ya da m²'si olmayan ilan listeye alınmaz (§1) — sonuçta yine de gösterilir.
  const gecersiz: Durum[] = [];
  const ham: Durum[] = [];
  for (const e of emsalListesi) {
    const hamF = e.m2 > 0 ? e.fiyat / e.m2 : 0;
    const d: Durum = {
      e, kb: katCozumle(e.kat), hamF,
      hesapF: e.durum === 'gerceklesen_satis' ? hamF / (1 - pazarlik) : hamF,
      secili: true, uyarilar: [], bilinmeyen: [],
    };
    if (!(e.fiyat > 0) || !(e.m2 > 0)) { d.secili = false; d.neden = 'fiyat/m² yok'; gecersiz.push(d); }
    else ham.push(d);
  }
  // Emsalin katı ya da yaşı eksikse emsal kalır, "bilinmiyor" yazılır (§6 tablosu).
  for (const d of [...ham, ...gecersiz]) {
    if (!d.kb) d.bilinmeyen.push('kat bilinmiyor');
    if (d.e.bina_yasi == null) d.bilinmeyen.push('yaş bilinmiyor');
  }

  // 5'ten az ilan → aykırı ve uç fiyat kuralı çalışmaz; "emsal az, elle kontrol" uyarısı (§6).
  const hamAz = ham.length < 5;

  // Kural 14 sınırları: HAM listenin tamamından (elenenler dahil), DÜZ fiyat/m² ile.
  // (Örnek 1 bunu doğrular: gerçekleşen satış düzeltmesiyle 6 numara yanlışlıkla elenirdi.)
  let aykiriAlt = -Infinity, aykiriUst = Infinity;
  if (!hamAz) {
    const sirali = ham.map(d => d.hamF).sort((a, b) => a - b);
    const c1 = ceyrek(sirali, 0.25), c3 = ceyrek(sirali, 0.75), ca = c3 - c1;
    aykiriAlt = c1 - 1.5 * ca; aykiriUst = c3 + 1.5 * ca;
  }

  // Danışmanın elle seçtiği ya da çıkardığı emsale hiçbir kural dokunmaz (§3).
  // İkisi birden verilirse çıkarma kazanır (çıkarma kararı daha belirleyicidir).
  const ele = (d: Durum, neden: string) => { if (elleSecilen.has(d.e.id)) return; d.secili = false; d.neden = neden; };
  for (const d of ham) if (elleCikarilan.has(d.e.id)) { elleSecilen.delete(d.e.id); d.secili = false; d.neden = 'danışman çıkardı'; }

  // Kopya/mükerrer önceliği: sahibinden, sonra Hepsiemlak, sonra diğerleri; eşitse ilk gelen.
  const kaynakOnceligi = (k?: string | null) => {
    const t = (k ?? '').toLocaleLowerCase('tr');
    return /sahibinden/.test(t) ? 0 : /hepsiemlak/.test(t) ? 1 : 2;
  };
  const grupTeklestir = (grup: Durum[], neden: string) => {
    let kalan = grup[0];
    for (const d of grup) if (kaynakOnceligi(d.e.kaynak) < kaynakOnceligi(kalan.e.kaynak)) kalan = d;
    for (const d of grup) if (d !== kalan) ele(d, neden);
  };

  // 1. Tam kopya: m², fiyat, kat ve oda aynıysa (ya da link aynıysa) biri kalır. Bir kez uygulanır.
  {
    const katMetni = (k: string | number | null | undefined) => (k == null ? null : String(k).toLocaleLowerCase('tr').trim());
    const kopyaMi = (a: Emsal, b: Emsal) =>
      (a.link != null && b.link != null && a.link === b.link) ||
      (a.m2 === b.m2 && a.fiyat === b.fiyat && katMetni(a.kat) === katMetni(b.kat) &&
       (a.oda ?? null) === (b.oda ?? null));
    const canli = ham.filter(d => d.secili);
    const islendi = new Set<Durum>();
    for (let i = 0; i < canli.length; i++) {
      if (islendi.has(canli[i])) continue;
      const grup = [canli[i]];
      for (let j = i + 1; j < canli.length; j++) {
        if (!islendi.has(canli[j]) && kopyaMi(canli[i].e, canli[j].e)) { grup.push(canli[j]); islendi.add(canli[j]); }
      }
      if (grup.length > 1) grupTeklestir(grup, 'kopya');
    }
  }

  // Kat bandı (kural 8 tablosu). Genişlik: normal ±2 · bant ayarında geniş ±3 ya da dar ±1.
  type Genislik = 'normal' | 'genis' | 'dar';
  const zeminGrubunda = (kb: KatBilgisi) => kb.grup === 'zemin' || kb.grup === 'bahce' || kb.grup === 'yuksek_giris';
  const bantIcinde = (kb: KatBilgisi, emsalBina: number | null, genislik: Genislik): boolean => {
    const g = konuKat!;
    const w = genislik === 'genis' ? 3 : genislik === 'dar' ? 1 : 2;
    const emsalEnUst = emsalBina != null ? emsalBina - 1 : null;
    const emsalKendiUstKatinda = kb.grup === 'sayi' && emsalEnUst != null && kb.sayi! >= emsalEnUst;
    if (g.grup === 'bodrum') return kb.grup === 'bodrum' || kb.grup === 'zemin';
    if (zeminGrubunda(g)) return zeminGrubunda(kb) || (kb.grup === 'sayi' && kb.sayi === 1);
    if (g.grup === 'cati') return kb.grup === 'cati' || emsalKendiUstKatinda;          // çatı: çatı + en üst kat
    const k = g.sayi!;
    if (konuEnUst != null && k >= konuEnUst)                                           // en üst kat: 2 (geniş: 3) altına kadar, artı çatı
      // Üst sınır konu binasının en üstü: daha yüksek binaların ara katları bantta sayılmaz (denetim bulgusu);
      // kendi binasının en üst katındaki emsal yine kabul edilir.
      return kb.grup === 'cati' || emsalKendiUstKatinda || (kb.grup === 'sayi' && kb.sayi! >= konuEnUst - w && kb.sayi! <= konuEnUst);
    if (k === 1) {                                                                     // 1. kat: zemin seviyesi + 1, 2 (genişletmede 3 eklenir: bant …2'den 3'e çıkar)
      const ustSinir = genislik === 'genis' ? 3 : 2;
      return zeminGrubunda(kb) || (kb.grup === 'sayi' && kb.sayi! >= 1 && kb.sayi! <= ustSinir);
    }
    // Ara kat: kat ±w; 1'in altına inmez, konu binasının en üst katının üstüne çıkmaz.
    const altSinir = Math.max(1, k - w);
    const ustSinir = konuEnUst != null ? Math.min(konuEnUst, k + w) : k + w;
    return kb.grup === 'sayi' && kb.sayi! >= altSinir && kb.sayi! <= ustSinir;
  };

  // 5, 6, 7, 9 ve 13 uyarıları — seçili kalanlara, kural sırasıyla yazılır.
  const uyarilariYaz = (canli: Durum[]) => {
    const ayniMahalleVar = konuMah != null && canli.some(d => mahalleAnahtari(d.e.mahalle) === konuMah);
    for (const d of canli) {
      const oda = odaToplami(d.e.oda);                                                     // 5. oda ±1 dışında
      if (konuOda != null && oda != null && Math.abs(oda - konuOda) > 1) d.uyarilar.push('oda');
      const mah = mahalleAnahtari(d.e.mahalle);                                            // 6. başka mahalle
      if (ayniMahalleVar && mah != null && mah !== konuMah) d.uyarilar.push('mahalle');
      if (konuYas != null && d.e.bina_yasi != null &&                                      // 7. yaş grubu ±1 dışında
          Math.abs(yasGrubu(d.e.bina_yasi) - yasGrubu(konuYas)) > 1) d.uyarilar.push('yaş');
      if (konu.bina_kat_sayisi != null && d.e.bina_kat_sayisi != null &&                   // 9. ≥3 kat yüksek bina
          d.e.bina_kat_sayisi - konu.bina_kat_sayisi >= 3) d.uyarilar.push('yüksek bina');
      if (d.ucFiyat) d.uyarilar.push('uç fiyat');                                          // 13. uç fiyat
    }
  };

  const tipMetni = (t?: string | null) => (t ? t.toLocaleLowerCase('tr') : null);

  // Kurallar 2–14 — bant ayarı (15) gerektirirse yeni genişlikle bir kez daha koşulur.
  const gecis = (genislik: Genislik) => {
    // Kopya ve danışman kararı dışındaki elemeleri ve uyarıları sıfırla.
    for (const d of ham) {
      if (!d.secili && d.neden !== 'kopya' && d.neden !== 'danışman çıkardı') { d.secili = true; d.neden = undefined; }
      d.uyarilar = []; d.ucFiyat = false;
    }
    const canli = () => ham.filter(d => d.secili);

    // 2. İşlem türü: satılıkta kiralık ilanları; kiralıkta satılık ilanları ve satışları ele.
    for (const d of canli()) {
      if (konu.islem === 'satilik' && d.e.durum === 'kiralik_ilan') ele(d, 'işlem türü');
      else if (konu.islem === 'kiralik' && d.e.durum !== 'kiralik_ilan') ele(d, 'işlem türü');
    }

    // 3. Mülk tipi (tipi yazmayan emsal kalır).
    if (konu.tip === 'konut') {
      const konutDisi = /arsa|tarla|ticari|d[üu]kk[âa]n|ofis|komple\s*bina|depo|otel/;
      const daireDisi = /villa|m[üu]stakil|k[öo][şs]k|konak|yal[ıi]|[çc]iftlik/;
      for (const d of canli()) { const t = tipMetni(d.e.tip); if (t && konutDisi.test(t)) ele(d, 'mülk tipi'); }
      // Daire alt kuralının koşulu: konu katı biliniyor YA DA listede bu tiplerin dışında en az 3 emsal var.
      const disindaOlan = canli().filter(d => { const t = tipMetni(d.e.tip); return !t || !daireDisi.test(t); }).length;
      if (konuKat != null || disindaOlan >= 3)
        for (const d of canli()) { const t = tipMetni(d.e.tip); if (t && daireDisi.test(t)) ele(d, 'mülk tipi'); }
    } else if (konu.tip === 'arsa' || konu.tip === 'tarla') {
      const uygun = /arsa|tarla|imarl[ıi]/;                       // arsa, tarla ya da imarlı olmayanı ele
      for (const d of canli()) { const t = tipMetni(d.e.tip); if (t && !uygun.test(t)) ele(d, 'mülk tipi'); }
    } // ofis/ticari, bina, otel → otomatik tip elemesi yok

    // 4. Zemin seviyesi: konu katı biliniyor ve zemin seviyesinde değilse, zemin seviyesindekileri ele.
    if (konuKat && !zeminSeviyesinde(konuKat))
      for (const d of canli()) if (d.kb && zeminSeviyesinde(d.kb)) ele(d, 'zemin seviyesi');

    // 8. Kat bandı: banttaysa kalır, değilse ele. Katı bilinmeyen emsal kalır;
    //    konu mülkün katı bilinmiyorsa kural uygulanmaz.
    if (konuKat)
      for (const d of canli()) if (d.kb && !bantIcinde(d.kb, d.e.bina_kat_sayisi ?? null, genislik)) ele(d, 'kat bandı');

    // 10. m²: konu alanın %50'sinin altındaysa ele (üst sınır yok).
    if (konuAlan != null)
      for (const d of canli()) if (d.e.m2 < konuAlan * 0.5) ele(d, 'm²');

    // 11. Devren işaretli emsali ele.
    for (const d of canli()) if (d.e.devren) ele(d, 'devren');

    // 12. Mükerrer: kalanlarda m² ve fiyat aynıysa biri kalır (öncelik 1. kuraldaki gibi).
    {
      const a = canli();
      const islendi = new Set<Durum>();
      for (const d of a) {
        if (islendi.has(d)) continue;
        const grup = a.filter(x => !islendi.has(x) && x.e.m2 === d.e.m2 && x.e.fiyat === d.e.fiyat);
        grup.forEach(x => islendi.add(x));
        if (grup.length > 1) grupTeklestir(grup, 'mükerrer');
      }
    }

    // 13. Uç fiyat (uyarı): en az 5 emsal kaldıysa, m² fiyatı medyanın %60–140'ı dışındaysa.
    if (!hamAz) {
      const a = canli();
      if (a.length >= 5) {
        const med = medyan(a.map(d => d.hesapF))!;
        for (const d of a) if (d.hesapF < med * 0.6 || d.hesapF > med * 1.4) d.ucFiyat = true;
      }
    }

    // 14. Aykırı fiyat: ham listeden hesaplanan sınırların dışındakini ele.
    if (!hamAz)
      for (const d of canli()) if (d.hamF < aykiriAlt || d.hamF > aykiriUst) ele(d, 'aykırı fiyat');

    uyarilariYaz(canli());
  };

  gecis('normal');

  // 15. Bant ayarı: konu mülkün katı biliniyorsa sonuca bak; ayar bir kez uygulanır.
  if (konuKat) {
    const kalan = ham.filter(d => d.secili).length;
    const konuAraKatta = konuKat.grup === 'sayi' && konuKat.sayi! >= 2 && (konuEnUst == null || konuKat.sayi! < konuEnUst);
    if (kalan < 8) gecis('genis');                        // 8'den az → bandı genişlet, 2–14'ü yeniden uygula
    else if (kalan > 20 && konuAraKatta) gecis('dar');    // 20'den fazla ve konu ara katta → ±1'e daralt
  }

  // ── "En benzer 12" (§4, isteğe bağlı ikinci seçim) ─────────────────────────
  // Benzerlik: iki tarafta da bilgisi olan kalemler; puan 0–1'e sınırlanır, tam sayıya yuvarlanır.
  const benzerlikHesapla = (d: Durum): { puan: number | null; kalemSayisi: number } => {
    const kalemler: Array<{ w: number; p: number }> = [];
    if (konuAlan != null)                                                                   // brüt m² (20)
      kalemler.push({ w: 20, p: 1 - (Math.abs(d.e.m2 - konuAlan) / konuAlan) / 0.30 });
    if (konuYas != null && d.e.bina_yasi != null)                                           // bina yaşı (25)
      kalemler.push({ w: 25, p: 1 - Math.abs(d.e.bina_yasi - konuYas) / 20 });
    const oda = odaToplami(d.e.oda);                                                        // oda (15)
    if (konuOda != null && oda != null) {
      const fark = Math.abs(oda - konuOda);
      kalemler.push({ w: 15, p: fark === 0 ? 1 : fark === 1 ? 0.4 : 0 });
    }
    if (konu.lat != null && konu.lng != null && d.e.lat != null && d.e.lng != null)         // uzaklık (15)
      kalemler.push({ w: 15, p: 1 - haversineMeters({ lat: konu.lat, lng: konu.lng }, { lat: d.e.lat, lng: d.e.lng }) / 2000 });
    const yapi = yapiDerecesi(d.e.yapi_durumu);                                             // yapı durumu (10)
    if (konuYapi != null && yapi != null) kalemler.push({ w: 10, p: 1 - Math.abs(konuYapi - yapi) / 3 });
    const tur = katTuru(d.kb, d.e.bina_kat_sayisi);                                         // kat türü (10)
    if (konuKatTuru != null && tur != null) kalemler.push({ w: 10, p: konuKatTuru === tur ? 1 : 0.3 });
    let karsilastirilan = 0, tutan = 0;                                                     // site, asansör, otopark (5)
    for (const alan of ['site', 'asansor', 'otopark'] as const) {
      if (konu[alan] != null && d.e[alan] != null) { karsilastirilan++; if (konu[alan] === d.e[alan]) tutan++; }
    }
    if (karsilastirilan > 0) kalemler.push({ w: 5, p: tutan / karsilastirilan });
    if (kalemler.length < 2) return { puan: null, kalemSayisi: kalemler.length };
    const kirp = (p: number) => Math.min(1, Math.max(0, p));
    const toplamW = kalemler.reduce((s, x) => s + x.w, 0);
    const puan = Math.round(100 * kalemler.reduce((s, x) => s + x.w * kirp(x.p), 0) / toplamW);
    return { puan, kalemSayisi: kalemler.length };
  };

  if (secim === 'benzer12') {
    const ESKI_MS = 365 * 24 * 3600 * 1000;
    // 4.1 Adaylar: kural seçimi + YALNIZ kat bandı ya da m² yüzünden elenenler.
    const adaylar = ham.filter(d => d.secili || d.neden === 'kat bandı' || d.neden === 'm²');
    const zorunlu: Durum[] = [];      // danışmanın elle seçtikleri — kurallar dokunmaz
    const puanlilar: Durum[] = [];
    for (const d of adaylar) {
      if (elleSecilen.has(d.e.id)) { d.benzerlik = benzerlikHesapla(d).puan ?? undefined; zorunlu.push(d); continue; }
      // 4.2 Çıkar: aykırı fiyat, 365 günden eski, başka mahalle (mahallesi boş olan kalır), devren.
      let neden: string | undefined;
      if (!hamAz && (d.hamF < aykiriAlt || d.hamF > aykiriUst)) neden = 'aykırı fiyat';
      else if (d.e.tarih != null &&
               secenekler.simdi.getTime() - (d.e.tarih instanceof Date ? d.e.tarih : new Date(d.e.tarih)).getTime() > ESKI_MS) neden = 'eski ilan';
      else {
        const mah = mahalleAnahtari(d.e.mahalle);
        if (konuMah != null && mah != null && mah !== konuMah) neden = 'mahalle';
        else if (d.e.devren) neden = 'devren';
      }
      if (neden) { d.secili = false; d.neden = neden; continue; }
      // 4.3–4.4 Benzerlik: ikiden az kalem ya da %40'ın altı → çıkar.
      const b = benzerlikHesapla(d);
      d.benzerlik = b.puan ?? undefined;
      if (b.kalemSayisi < 2 || b.puan! < 40) { d.secili = false; d.neden = 'benzerlik'; continue; }
      puanlilar.push(d);
    }
    // 4.5 Benzerliğe göre sırala (eşitlikte liste sırası), m² ve fiyatı aynı olanı bir kez al, ilk 12'yi seç.
    puanlilar.sort((a, b) => b.benzerlik! - a.benzerlik!);
    const alinanlar: Durum[] = [...zorunlu];
    for (const d of puanlilar) {
      if (alinanlar.some(x => x.e.m2 === d.e.m2 && x.e.fiyat === d.e.fiyat)) { d.secili = false; d.neden = 'mükerrer'; continue; }
      if (alinanlar.length >= 12) { d.secili = false; d.neden = 'ilk 12 dışında'; continue; }
      alinanlar.push(d);
    }
    const alinanSeti = new Set(alinanlar);
    for (const d of ham) { d.secili = alinanSeti.has(d); if (d.secili) d.neden = undefined; }
    // Uyarıları yeni seçime göre yeniden yaz (uç fiyat işareti kural seçimine aittir).
    for (const d of ham) { d.uyarilar = []; d.ucFiyat = false; }
    uyarilariYaz(ham.filter(d => d.secili));
  }

  // ── Hesap (§5) ve yuvarlama (§6) ───────────────────────────────────────────
  const secililer = ham.filter(d => d.secili);
  const uyarilar: string[] = [];
  if (hamAz) uyarilar.push('emsal az, elle kontrol');

  let ortalama: number | null = null, birim: number | null = null, deger: number | null = null,
      aralik: { alt: number; ust: number } | null = null, tekRakam: number | null = null;
  if (!secililer.length) {
    uyarilar.push('hiç emsal kalmadı, değer yazılmadı');          // §6: hiç emsal kalmadıysa değer yazılmaz
  } else {
    const fiyatlar = secililer.map(d => d.hesapF);
    ortalama = yontem === 'medyan' ? medyan(fiyatlar)! : fiyatlar.reduce((s, v) => s + v, 0) / fiyatlar.length;
    birim = ortalama * (1 - pazarlik) * (1 + duzeltme);
    if (hesapAlani == null) {
      uyarilar.push('konu alanı eksik, değer hesaplanamadı; alan istenir');   // §6: konu alan yoksa değer yok
    } else {
      const degerHam = birim * hesapAlani;
      deger = Math.round(degerHam);
      const a = aralikHesapla(konu.islem, degerHam);
      aralik = a.aralik; tekRakam = a.tekRakam;
    }
  }

  // Sonuçlar giriş sırasıyla döner.
  const durumlar = new Map<Emsal, Durum>();
  for (const d of [...ham, ...gecersiz]) durumlar.set(d.e, d);
  const emsaller: EmsalSonucu[] = emsalListesi.map(e => {
    const d = durumlar.get(e)!;
    return {
      id: e.id,
      sonuc: d.secili ? 'secili' : 'elendi',
      ...(d.neden != null ? { neden: d.neden } : {}),
      uyarilar: d.uyarilar,
      bilinmeyen: d.bilinmeyen,
      m2Fiyati: d.hesapF,
      ...(d.benzerlik != null ? { benzerlik: d.benzerlik } : {}),
    };
  });

  return { emsaller, hesapAlani, ortalama, birim, deger, aralik, tekRakam, uyarilar, pazarlik, duzeltme };
}
