/**
 * Background Offline Map Pre-Downloader for Culiacán (Passenger & Operator ONLY).
 * Triggered automatically at the moment the browser requests location permission,
 * saving Esri World Street Map tiles directly into the shared Service Worker Cache Storage
 * so subsequent pans, zooms, and daily trips use ~0 KB of mobile data.
 */

export const TILE_CACHE_NAME = 'enlace-culiacan-tiles-v3';
const PREFETCH_META_KEY = 'enlace_culiacan_map_prefetch_v2';
const PREFETCH_TTL_MS = 14 * 24 * 60 * 60 * 1000; // 14 days
const ESRI_STREET_URL =
  'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile';

function lngToTileX(lng, zoom) {
  return Math.floor(((lng + 180) / 360) * Math.pow(2, zoom));
}

function latToTileY(lat, zoom) {
  const rad = (lat * Math.PI) / 180;
  return Math.floor(
    ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * Math.pow(2, zoom)
  );
}

function buildBoxTiles(zoom, minLat, maxLat, minLng, maxLng) {
  const xMin = lngToTileX(minLng, zoom);
  const xMax = lngToTileX(maxLng, zoom);
  const yMin = latToTileY(maxLat, zoom);
  const yMax = latToTileY(minLat, zoom);
  const urls = [];
  for (let x = xMin; x <= xMax; x++) {
    for (let y = yMin; y <= yMax; y++) {
      urls.push(`${ESRI_STREET_URL}/${zoom}/${y}/${x}`);
    }
  }
  return urls;
}

function buildCuliacanCoreTileUrls(focusCoords = null) {
  const urls = new Set();

  // Zoom 12: Greater Culiacán overview (~4-6 tiles)
  buildBoxTiles(12, 24.73, 24.87, -107.51, -107.33).forEach((u) => urls.add(u));

  // Zoom 13: Urban Culiacán covering all 47 official bus routes (~16-20 tiles)
  buildBoxTiles(13, 24.745, 24.855, -107.485, -107.345).forEach((u) => urls.add(u));

  // Zoom 14: Street-level detail around user's GPS (or Culiacán center initially, ~12-16 tiles)
  const centerLat = Array.isArray(focusCoords) ? Number(focusCoords[0]) : 24.8068;
  const centerLng = Array.isArray(focusCoords) ? Number(focusCoords[1]) : -107.396;
  if (Number.isFinite(centerLat) && Number.isFinite(centerLng)) {
    buildBoxTiles(
      14,
      centerLat - 0.022,
      centerLat + 0.022,
      centerLng - 0.025,
      centerLng + 0.025
    ).forEach((u) => urls.add(u));
  }

  return Array.from(urls);
}

let activePrefetchPromise = null;
const prefetchedAreas = new Set();
const inflightAreas = new Set();

async function downloadTileList(urls, onProgress) {
  if (typeof window === 'undefined' || !('caches' in window) || urls.length === 0) {
    return { cached: 0, total: 0, status: 'unsupported' };
  }

  let cache;
  try {
    cache = await window.caches.open(TILE_CACHE_NAME);
  } catch {
    return { cached: 0, total: urls.length, status: 'unsupported' };
  }

  const missing = [];
  for (const url of urls) {
    try {
      const hit = await cache.match(url, { ignoreVary: true });
      if (!hit) missing.push(url);
    } catch {
      missing.push(url);
    }
  }

  const total = urls.length;
  let completed = total - missing.length;

  if (missing.length === 0) {
    if (onProgress) {
      onProgress({ cached: total, total, percent: 100, status: 'ready' });
    }
    return { cached: total, total, status: 'ready' };
  }

  if (onProgress) {
    onProgress({
      cached: completed,
      total,
      percent: Math.round((completed / total) * 100),
      status: 'downloading',
    });
  }

  // Low-priority concurrency (3 workers + gentle pause) so UI & live map stay 100% smooth
  // Yield briefly so the visible viewport tiles always finish painting first
  await new Promise((r) => setTimeout(r, 400));

  let cursor = 0;
  const worker = async () => {
    while (cursor < missing.length) {
      const url = missing[cursor++];
      try {
        // Re-check in case Leaflet + Service Worker already cached this tile while yielding
        const alreadyCached = await cache.match(url, { ignoreVary: true });
        if (alreadyCached) {
          completed++;
          if (onProgress) {
            onProgress({
              cached: completed,
              total,
              percent: Math.round((completed / total) * 100),
              status: completed >= total ? 'ready' : 'downloading',
            });
          }
          continue;
        }

        const res = await fetch(url, { mode: 'cors' });
        if (res && res.ok) {
          // Materialize bytes cleanly and only put if SW did not already populate this key
          const blob = await res.blob();
          const swCached = await cache.match(url, { ignoreVary: true });
          if (!swCached && blob.size > 0) {
            const cleanRes = new Response(blob, {
              status: 200,
              headers: {
                'Content-Type': res.headers.get('Content-Type') || 'image/jpeg',
                'Access-Control-Allow-Origin': '*',
              },
            });
            await cache.put(url, cleanRes);
          }
          completed++;
          if (onProgress) {
            onProgress({
              cached: completed,
              total,
              percent: Math.round((completed / total) * 100),
              status: completed >= total ? 'ready' : 'downloading',
            });
          }
        }
      } catch {
        // Ignore transient individual tile failures silently
      }
      await new Promise((r) => setTimeout(r, 40));
    }
  };

  await Promise.all([worker(), worker(), worker()]);

  const finalState = {
    cached: completed,
    total,
    percent: total > 0 ? Math.round((completed / total) * 100) : 100,
    status: completed >= Math.floor(total * 0.7) ? 'ready' : 'partial',
  };
  if (onProgress) onProgress(finalState);
  return finalState;
}

