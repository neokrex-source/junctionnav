/**
 * The drive camera's recordings: the list (a still from each drive, when, how long, how big;
 * play, save to the phone, delete) and the replay: the video above, the map below with the
 * drive's track and the car where it was at that moment of the video. Drag the time bar, tap a
 * part's still, or tap the track on the map, to go to a moment; the video carries on from one
 * five-minute part to the next by itself. The map zooms, rotates and tilts as the main map does;
 * Follow drives along with the car the way navigation does (src/ui/replayCamera.ts), and off
 * again shows the whole drive.
 *
 * Each part is made ready on the phone just before it plays (its index put first, so the app's
 * player can start from its first bytes; recordings made by this version already are). A part
 * that still will not play is tried once more, then offered to the phone's own video player.
 */
import maplibregl, { type StyleSpecification } from 'maplibre-gl';
import type { LngLat } from '../geo/geo';
import { nearestPoint, parseTrack, sampleAt, Timeline, trackLength, type TrackPoint } from '../drivecam/track';
import { fileOf, formatBytes, formatClock, formatSpan, KEEP_MS, thumbOf, type DriveCamApi, type DriveRecording } from '../drivecam/types';
import { h, toast } from './dom';
import { ReplayCamera } from './replayCamera';

export interface ReplayDeps {
  api: DriveCamApi;
  /** The app map's style, for the replay's own map. */
  style: () => StyleSpecification | string;
  units: () => 'metric' | 'imperial';
}

const dateFmt = (t: number) => new Date(t).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const timeFmt = (t: number) => new Date(t).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const hmFmt = (t: number) => new Date(t).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
const CAMERA_ICON =
  '<svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><path d="M3.5 7.5h11a1.5 1.5 0 0 1 1.5 1.5v6a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 2 15V9a1.5 1.5 0 0 1 1.5-1.5Zm12.5 3.2 5-2.7v8l-5-2.7" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>';

/** A still in a frame: the image, or (none yet, or it cannot be made) a camera on dark. */
function still(src: string | null, cls: string): HTMLElement {
  const box = h('span', { class: `${cls} dc-still`, html: CAMERA_ICON });
  if (src) {
    const img = h('img', { src, alt: '', loading: 'lazy', decoding: 'async', draggable: 'false' }) as HTMLImageElement;
    img.addEventListener('load', () => box.classList.add('has-img'));
    img.addEventListener('error', () => img.remove());
    box.append(img);
  }
  return box;
}

