/**
 * Settings, App, Google Maps links (the Android app): whether Android opens Google Maps links in
 * JunctionNav, and the way to choose it. Android opens a link in the one app chosen for its
 * address (Settings, Open by default); Google Maps holds those addresses until it lets go of them
 * there, so the user turns off its Open supported links and adds them to JunctionNav's.
 */
import type { MapsLinksState } from '../native/links';
import { h } from './dom';

/** Google Play services, which opens maps.app.goo.gl share links on the way to the long link. */
export const PLAY_SERVICES = 'com.google.android.gms';

/** The link addresses Google Maps links come with: share links, and the long ones. */
export const MAPS_LINK_HOSTS = ['maps.app.goo.gl', 'maps.google.com', 'www.google.com', 'google.com', 'goo.gl'];

/**
 * What Settings says about where Google Maps links open, from Android's answer: the app Android
 * opens each address in now (what counts), and which addresses the user chose for JunctionNav.
 */
export function mapsLinksSummary(st: MapsLinksState): { text: string; done: boolean } {
  if (st.sdk < 31) return { text: 'Tap a Google Maps link anywhere, choose JunctionNav, then Always.', done: false };
  const declared = MAPS_LINK_HOSTS.filter((x) => x in st.hosts);
  const chosen = declared.filter((x) => st.hosts[x] === 'selected' || st.hosts[x] === 'verified');
  if (chosen.length && st.allowed === false) return { text: 'JunctionNav has links chosen but may not open them: turn on Open supported links in its link settings.', done: false };
  const opens = st.opens ?? Object.fromEntries(declared.map((x) => [x, chosen.includes(x) ? 'self' : st.googleMaps ? 'googleMaps' : 'other']));
  // Share links (maps.app.goo.gl) are Google Play services' to open (its link service for every
  // *.app.goo.gl): it looks one up and opens the google.com/maps link it leads to, which comes here
  // once that is JunctionNav's (seen on Android 15).
  const viaPlay = opens['maps.app.goo.gl'] === 'other' && st.apps?.['maps.app.goo.gl']?.package === PLAY_SERVICES && opens['www.google.com'] === 'self' && opens['maps.google.com'] === 'self';
  const here = MAPS_LINK_HOSTS.filter((x) => opens[x] === 'self');
  const gmaps = MAPS_LINK_HOSTS.filter((x) => opens[x] === 'googleMaps');
  const rest = MAPS_LINK_HOSTS.filter((x) => x in opens && opens[x] !== 'self' && !(x === 'maps.app.goo.gl' && viaPlay));
  if (!rest.length && here.length) return { text: `Google Maps links open in JunctionNav${viaPlay ? ' (share links by way of Google Play services)' : ''}.`, done: true };
  // Chosen for JunctionNav, but Google Maps has not let go of them.
  if (gmaps.some((x) => chosen.includes(x))) return { text: 'JunctionNav has the links chosen, but Google Maps still opens them: turn off Open supported links in Google Maps’ link settings.', done: false };
  // Elsewhere, with the app's name where Android said it.
  const where = (x: string) => (st.apps?.[x]?.name ? `${x} (${st.apps[x].name})` : x);
  if (here.length) return { text: `Open in JunctionNav: ${here.join(', ')}. Still elsewhere: ${rest.map(where).join(', ')}.`, done: false };
  return { text: `Google Maps links open in ${gmaps.length ? 'Google Maps' : 'the browser'}.`, done: false };
}

/** Settings, App: whether Google Maps links open in JunctionNav, and the way to choose it. */
export function mapsLinksGroup(o: { state: () => Promise<MapsLinksState>; open: (app: 'self' | 'googleMaps') => void }): HTMLElement {
  const status = h('div', { class: 'app-running', id: 'maps-links-state', role: 'status' }, 'Checking…');
  const gmaps = h('button', { type: 'button', class: 'btn btn-ghost', id: 'maps-links-gmaps' }, "1. Google Maps' link settings") as HTMLButtonElement;
  const self = h('button', { type: 'button', class: 'btn btn-ghost', id: 'maps-links-self' }, "2. JunctionNav's link settings") as HTMLButtonElement;
  gmaps.addEventListener('click', () => o.open('googleMaps'));
  self.addEventListener('click', () => o.open('self'));
  const el = h(
    'div',
    { class: 'grp' },
    h('label', {}, 'Google Maps links'),
    status,
    h('div', { class: 'off-actions' }, gmaps, self),
    h(
      'div',
      { class: 'hint' },
      'Android opens a Google Maps link in one app. To make it JunctionNav: in Google Maps’ link settings, turn off Open supported links; then in JunctionNav’s, turn on Open supported links, tap Add link and tick every address (maps.app.goo.gl, maps.google.com, www.google.com and the rest). A link tapped in WhatsApp, Chrome or anywhere then opens here, the place ready for Directions. A place’s Google Maps button still opens Google Maps.',
    ),
  );
  const refresh = () => {
    // The dialog closed: stop asking.
    if (!el.isConnected && el.dataset.shown) return document.removeEventListener('visibilitychange', onVisible);
    void o
      .state()
      .then((st) => {
        el.dataset.shown = '1';
        const s = mapsLinksSummary(st);
        status.textContent = s.done ? `✓ ${s.text}` : s.text;
        status.classList.toggle('is-done', s.done);
        gmaps.hidden = !st.googleMaps || st.sdk < 31;
        self.hidden = st.sdk < 31;
      })
      .catch(() => (status.textContent = 'Android did not say where Google Maps links open.'));
  };
  // Back from Android's Settings: where they open now.
  const onVisible = () => document.visibilityState === 'visible' && refresh();
  document.addEventListener('visibilitychange', onVisible);
  refresh();
  return el;
}

