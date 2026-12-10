import { getDistanceKm, projectPointOnRoute } from '../data/culiacanRoutes';

function roundCoord(pt) {
  return [Number(Number(pt[0]).toFixed(5)), Number(Number(pt[1]).toFixed(5))];
}

/**
 * Computes total polyline length in km (rounded to 1 decimal).
 */
export function computePathKm(coords = []) {
  if (!Array.isArray(coords) || coords.length < 2) return 0;
  let total = 0;
  for (let i = 1; i < coords.length; i++) {
    total += getDistanceKm(coords[i - 1], coords[i]);
  }
  return Number(total.toFixed(1));
}

/**
 * Flattens an array of polyline segments between consecutive anchors into a single clean coordinate list.
 */
export function flattenSegments(segments = []) {
  const out = [];
  for (const seg of segments) {
    if (!Array.isArray(seg)) continue;
    for (const rawPt of seg) {
      if (!Array.isArray(rawPt) || rawPt.length < 2) continue;
      const pt = roundCoord(rawPt);
      const prev = out[out.length - 1];
      if (!prev || Math.abs(prev[0] - pt[0]) > 1e-6 || Math.abs(prev[1] - pt[1]) > 1e-6) {
        out.push(pt);
      }
    }
  }
  return out;
}

/**
 * Samples an existing route polyline into 2..20 evenly spaced draggable anchors
 * and high-resolution segments between them so editing stays smooth and intuitive.
 */
export function buildEditableDraftFromPolyline(rawCoords = []) {
  const coords = Array.isArray(rawCoords) ? rawCoords.map(roundCoord) : [];
  if (coords.length < 2) {
    return { anchors: [], segments: [] };
  }

  const cum = [0];
  let totalKm = 0;
  for (let i = 1; i < coords.length; i++) {
    totalKm += getDistanceKm(coords[i - 1], coords[i]);
    cum.push(totalKm);
  }

  const targetCount = Math.min(20, Math.max(4, Math.round(totalKm / 0.65) + 1));
  const indices = [0];
  if (coords.length > 2 && targetCount > 2) {
    for (let k = 1; k < targetCount - 1; k++) {
      const targetKm = (k / (targetCount - 1)) * totalKm;
      let bestIdx = indices[indices.length - 1] + 1;
      let bestDiff = Infinity;
      for (let i = bestIdx; i < coords.length - 1; i++) {
        const diff = Math.abs(cum[i] - targetKm);
        if (diff < bestDiff) {
          bestDiff = diff;
          bestIdx = i;
        }
      }
      if (bestIdx < coords.length - 1 && bestIdx > indices[indices.length - 1]) {
        indices.push(bestIdx);
      }
    }
  }
  indices.push(coords.length - 1);

  const anchors = indices.map((idx) => coords[idx]);
  const segments = [];
  for (let i = 0; i < indices.length - 1; i++) {
    const slice = coords.slice(indices[i], indices[i + 1] + 1);
    segments.push(slice.length >= 2 ? slice : [anchors[i], anchors[i + 1]]);
  }

  return { anchors, segments };
}

/**
 * Finds the geometric midpoint coordinate along a segment for placing "+" insert handles.
 */
export function getSegmentMidpoint(segment = []) {
  if (!Array.isArray(segment) || segment.length === 0) return null;
  if (segment.length === 1) return segment[0];
  if (segment.length === 2) {
    return roundCoord([
      (segment[0][0] + segment[1][0]) / 2,
      (segment[0][1] + segment[1][1]) / 2,
    ]);
  }
  const cum = [0];
  let total = 0;
  for (let i = 1; i < segment.length; i++) {
    total += getDistanceKm(segment[i - 1], segment[i]);
    cum.push(total);
  }
  const half = total / 2;
  for (let i = 1; i < cum.length; i++) {
    if (cum[i] >= half) {
      const segKm = cum[i] - cum[i - 1] || 1e-6;
      const t = Math.max(0, Math.min(1, (half - cum[i - 1]) / segKm));
      return roundCoord([
        segment[i - 1][0] + t * (segment[i][0] - segment[i - 1][0]),
        segment[i - 1][1] + t * (segment[i][1] - segment[i - 1][1]),
      ]);
    }
  }
  return roundCoord(segment[Math.floor(segment.length / 2)]);
}

/**
 * Finds the best segment index (insertAt: 1..anchors.length) to insert a newly clicked map point.
 */
export function findInsertIndexForPoint(point, anchors = [], segments = []) {
  if (anchors.length < 2 || segments.length === 0) return 1;
  let bestSegIdx = 0;
  let bestDistKm = Infinity;
  for (let i = 0; i < segments.length; i++) {
    const proj = projectPointOnRoute(point, segments[i]);
    if (proj.distToRouteKm < bestDistKm) {
      bestDistKm = proj.distToRouteKm;
      bestSegIdx = i;
    }
  }
  return bestSegIdx + 1;
}