/**
 * Starts silent background download of Culiacán map tiles for Pasajero & Operador.
 * Called immediately when browser location permission is requested.
 */
export function prefetchCuliacanMapInBackground({ focusCoords = null, onProgress = null } = {}) {
  if (typeof window === 'undefined' || !('caches' in window)) return Promise.resolve(null);

  if (activePrefetchPromise) return activePrefetchPromise;

  const urls = buildCuliacanCoreTileUrls(focusCoords);
  // Check local Cache Storage directly (~2 ms, 0 network bytes if already cached)
  // so OS cache evictions recover automatically while cached visits use 0 KB.
  activePrefetchPromise = (async () => {
    try {
      const savedTs = Number(window.localStorage.getItem(PREFETCH_META_KEY) || 0);
      if (savedTs && Date.now() - savedTs < PREFETCH_TTL_MS && !focusCoords) {
        const cache = await window.caches.open(TILE_CACHE_NAME);
        let hits = 0;
        for (const u of urls) {
          if (await cache.match(u, { ignoreVary: true })) hits++;
        }
        if (hits >= Math.floor(urls.length * 0.7)) {
          const readyState = {
            cached: hits,
            total: urls.length,
            percent: 100,
            status: 'ready',
          };
          if (onProgress) onProgress(readyState);
          return readyState;
        }
      }
    } catch {}

    const result = await downloadTileList(urls, onProgress);
    if (result.status === 'ready') {
      try {
        window.localStorage.setItem(PREFETCH_META_KEY, String(Date.now()));
      } catch {}
    }
    return result;
  })()
    .catch(() => ({ cached: 0, total: urls.length, status: 'error' }))
    .finally(() => {
      activePrefetchPromise = null;
    });

  return activePrefetchPromise;
}

/**
 * Once user's real GPS locks in Culiacán, silently caches zoom-14 street tiles around their exact colonia.
 */
export function prefetchUserZoneTiles(coords, onProgress = null) {
  if (
    typeof window === 'undefined' ||
    !('caches' in window) ||
    !Array.isArray(coords) ||
    coords.length !== 2
  ) {
    return Promise.resolve(null);
  }
  const lat = Number(coords[0]);
  const lng = Number(coords[1]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return Promise.resolve(null);

  const areaKey = `${lat.toFixed(2)},${lng.toFixed(2)}`;
  if (prefetchedAreas.has(areaKey) || inflightAreas.has(areaKey)) return Promise.resolve(null);
  inflightAreas.add(areaKey);

  const urls = buildBoxTiles(14, lat - 0.02, lat + 0.02, lng - 0.024, lng + 0.024);
  return downloadTileList(urls, onProgress)
    .then((result) => {
      if (result?.status === 'ready') {
        prefetchedAreas.add(areaKey);
      }
      return result;
    })
    .catch(() => null)
    .finally(() => {
      inflightAreas.delete(areaKey);
    });
}
