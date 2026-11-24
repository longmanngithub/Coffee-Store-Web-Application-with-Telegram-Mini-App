/**
 * Straight-line (Haversine) distance and polygon geometry utilities.
 * Note: Straight-line distance is never represented as a road route.
 */

export interface GeoPoint {
  lat: number;
  lng: number;
}

const EARTH_RADIUS_KM = 6371;

export function haversineDistanceKm(a: GeoPoint, b: GeoPoint): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLng * sinLng;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Ray-casting point-in-polygon test.
 * Polygon coordinates follow GeoJSON [longitude, latitude] order.
 */
export function isPointInPolygon(
  point: GeoPoint,
  polygon: ReadonlyArray<readonly [number, number]>
): boolean {
  if (polygon.length < 3) {
    return false;
  }

  let minLng = Infinity;
  let maxLng = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;
  for (const [lng, lat] of polygon) {
    if (lng < minLng) minLng = lng;
    if (lng > maxLng) maxLng = lng;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
  }

  if (
    point.lng < minLng ||
    point.lng > maxLng ||
    point.lat < minLat ||
    point.lat > maxLat
  ) {
    return false;
  }

  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i]![0];
    const yi = polygon[i]![1];
    const xj = polygon[j]![0];
    const yj = polygon[j]![1];

    const intersect =
      yi > point.lat !== yj > point.lat &&
      point.lng < ((xj - xi) * (point.lat - yi)) / (yj - yi + Number.EPSILON) + xi;
    if (intersect) {
      inside = !inside;
    }
  }
  return inside;
}

export function computeSpeedKmh(
  prev: { lat: number; lng: number; timestampMs: number },
  next: { lat: number; lng: number; timestampMs: number }
): number | null {
  const deltaSeconds = (next.timestampMs - prev.timestampMs) / 1000;
  if (deltaSeconds <= 0) {
    return null;
  }
  const distanceKm = haversineDistanceKm(
    { lat: prev.lat, lng: prev.lng },
    { lat: next.lat, lng: next.lng }
  );
  return (distanceKm / deltaSeconds) * 3600;
}

export function isWithinPhnomPenhHours(
  hours: { open: string; close: string; enabled: boolean },
  now: Date
): boolean {
  if (!hours.enabled) {
    return false;
  }
  const parseHm = (hhmm: string): number | null => {
    const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm.trim());
    if (!m) return null;
    return Number.parseInt(m[1]!, 10) * 60 + Number.parseInt(m[2]!, 10);
  };
  const openMin = parseHm(hours.open);
  const closeMin = parseHm(hours.close);
  if (openMin === null || closeMin === null) {
    return false;
  }
  const ictMin = (now.getUTCHours() * 60 + now.getUTCMinutes() + 420) % 1440;
  if (openMin < closeMin) {
    return ictMin >= openMin && ictMin <= closeMin;
  }
  if (openMin > closeMin) {
    return ictMin >= openMin || ictMin <= closeMin;
  }
  return true;
}
