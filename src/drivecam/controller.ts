/**
 * When the drive camera records: with "Record every drive automatically", from the start of a
 * drive; with "Ask before each drive", after a yes to the question as the drive starts. A break of
 * two minutes or more (standing at an R&R, a petrol station or a car park) pauses it, and driving
 * on starts it again: at once when recording is automatic, after a yes asked during the break when
 * it asks. Stopping it by hand keeps it off for the rest of that drive; the end of a drive stops it.
 *
 * Before each start the space for three hours is checked and set aside by the phone; when it does
 * not fit, the note says how much is needed and how much is free.
 */
import { camError } from '../native/driveCam';
import { formatBytes, needBytes, QUALITY_LABEL, REST_PAUSE_MS, type DriveCamApi, type DriveCamMode, type DriveCamQuality, type DriveCamState } from './types';

export interface DriveCamHost {
  mode(): DriveCamMode;
  quality(): DriveCamQuality;
  /** A yes/no question while the car stands (the start of a drive, a break); null when unanswered in time. */
  ask(o: { title: string; text: string; yes: string; no: string; timeoutMs: number }): Promise<boolean | null>;
  note(text: string, ms?: number): void;
  /** Recording or not, and since when (for the REC chip and the button). */
  paint(state: DriveCamState): void;
}

export class DriveCamController {
  state: DriveCamState = { recording: false };
  /** A drive is under way (between its start and its end). */
  private driving = false;
  private simulated = false;
  /** Stopped by hand this drive: not started again by itself. */
  private userStopped = false;
  /** Paused for a break, to start again when the car drives on. */
  private resumeWanted = false;
  private pausedForRest = false;
  private restTimer: ReturnType<typeof setTimeout> | undefined;
  private busy = false;
  private asking = false;
  private seq = 0;

  constructor(
    readonly api: DriveCamApi,
    private host: DriveCamHost,
  ) {
    api.onState((s) => this.set(s));
    void api.status().then((s) => this.set(s)).catch(() => null);
  }

  private set(s: DriveCamState) {
    const was = this.state.recording;
    this.state = s;
    if (was && !s.recording && s.error) this.host.note(`Drive camera: ${s.error}`, 7000);
    this.host.paint(s);
  }

  get recording(): boolean {
    return this.state.recording;
  }

  /** Simulated drives record only with the browser checks' stand-in (there is no road to film). */
  private allowed(): boolean {
    return this.host.mode() !== 'off' && (!this.simulated || !!this.api.fake);
  }

  /** A drive starts (Start, or a drive resumed): asked, or started, as Settings say. */
  async driveStarted(simulated: boolean): Promise<void> {
    this.driving = true;
    this.simulated = simulated;
    this.userStopped = false;
    this.resumeWanted = false;
    this.pausedForRest = false;
    const seq = ++this.seq;
    if (!this.allowed() || this.recording) return;
    if (this.host.mode() === 'auto') {
      await this.start('auto');
      return;
    }
    const yes = await this.ask('start');
    if (yes && seq === this.seq && this.driving) await this.start('asked');
  }

  /** The drive ended: recording stops. */
  driveEnded(): void {
    this.driving = false;
    this.seq++;
    this.resumeWanted = false;
    this.pausedForRest = false;
    clearTimeout(this.restTimer);
    if (this.recording) void this.api.stop();
  }

  /** The car stopped for a break: after two minutes of it, recording pauses (and, when it asks, the question for later). */
  restStarted(): void {
    clearTimeout(this.restTimer);
    if (!this.recording) return;
    this.restTimer = setTimeout(() => void this.pauseForRest(), REST_PAUSE_MS);
  }

  private async pauseForRest() {
    if (!this.recording || !this.driving) return;
    this.pausedForRest = true;
    await this.api.stop().catch(() => null);
    if (this.host.mode() === 'auto') {
      this.resumeWanted = true;
      this.host.note('Drive camera paused for the break. It records again when you drive on.', 6000);
      return;
    }
    const yes = await this.ask('resume');
    this.resumeWanted = !!yes;
  }

  /** Driving on after a break: recording starts again if it paused for it and is wanted. */
  restEnded(): void {
    clearTimeout(this.restTimer);
    if (!this.pausedForRest) return;
    this.pausedForRest = false;
    if (this.resumeWanted && this.driving && !this.userStopped && this.allowed()) void this.start('resumed');
    this.resumeWanted = false;
  }

  /** The camera button: stops a recording, or starts one (asking nothing: the tap is the yes). */
  async toggle(): Promise<void> {
    if (this.recording) {
      this.userStopped = true;
      this.resumeWanted = false;
      await this.api.stop().catch(() => null);
      this.host.note('Drive camera stopped. The recording is in Settings → Drive → Drive camera.', 5000);
      return;
    }
    this.userStopped = false;
    await this.start('button');
  }

  private ask(when: 'start' | 'resume'): Promise<boolean | null> {
    if (this.asking) return Promise.resolve(null);
    this.asking = true;
    const q = this.host.quality();
    const space = `${formatBytes(needBytes(q))} is set aside for 3 hours at ${QUALITY_LABEL[q]}; past 3 hours the oldest recording goes.`;
    return this.host
      .ask(
        when === 'start'
          ? { title: 'Record this drive?', text: `The drive camera films the road ahead, with your position on the map. ${space}`, yes: 'Record', no: 'Not now', timeoutMs: 30_000 }
          : { title: 'Record when you drive on?', text: `The drive camera paused for your break. ${space}`, yes: 'Record', no: 'No', timeoutMs: 120_000 },
      )
      .finally(() => (this.asking = false));
  }

  /** Starts recording, with the space for three hours checked and set aside first. */
  async start(why: 'auto' | 'asked' | 'resumed' | 'button'): Promise<boolean> {
    if (this.busy || this.recording) return this.recording;
    this.busy = true;
    const quality = this.host.quality();
    try {
      await this.api.requestNotifications?.();
      const r = await this.api.start({ quality });
      this.set({ ...this.state, recording: true, quality, startedAt: Date.now(), elapsedMs: 0 });
      if (r.reserved === false) this.host.note(`Recording. ${formatBytes(r.need)} for 3 hours was checked free, but this phone could not hold it aside.`, 6000);
      else if (why === 'auto' || why === 'resumed') this.host.note(`Drive camera recording (${QUALITY_LABEL[quality]}).`, 3500);
      return true;
    } catch (e) {
      const err = camError(e);
      if (err.code === 'NO_SPACE') {
        const s = err.space;
        const need = s ? s.reserve + s.slack : needBytes(quality);
        this.host.note(
          `Not enough space to record: 3 hours at ${QUALITY_LABEL[quality]} need ${formatBytes(need)} free${s ? `, and ${formatBytes(s.free)} is` : ''}. Free up space, or choose a lower quality in Settings → Drive → Drive camera.`,
          9000,
        );
      } else if (err.code === 'NO_CAMERA') {
        this.host.note('The drive camera needs the camera permission. Allow it in Android Settings → Apps → JunctionNav → Permissions.', 8000);
      } else {
        this.host.note(`The drive camera could not start: ${err.message}`, 7000);
      }
      return false;
    } finally {
      this.busy = false;
    }
  }
}
