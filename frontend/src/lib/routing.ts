import type { LatLng } from "../types";

const routeCache = new Map<string, LatLng[]>();

function cacheKey(from: LatLng, to: LatLng): string {
  return `${from.lat.toFixed(4)},${from.lng.toFixed(4)}->${to.lat.toFixed(4)},${to.lng.toFixed(4)}`;
}

/**
 * Fetches real street-level driving route geometry from free keyless OSRM.
 * Gracefully falls back to a straight line segment if offline or rate-limited.
 */
export async function fetchStreetRoute(from: LatLng, to: LatLng): Promise<LatLng[]> {
  const key = cacheKey(from, to);
  const cached = routeCache.get(key);
  if (cached) return cached;

  const fallback: LatLng[] = [from, to];
  if (
    Math.abs(from.lat - to.lat) < 0.0001 &&
    Math.abs(from.lng - to.lng) < 0.0001
  ) {
    return fallback;
  }

  try {
    const url = `https://router.project-osrm.org/route/v1/driving/${from.lng},${from.lat};${to.lng},${to.lat}?overview=full&geometries=geojson`;
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 4500);
    const res = await fetch(url, { signal: controller.signal });
    window.clearTimeout(timer);
    if (!res.ok) return fallback;
    const data = (await res.json()) as {
      routes?: Array<{ geometry?: { coordinates?: Array<[number, number]> } }>;
    };
    const coords = data.routes?.[0]?.geometry?.coordinates;
    if (!coords || coords.length < 2) return fallback;
    const points: LatLng[] = coords.map(([lng, lat]) => ({ lat, lng }));
    routeCache.set(key, points);
    return points;
  } catch {
    return fallback;
  }
}
