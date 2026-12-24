/**
 * Traffic colours, shared by the map's traffic layer, the lists and the route bar under the
 * guidance banner: slow (yellow), slower (red), standing (dark red), closed (darker red). Kept
 * apart from every theme's route colour and the junction orange.
 */
import type { Incident, Magnitude } from './types';

export const MAGNITUDE_COLOR: Record<Magnitude, string> = {
  unknown: '#a3a3a3',
  minor: '#eab308',
  moderate: '#ef4444',
  major: '#991b1b',
  undefined: '#a3a3a3',
};
export const CLOSED_COLOR = '#7f1d1d';

export function incidentColor(i: Pick<Incident, 'kind' | 'magnitude'>): string {
  if (i.kind === 'closure') return CLOSED_COLOR;
  if (i.magnitude === 'unknown' || i.magnitude === 'undefined') return i.kind === 'accident' ? MAGNITUDE_COLOR.moderate : MAGNITUDE_COLOR.minor;
  return MAGNITUDE_COLOR[i.magnitude];
}

/** How bad a stretch is, for where two overlap: the worse one shows. */
export function incidentRank(i: Pick<Incident, 'kind' | 'magnitude'>): number {
  if (i.kind === 'closure') return 4;
  if (i.magnitude === 'major') return 3;
  if (i.magnitude === 'moderate' || ((i.magnitude === 'unknown' || i.magnitude === 'undefined') && i.kind === 'accident')) return 2;
  return 1;
}