/** The recordings kept, newest first, in a dialog. */
export async function openRecordings(deps: ReplayDeps): Promise<void> {
  const list = h('div', { class: 'dc-list' });
  const head = h('p', { class: 'hint dc-kept' }, 'Loading…');
  const form = h(
    'form',
    { method: 'dialog' },
    h('h2', {}, 'Drive camera recordings'),
    head,
    list,
    h('p', { class: 'hint' }, 'Recordings are kept on this phone, up to 3 hours in all: past that the oldest goes. Save one to the phone\u2019s videos (Movies/JunctionNav) to keep it longer.'),
    h('menu', {}, h('button', { value: 'cancel', class: 'btn btn-ghost' }, 'Close')),
  );
  const dlg = h('dialog', { class: 'settings dc-dlg', 'aria-label': 'Drive camera recordings' }, form) as HTMLDialogElement;
  document.body.append(dlg);
  dlg.addEventListener('close', () => dlg.remove());
  dlg.showModal();

  const fill = async () => {
    const r = await deps.api.list().catch((e: Error) => {
      head.textContent = `Could not read the recordings: ${e.message}`;
      return null;
    });
    if (!r) return;
    head.textContent = `Kept: ${formatSpan(r.storedMs)} of ${formatSpan(KEEP_MS)} \u00b7 ${formatBytes(r.stored)}`;
    list.replaceChildren();
    if (!r.drives.length) list.append(h('p', { class: 'dc-empty' }, 'No recordings yet. Turn the drive camera on in Settings → Camera, or tap the camera button while driving.'));
    for (const d of r.drives) {
      const play = h('button', { type: 'button', class: 'btn', 'data-act': 'play' }, 'Play') as HTMLButtonElement;
      const save = h('button', { type: 'button', class: 'btn btn-ghost', 'data-act': 'save' }, 'Save to phone') as HTMLButtonElement;
      const del = h('button', { type: 'button', class: 'btn btn-ghost dc-del', 'data-act': 'delete' }, 'Delete') as HTMLButtonElement;
      play.disabled = !d.segments.length;
      save.disabled = !d.segments.length || d.recording;
      del.disabled = d.recording;
      // A still from the drive's first part, its length over it; a tap plays it.
      const thumb = h('button', { type: 'button', class: 'dc-thumb', 'data-act': 'thumb', 'aria-label': 'Play this drive' }, still(d.segments[0] ? thumbOf(d.segments[0]) : null, 'dc-thumb-img'), h('span', { class: 'dc-dur' }, formatClock(d.durationMs))) as HTMLButtonElement;
      thumb.disabled = !d.segments.length;
      const row = h(
        'div',
        { class: `dc-row${d.recording ? ' is-recording' : ''}`, 'data-id': d.id },
        thumb,
        h(
          'div',
          { class: 'dc-body' },
          h('strong', {}, dateFmt(d.start || Date.now()), d.recording ? h('span', { class: 'dc-live' }, 'Recording') : null),
          h('span', { class: 'dc-meta' }, `${formatSpan(d.durationMs)} \u00b7 ${formatBytes(d.bytes)} \u00b7 ${d.segments.length} part${d.segments.length === 1 ? '' : 's'}${d.quality ? ` \u00b7 ${d.quality}` : ''}`),
          h('span', { class: 'dc-acts' }, play, save, del),
        ),
      );
      const start = () => {
        dlg.close();
        void openReplay(d, deps);
      };
      play.addEventListener('click', start);
      thumb.addEventListener('click', start);
      save.addEventListener('click', async () => {
        save.disabled = true;
        save.textContent = 'Saving…';
        try {
          const n = await deps.api.saveToPhone({ id: d.id });
          save.textContent = 'Saved';
          toast(`Saved ${n.saved} video${n.saved === 1 ? '' : 's'} to Movies/JunctionNav.`, 4000);
        } catch (e) {
          save.disabled = false;
          save.textContent = 'Save to phone';
          toast((e as Error).message, 5000);
        }
      });
      let armed = 0;
      del.addEventListener('click', async () => {
        // A second tap within 4 seconds deletes: no dialog over a dialog.
        if (!armed) {
          del.textContent = 'Tap again to delete';
          armed = window.setTimeout(() => {
            armed = 0;
            del.textContent = 'Delete';
          }, 4000);
          return;
        }
        window.clearTimeout(armed);
        await deps.api.remove({ id: d.id }).catch((e: Error) => toast(e.message, 4000));
        void fill();
      });
      list.append(row);
    }
  };
  await fill();
}

