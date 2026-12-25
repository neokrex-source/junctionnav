/**
 * The drive camera's plugin in the Android app (DriveCamPlugin.java), as the page uses it; null
 * on the web, which has no drive camera. The browser checks put a stand-in on window.__driveCamFake.
 */
import { NATIVE } from '../platform';
import type { DriveCamApi, DriveCamError, DriveCamSpace, DriveCamState, DriveRecording } from '../drivecam/types';

interface NativePlugin {
  space(o: object): Promise<DriveCamSpace>;
  start(o: object): Promise<DriveCamSpace>;
  stop(): Promise<void>;
  status(): Promise<DriveCamState>;
  list(): Promise<{ drives: DriveRecording[]; storedMs: number; stored: number }>;
  remove(o: object): Promise<void>;
  saveToPhone(o: object): Promise<{ saved: number }>;
  prepare(o: object): Promise<{ converted: number; failed: number }>;
  openVideo(o: object): Promise<void>;
  addListener(ev: 'state', cb: (s: DriveCamState) => void): Promise<unknown>;
  requestPermissions(o: { permissions: string[] }): Promise<unknown>;
}

let api: DriveCamApi | null | undefined;

export async function driveCam(): Promise<DriveCamApi | null> {
  const fake = (globalThis as { __driveCamFake?: DriveCamApi }).__driveCamFake;
  if (fake) return fake;
  if (api !== undefined) return api;
  if (!NATIVE) return (api = null);
  const { registerPlugin } = await import('@capacitor/core');
  const p = registerPlugin<NativePlugin>('DriveCam');
  api = {
    space: (o) => p.space(o),
    start: (o) => p.start(o),
    stop: () => p.stop(),
    status: () => p.status(),
    list: () => p.list(),
    remove: (o) => p.remove(o),
    saveToPhone: (o) => p.saveToPhone(o),
    prepare: (o) => p.prepare(o),
    openVideo: (o) => p.openVideo(o),
    onState: (cb) => void p.addListener('state', cb),
    requestNotifications: async () => {
      await p.requestPermissions({ permissions: ['notifications'] }).catch(() => null);
    },
  };
  return api;
}

/** A rejected start as the app shows it: the code and, for no space, the numbers. */
export function camError(e: unknown): DriveCamError {
  const err = e as { code?: string; message?: string; data?: DriveCamSpace } | null;
  const code = err?.code === 'NO_SPACE' || err?.code === 'NO_CAMERA' ? err.code : 'OTHER';
  return { code, message: err?.message ?? String(e), ...(err?.data ? { space: err.data } : {}) };
}
