// KRB — konu mülk (değerlenecek daire) kayıtları ve havuzdan emsal listeleme.
import crypto from 'crypto';
import pool from '../db';
import { DEFAULT_OFFICE_ID } from './schema';
import { GeoPolygon, LatLng, boundsAround, boundsOfPolygon, haversineMeters, isValidPolygon, pointInPolygon } from './geo';

export interface SubjectInput {
  title?: string | null; ilce?: string | null; mahalle?: string | null; adres?: string | null;
  lat: number; lng: number; search_area?: GeoPolygon | null;
  net_m2?: number | null; brut_m2?: number | null; oda?: string | null; kat?: string | null; toplam_kat?: number | null;
  bina_yasi?: number | null; cephe?: string | null; asansor?: boolean | null; otopark?: boolean | null; site?: boolean | null;
  manzara?: string | null; durum?: string | null; isitma?: string | null; notlar?: string | null; fizbot_listing_id?: string | null;
}

const num = (v: unknown): number | null => (v == null || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const str = (v: unknown): string | null => (v == null ? null : String(v).trim() || null);
const bool = (v: unknown): boolean | null => (v == null || v === '' ? null : v === true || v === 'true' || v === 1 || v === '1');

export function validateSubject(body: Record<string, unknown>): SubjectInput {
  const lat = num(body.lat), lng = num(body.lng);
  if (lat == null || lng == null || lat < 35 || lat > 43 || lng < 25 || lng > 45) throw new Error('Konum (lat/lng) Türkiye sınırları içinde olmalı');
  const area = body.search_area;
  if (area != null && !isValidPolygon(area)) throw new Error('search_area geçerli bir GeoJSON Polygon olmalı');
  const netM2 = num(body.net_m2);
  if (netM2 != null && (netM2 < 15 || netM2 > 2000)) throw new Error('Net m² 15–2000 arası olmalı');
  return {
    title: str(body.title), ilce: str(body.ilce), mahalle: str(body.mahalle), adres: str(body.adres), lat, lng,
    search_area: (area as GeoPolygon) ?? null, net_m2: netM2, brut_m2: num(body.brut_m2), oda: str(body.oda), kat: str(body.kat),
    toplam_kat: num(body.toplam_kat), bina_yasi: num(body.bina_yasi), cephe: str(body.cephe), asansor: bool(body.asansor),
    otopark: bool(body.otopark), site: bool(body.site), manzara: str(body.manzara), durum: str(body.durum), isitma: str(body.isitma),
    notlar: str(body.notlar), fizbot_listing_id: str(body.fizbot_listing_id),
  };
}

const COLS = ['title', 'ilce', 'mahalle', 'adres', 'lat', 'lng', 'search_area', 'net_m2', 'brut_m2', 'oda', 'kat', 'toplam_kat', 'bina_yasi',
  'cephe', 'asansor', 'otopark', 'site', 'manzara', 'durum', 'isitma', 'notlar', 'fizbot_listing_id'] as const;

export async function createSubject(userId: string, input: SubjectInput, officeId = DEFAULT_OFFICE_ID) {
  const id = 'sub_' + crypto.randomBytes(6).toString('hex');
  const vals = COLS.map(c => (c === 'search_area' ? (input.search_area ? JSON.stringify(input.search_area) : null) : (input as any)[c] ?? null));
  const { rows } = await pool.query(
    `INSERT INTO krb_subjects (id, user_id, office_id, ${COLS.join(', ')}) VALUES ($1,$2,$3,${COLS.map((_, i) => '$' + (i + 4)).join(',')}) RETURNING *`,
    [id, userId, officeId, ...vals]);
  return rows[0];
}

export async function updateSubject(userId: string, id: string, input: SubjectInput) {
  const vals = COLS.map(c => (c === 'search_area' ? (input.search_area ? JSON.stringify(input.search_area) : null) : (input as any)[c] ?? null));
  const { rows } = await pool.query(
    `UPDATE krb_subjects SET ${COLS.map((c, i) => `${c}=$${i + 3}`).join(', ')}, updated_at=NOW() WHERE id=$1 AND user_id=$2 RETURNING *`,
    [id, userId, ...vals]);
  return rows[0] ?? null;
}

export async function getSubject(userId: string, id: string) {
  const { rows } = await pool.query(`SELECT * FROM krb_subjects WHERE id=$1 AND user_id=$2`, [id, userId]);
  return rows[0] ?? null;
}

export async function listSubjects(userId: string) {
  const { rows } = await pool.query(
    `SELECT s.id, s.title, s.ilce, s.mahalle, s.net_m2, s.oda, s.created_at, s.updated_at,
            (SELECT COUNT(*)::int FROM krb_reports r WHERE r.subject_id = s.id) AS report_count
       FROM krb_subjects s WHERE s.user_id=$1 ORDER BY s.updated_at DESC LIMIT 200`, [userId]);
  return rows;
}

// Havuzdan (ofis çapında) konu mülkün alanındaki emsaller — Fizbot'a gitmeden önce bakılan yer.
export async function comparablesForSubject(subject: { lat: number; lng: number; search_area: GeoPolygon | null }, officeId = DEFAULT_OFFICE_ID, radiusM = 600) {
  const poly = subject.search_area && isValidPolygon(subject.search_area) ? subject.search_area : null;
  const b = poly ? boundsOfPolygon(poly) : boundsAround({ lat: subject.lat, lng: subject.lng }, radiusM);
  const { rows } = await pool.query(
    `SELECT id, source, source_ref, kind, portal, portal_id, detail_level, lat, lng, ilce, mahalle, net_m2, brut_m2, oda, kat, toplam_kat, bina_yasi, asansor, otopark, site,
            price, first_price, price_date, published_at, unpublished_at, days_on_market, source_url, fetched_at,
            fz_pricing_ratio, fz_pricing_ratio_pct, fz_similars_position, fz_similars_fresh, fz_similars_tired, fz_price_change_pct
       FROM krb_comparables
      WHERE office_id=$1 AND tenure='sale' AND lat BETWEEN $2 AND $3 AND lng BETWEEN $4 AND $5
      ORDER BY fetched_at DESC LIMIT 400`, [officeId, b.south, b.north, b.west, b.east]);
  const center: LatLng = { lat: subject.lat, lng: subject.lng };
  return rows
    .filter(r => (poly ? pointInPolygon({ lat: r.lat, lng: r.lng }, poly) : haversineMeters({ lat: r.lat, lng: r.lng }, center) <= radiusM))
    .map(r => ({ ...r, distance_m: Math.round(haversineMeters({ lat: r.lat, lng: r.lng }, center)) }));
}