/** The replay: video, time bar and the map with the car on its track. */
export async function openReplay(d: DriveRecording, deps: ReplayDeps): Promise<{ close: () => void }> {
  const timeline = new Timeline(d.segments);
  let track: TrackPoint[] = [];
  const video = h('video', { class: 'dc-video', playsinline: '', muted: '', preload: 'auto' }) as HTMLVideoElement;
  video.muted = true;
  if (d.segments[0]) video.poster = thumbOf(d.segments[0]);
  // Over the video: "getting it ready", or a part that cannot be played here and what to do.
  const note = h('div', { class: 'dc-note', hidden: true });
  // A still for each part, to see and jump to (with more than one part).
  const parts = h('div', { class: 'dc-parts', role: 'list', 'aria-label': 'Parts of the recording' });
  const partBtns = d.segments.map((sg, i) => {
    const b = h('button', { type: 'button', class: 'dc-part', role: 'listitem', 'aria-label': `Part ${i + 1}, ${hmFmt(sg.start)}` }, still(thumbOf(sg), 'dc-part-img'), h('span', { class: 'dc-part-t' }, hmFmt(sg.start))) as HTMLButtonElement;
    b.addEventListener('click', () => void go(i, 0, true));
    parts.append(b);
    return b;
  });
  parts.hidden = d.segments.length < 2;
  const playBtn = h('button', { type: 'button', class: 'btn dc-play', 'aria-label': 'Play' }, 'Play') as HTMLButtonElement;
  const bar = h('input', { type: 'range', class: 'dc-bar', min: '0', max: String(Math.max(1, Math.round(timeline.total))), step: '100', value: '0', 'aria-label': 'Position in the recording' }) as HTMLInputElement;
  const clock = h('span', { class: 'dc-clock' }, '');
  const speed = h('span', { class: 'dc-speed' }, '');
  const pos = h('span', { class: 'dc-pos' }, `0:00 / ${formatClock(timeline.total)}`);
  // Follow: the map drives along with the car, as in navigation; again (or a drag, twist or tilt of the map) stops it.
  const follow = h(
    'button',
    { type: 'button', class: 'dc-follow', 'aria-pressed': 'false', title: 'Follow the car as in navigation' },
    h('span', { class: 'dc-follow-ico', html: '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="M12 3 19 20 12 16 5 20Z" fill="currentColor"/></svg>' }),
    'Follow',
  ) as HTMLButtonElement;
  const close = h('button', { type: 'button', class: 'mini dc-close', 'aria-label': 'Close the replay' }, '\u2715') as HTMLButtonElement;
  const info = h('div', { class: 'dc-info' }, h('strong', {}, dateFmt(d.start)), h('span', { class: 'dc-dist' }, ''));
  const mapBox = h('div', { class: 'dc-map' });
  // A modal dialog, so it comes over Settings (where the recordings are opened from) and the
  // phone's back button closes it like any other.
  const root = h(
    'dialog',
    { class: 'dc-replay', 'aria-label': 'Drive replay' },
    h('div', { class: 'dc-top' }, info, close),
    h('div', { class: 'dc-stage' }, video, note),
    h('div', { class: 'dc-ctrls' }, playBtn, h('div', { class: 'dc-times' }, clock, speed, pos), follow),
    bar,
    parts,
    mapBox,
  ) as HTMLDialogElement;
  document.body.append(root);
  root.showModal();

  // The map: the drive's track, the car on it.
  // Pinch or the wheel to zoom, twist to rotate, two fingers up or down to tilt, as on the main map; the compass back to north.
  const map = new maplibregl.Map({ container: mapBox, style: deps.style(), attributionControl: { compact: true }, pitch: 0, zoom: 14, center: [101.69, 3.14], maxPitch: 70, fadeDuration: 0 });
  map.addControl(new maplibregl.NavigationControl({ showZoom: false, visualizePitch: true }), 'top-right');
  // For the checks: the map's camera, from the replay element.
  (root as HTMLDialogElement & { map?: maplibregl.Map }).map = map;
  const carEl = h('div', { class: 'dc-car', html: '<svg viewBox="0 0 24 24" width="30" height="30"><path d="M12 2 20 21 12 17 4 21Z" fill="#2563eb" stroke="#fff" stroke-width="2" stroke-linejoin="round"/></svg>' });
  const car = new maplibregl.Marker({ element: carEl, rotationAlignment: 'map', pitchAlignment: 'map' }).setLngLat([101.69, 3.14]);
  const ready = new Promise<void>((res) => map.once('load', () => res()));
  // The whole drive, north up and flat.
  const overview = (duration = 600) => {
    if (!track.length) return;
    map.setPadding({ top: 0, bottom: 0, left: 0, right: 0 });
    if (track.length === 1) return map.easeTo({ center: track[0].lngLat, zoom: 15, bearing: 0, pitch: 0, duration });
    const b = new maplibregl.LngLatBounds(track[0].lngLat, track[0].lngLat);
    for (const p of track) b.extend(p.lngLat);
    map.fitBounds(b, { padding: 40, duration, maxZoom: 16, bearing: 0, pitch: 0 });
  };
  const camera = new ReplayCamera(map, (on, byGesture) => {
    follow.setAttribute('aria-pressed', String(on));
    follow.classList.toggle('is-on', on);
    // Off by the button: back to the whole drive. Off by a gesture: the map stays where it was put.
    if (!on && !byGesture) overview();
  });
  follow.addEventListener('click', () => {
    camera.setFollowing(!camera.following);
    if (camera.following) paint(position());
  });

  let seg = -1;
  let raf = 0;
  let seeking = false;
  let closed = false;

  const kmh = (ms: number | null) => (ms == null ? '' : deps.units() === 'imperial' ? `${Math.round(ms * 2.23694)} mph` : `${Math.round(ms * 3.6)} km/h`);
  const position = () => (seg < 0 ? 0 : timeline.position(seg, video.currentTime || 0));

  const paint = (p: number) => {
    const t = timeline.clockAt(p);
    clock.textContent = timeFmt(t);
    pos.textContent = `${formatClock(p)} / ${formatClock(timeline.total)}`;
    if (!seeking) bar.value = String(Math.round(p));
    const s = sampleAt(track, t);
    if (!s) return;
    speed.textContent = kmh(s.speed);
    car.setLngLat(s.lngLat).setRotation(s.heading);
    carEl.classList.toggle('is-stale', s.stale);
    camera.update(s.lngLat, s.heading);
  };

  const showNote = (...content: (string | Node)[]) => {
    note.replaceChildren(...content);
    note.hidden = !content.length;
  };
  // Each part made ready once (its index first) before it plays; quick for parts already so.
  const prepared = new Set<number>();
  const prepare = async (index: number) => {
    if (prepared.has(index) || !deps.api.prepare) return;
    const slow = window.setTimeout(() => showNote(h('span', { class: 'dc-spin' }), 'Getting the video ready\u2026'), 300);
    await deps.api.prepare({ id: d.id, file: fileOf(d.segments[index]) }).catch(() => null);
    window.clearTimeout(slow);
    if (note.querySelector('.dc-spin')) showNote();
    prepared.add(index);
  };
  const markPart = (index: number) => {
    partBtns.forEach((b, i) => b.classList.toggle('is-on', i === index));
    partBtns[index]?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  };
  let goSeq = 0;
  let retried = -1;

  /** Loads a segment (if another, made ready first) and goes to a time in it. */
  const go = async (index: number, seconds: number, play: boolean) => {
    const s = d.segments[index];
    if (!s) return;
    const my = ++goSeq;
    if (index !== seg) {
      await prepare(index);
      if (my !== goSeq || closed) return;
    }
    showNote();
    return new Promise<void>((res) => {
      const at = () => {
        const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : s.durationMs / 1000;
        const target = Math.min(seconds, Math.max(0, dur - 0.05));
        const seek = () => {
          try {
            video.currentTime = target;
          } catch {
            // Not seekable yet.
          }
        };
        seek();
        // Some files are not seekable at their first frames yet: try again once they can play.
        if (target > 0.5 && Math.abs(video.currentTime - target) > 0.5) video.addEventListener('canplay', seek, { once: true });
        if (play) void video.play().catch(() => null);
        res();
      };
      if (index === seg) return at();
      seg = index;
      markPart(index);
      video.poster = thumbOf(s);
      video.src = s.url;
      video.addEventListener('loadedmetadata', at, { once: true });
      video.load();
    });
  };

  const tick = () => {
    if (closed) return;
    paint(position());
    raf = requestAnimationFrame(tick);
  };

  video.addEventListener('play', () => {
    playBtn.textContent = 'Pause';
    playBtn.setAttribute('aria-label', 'Pause');
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(tick);
  });
  video.addEventListener('pause', () => {
    playBtn.textContent = 'Play';
    playBtn.setAttribute('aria-label', 'Play');
    cancelAnimationFrame(raf);
    paint(position());
  });
  video.addEventListener('seeked', () => paint(position()));
  video.addEventListener('ended', () => {
    // On to the next segment.
    if (seg + 1 < d.segments.length) void go(seg + 1, 0, true);
  });
  video.addEventListener('error', () => {
    if (closed || seg < 0 || !video.getAttribute('src')) return;
    const index = seg;
    const s = d.segments[index];
    const at = video.currentTime || 0;
    if (retried !== index) {
      // Once more, made ready again first (a part just finished may still have been in hand).
      retried = index;
      prepared.delete(index);
      seg = -1;
      void go(index, at, true);
      return;
    }
    const acts: Node[] = [];
    if (deps.api.openVideo) {
      const open = h('button', { type: 'button', class: 'btn' }, 'Open in video player');
      open.addEventListener('click', () => void deps.api.openVideo?.({ id: d.id, file: fileOf(s) }).catch((e: Error) => toast(e.message, 5000)));
      acts.push(open);
    }
    if (index + 1 < d.segments.length) {
      const next = h('button', { type: 'button', class: 'btn btn-ghost' }, 'Next part');
      next.addEventListener('click', () => void go(index + 1, 0, true));
      acts.push(next);
    }
    showNote(h('strong', {}, `Part ${index + 1} could not be played here.`), h('span', {}, deps.api.openVideo ? 'The phone\u2019s own video player can open it.' : 'Save the drive to the phone to watch it there.'), acts.length ? h('span', { class: 'dc-note-acts' }, ...acts) : '');
  });
  playBtn.addEventListener('click', () => {
    if (seg < 0) return void go(0, 0, true);
    if (video.paused) void video.play().catch(() => null);
    else video.pause();
  });
  bar.addEventListener('input', () => {
    seeking = true;
    const p = Number(bar.value);
    paint(p);
  });
  bar.addEventListener('change', () => {
    const { index, seconds } = timeline.locate(Number(bar.value));
    seeking = false;
    void go(index, seconds, !video.paused);
  });

  const finish = () => {
    if (closed) return;
    closed = true;
    cancelAnimationFrame(raf);
    video.pause();
    video.removeAttribute('src');
    video.load();
    camera.destroy();
    map.remove();
    if (root.open) root.close();
    root.remove();
  };
  // Escape, the back button and the close button all end in 'close'.
  root.addEventListener('close', finish);
  close.addEventListener('click', finish);

  // The track: drawn, framed, and tappable to go to that moment.
  const loadTrack = d.track
    ? fetch(d.track, { cache: 'no-store' })
        .then((r) => (r.ok ? r.text() : ''))
        .then(parseTrack)
        .catch(() => [] as TrackPoint[])
    : Promise.resolve([] as TrackPoint[]);
  [track] = await Promise.all([loadTrack, ready]);
  if (closed) return { close: finish };
  const dist = trackLength(track);
  (info.querySelector('.dc-dist') as HTMLElement).textContent = track.length
    ? `${formatSpan(timeline.total)} \u00b7 ${deps.units() === 'imperial' ? `${(dist / 1609.344).toFixed(1)} mi` : `${(dist / 1000).toFixed(1)} km`}`
    : `${formatSpan(timeline.total)} \u00b7 no GPS track`;
  map.addSource('dc-track', { type: 'geojson', data: { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: track.map((p) => p.lngLat) } } });
  map.addLayer({ id: 'dc-track-case', type: 'line', source: 'dc-track', paint: { 'line-color': '#ffffff', 'line-width': 8, 'line-opacity': 0.9 }, layout: { 'line-cap': 'round', 'line-join': 'round' } });
  map.addLayer({ id: 'dc-track', type: 'line', source: 'dc-track', paint: { 'line-color': '#ea580c', 'line-width': 4.5 }, layout: { 'line-cap': 'round', 'line-join': 'round' } });
  car.addTo(map);
  overview(0);
  map.on('click', (e) => {
    const near = nearestPoint(track, [e.lngLat.lng, e.lngLat.lat] as LngLat);
    if (!near) return;
    // Within about 40 px of the track at this zoom.
    const px = map.project(near.point.lngLat);
    if (Math.hypot(px.x - e.point.x, px.y - e.point.y) > 40) return;
    // Following carries on from there.
    const { index, seconds } = timeline.locate(timeline.positionOf(near.point.t));
    void go(index, seconds, !video.paused);
  });
  await go(0, 0, false);
  paint(0);
  return { close: finish };
}

/** The style the replay map draws with: the app map's own. */
export function styleOf(map: maplibregl.Map): StyleSpecification {
  return map.getStyle();
}
