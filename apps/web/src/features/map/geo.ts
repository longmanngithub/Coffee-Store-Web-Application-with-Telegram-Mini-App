export interface LatLngPoint {
  lat: number;
  lng: number;
  label?: string;
}

export function haversineKm(a: LatLngPoint, b: LatLngPoint): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLng * sinLng;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function formatDistanceLabel(km: number): string {
  return km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(1)} km`;
}

export function findNearestBranch<
  T extends { id: string; latitude: number; longitude: number; isOpen: boolean }
>(locations: T[], point: LatLngPoint): { branch: T; distanceKm: number } | null {
  const candidates = locations.filter((l) => l.isOpen);
  const pool = candidates.length > 0 ? candidates : locations;
  if (pool.length === 0) return null;

  let best = pool[0]!;
  let bestKm = haversineKm(point, { lat: best.latitude, lng: best.longitude });

  for (let i = 1; i < pool.length; i += 1) {
    const loc = pool[i]!;
    const km = haversineKm(point, { lat: loc.latitude, lng: loc.longitude });
    if (km < bestKm) {
      best = loc;
      bestKm = km;
    }
  }

  return { branch: best, distanceKm: bestKm };
}
