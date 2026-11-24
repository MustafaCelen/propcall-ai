// KRB — küçük geometri yardımcıları (harita çizimi, mesafe, sınır kutusu). Dış bağımlılık yok.

export interface LatLng { lat: number; lng: number }
export interface Bounds { north: number; south: number; east: number; west: number }
// GeoJSON Polygon: coordinates[0] = dış halka, [lng, lat] çiftleri
export interface GeoPolygon { type: 'Polygon'; coordinates: number[][][] }

export function haversineMeters(a: LatLng, b: LatLng): number {
  const R = 6371000, toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat), dLng = toRad(b.lng - a.lng);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

// Pin etrafında yarıçaplı kare kutu (metre).
export function boundsAround(center: LatLng, radiusM: number): Bounds {
  const dLat = radiusM / 111_320;
  const dLng = radiusM / (111_320 * Math.cos((center.lat * Math.PI) / 180));
  return { north: center.lat + dLat, south: center.lat - dLat, east: center.lng + dLng, west: center.lng - dLng };
}

export function boundsOfPolygon(poly: GeoPolygon): Bounds {
  const ring = poly.coordinates[0];
  let north = -90, south = 90, east = -180, west = 180;
  for (const [lng, lat] of ring) { north = Math.max(north, lat); south = Math.min(south, lat); east = Math.max(east, lng); west = Math.min(west, lng); }
  return { north, south, east, west };
}

// Ray casting — dış halka üzerinde; delikler yok sayılır (danışman çizimi tek halka).
export function pointInPolygon(p: LatLng, poly: GeoPolygon): boolean {
  const ring = poly.coordinates[0];
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    const intersect = (yi > p.lat) !== (yj > p.lat) && p.lng < ((xj - xi) * (p.lat - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function isValidPolygon(v: unknown): v is GeoPolygon {
  const p = v as GeoPolygon;
  return !!p && p.type === 'Polygon' && Array.isArray(p.coordinates) && Array.isArray(p.coordinates[0]) && p.coordinates[0].length >= 4
    && p.coordinates[0].every(c => Array.isArray(c) && c.length >= 2 && Number.isFinite(c[0]) && Number.isFinite(c[1]));
}
