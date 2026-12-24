/**
 * The speed while driving, with the speed limit, drawn the way the chosen look draws its
 * instruments:
 *
 *  - JunctionNav: the speed in a round bubble, the limit as a round road sign on its corner;
 *    the bubble's ring turns amber near the limit and the bubble red over it.
 *  - Fuchsia: the same bubble and sign as JunctionNav, in its own colours.
 *  - Casual: a round dial with green, amber and red zones up to and past the limit, the speed in
 *    the middle and the limit as a round sign stuck on its corner.
 */
import type { Units } from '../routing/instructions';
import type { SpeedState } from '../nav/speedWatch';
import type { ThemeId } from '../theme/palette';
import { h } from './dom';

export interface MeterInput {
  /** Speed in km/h. */
  kmh: number;
  units: Units;
  state: SpeedState | null;
  theme: ThemeId;
  /** The warning margin below the limit (km/h). */
  margin: number;
  /** Words for the screen reader. */
  label: { limit: string };
}

const toUnits = (kmh: number, units: Units) => (units === 'imperial' ? kmh / 1.609344 : kmh);

/** The casual dial: a 270 degree arc with the zones, filled up to the speed. */
function dialSvg(v: number, limit: number | null, margin: number, state: string): string {
  const max = Math.max(120, Math.ceil(((limit ?? 90) * 1.3) / 10) * 10);
  const R = 30;
  const c = 36;
  const a0 = 135;
  const sweep = 270;
  const at = (x: number) => a0 + (sweep * Math.max(0, Math.min(max, x))) / max;
  const pt = (deg: number, r = R) => {
    const t = (deg * Math.PI) / 180;
    return `${(c + r * Math.cos(t)).toFixed(2)} ${(c + r * Math.sin(t)).toFixed(2)}`;
  };
  const arc = (x0: number, x1: number, r = R) => {
    const d0 = at(x0);
    const d1 = at(x1);
    if (d1 - d0 < 0.5) return '';
    return `M${pt(d0, r)}A${r} ${r} 0 ${d1 - d0 > 180 ? 1 : 0} 1 ${pt(d1, r)}`;
  };
  let zones = '';
  if (limit != null) {
    zones += `<path class="dl-z-ok" d="${arc(0, limit - margin, R + 4.5)}"/>`;
    zones += `<path class="dl-z-near" d="${arc(limit - margin, limit, R + 4.5)}"/>`;
    zones += `<path class="dl-z-over" d="${arc(limit, max, R + 4.5)}"/>`;
  }
  return `<svg class="spd-dial" data-state="${state}" viewBox="0 0 72 72" aria-hidden="true"><path class="dl-track" d="${arc(0, max)}"/>${zones}<path class="dl-fill" d="${arc(0, v)}"/></svg>`;
}

export class SpeedMeter {
  readonly el = h('div', { class: 'speed card', role: 'img' });
  private sign = h('div', { class: 'spd-sign', hidden: true });
  private gauge = h('div', { class: 'spd-gauge' });
  private num = h('div', { class: 'spd-num' });
  private key = '';

  constructor() {
    this.el.append(this.gauge, this.num, this.sign);
  }

  update(o: MeterInput) {
    const unit = o.units === 'imperial' ? 'mph' : 'km/h';
    const v = Math.max(0, toUnits(o.kmh, o.units));
    const st = o.state;
    const limitKmh = st?.limit?.kmh ?? null;
    const limit = limitKmh != null ? toUnits(limitKmh, o.units) : null;
    const margin = toUnits(o.margin, o.units);
    const state = st?.speeding ?? 'ok';
    const key = `${o.theme}|${Math.round(v)}|${limit != null ? Math.round(limit) : '-'}|${state}|${unit}`;
    if (key === this.key) return;
    this.key = key;
    this.el.dataset.state = state;
    this.el.dataset.skin = o.theme;
    this.num.innerHTML = `<b>${Math.round(v)}</b><small>${unit}</small>`;
    this.gauge.innerHTML = o.theme === 'casual' ? dialSvg(v, limit, margin, state) : '';
    if (limit != null) {
      this.sign.textContent = String(Math.round(limit));
      this.sign.dataset.digits = String(String(Math.round(limit)).length);
      this.sign.hidden = false;
    } else this.sign.hidden = true;
    this.el.setAttribute('aria-label', `${Math.round(v)} ${unit}${limit != null ? `, ${o.label.limit} ${Math.round(limit)}` : ''}`);
  }
}
