import { computeAlarmTrigger, VoiceAlarm } from '../types';

export interface OrbNativeBridgeAPI {
  isNativeApk: () => boolean;
  scheduleExactAlarm: (
    id: string,
    title: string,
    triggerAtMillis: number,
    targetTimeLabel: string,
    leadMinutes: number,
  ) => boolean;
  cancelExactAlarm: (id: string) => void;
  hasOverlayPermission: () => boolean;
  requestOverlayPermission: () => void;
  startFloatingOrbService: () => boolean;
  stopFloatingOrbService: () => void;
  hasOfflineAsrModel?: () => boolean;
  getOfflineAsrStatus?: () => string;
  downloadOfflineAsrModel?: () => boolean;
  cancelOfflineAsrDownload?: () => void;
  deleteOfflineAsrModel?: () => boolean;
  startNativeSpeech: () => boolean;
  stopNativeSpeech: () => void;
  cancelNativeSpeech?: () => void;
  vibratePattern: (durationMs: number) => void;
  getAppVersion: () => string;
}

export interface OfflineAsrStatus {
  source: 'bundled' | 'downloaded' | 'none';
  ready: boolean;
  downloading: boolean;
  sizeMb: number;
}

declare global {
  interface Window {
    OrbNativeBridge?: OrbNativeBridgeAPI;
    __onNativeSpeechPartial?: (text: string) => void;
    __onNativeSpeechRms?: (level: number) => void;
    __onNativeSpeechResult?: (text: string) => void;
    __onNativeSpeechError?: (reason: string) => void;
    __onNativeSpeechCancelled?: () => void;
    __onNativeOrbTrigger?: () => void;
    __onOfflineModelProgress?: (percent: number, downloadedMb: number, totalMb: number, stage: string) => void;
    __onOfflineModelComplete?: () => void;
    __onOfflineModelError?: (reason: string) => void;
  }
}

export function isRunningInsideAndroidApk(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (window.OrbNativeBridge && typeof window.OrbNativeBridge.isNativeApk === 'function') {
      return Boolean(window.OrbNativeBridge.isNativeApk());
    }
  } catch {
    // ignore
  }
  return window.location.hostname === 'appassets.androidplatform.net';
}

export function syncAlarmToAndroidSystem(alarm: VoiceAlarm): boolean {
  const bridge = typeof window !== 'undefined' ? window.OrbNativeBridge : undefined;
  if (!bridge) return false;
  try {
    if (!alarm.enabled) {
      bridge.cancelExactAlarm(alarm.id);
      return true;
    }
    const { triggerDate } = computeAlarmTrigger(alarm.targetDate, alarm.targetTime, alarm.leadMinutes);
    if (triggerDate.getTime() <= Date.now()) {
      return false;
    }
    return bridge.scheduleExactAlarm(
      alarm.id,
      alarm.title,
      triggerDate.getTime(),
      alarm.targetTime,
      alarm.leadMinutes,
    );
  } catch {
    return false;
  }
}

export function cancelAndroidSystemAlarm(alarmId: string): void {
  try {
    window.OrbNativeBridge?.cancelExactAlarm(alarmId);
  } catch {
    // ignore
  }
}

export function syncAllAlarmsToAndroidSystem(alarms: VoiceAlarm[]): void {
  if (!isRunningInsideAndroidApk()) return;
  for (const alarm of alarms) {
    syncAlarmToAndroidSystem(alarm);
  }
}

export function hasAndroidOverlayPermission(): boolean {
  try {
    return Boolean(window.OrbNativeBridge?.hasOverlayPermission());
  } catch {
    return false;
  }
}

export function requestAndroidOverlayPermission(): void {
  try {
    window.OrbNativeBridge?.requestOverlayPermission();
  } catch {
    // ignore
  }
}

export function toggleAndroidFloatingOrb(enable: boolean): boolean {
  const bridge = typeof window !== 'undefined' ? window.OrbNativeBridge : undefined;
  if (!bridge) return false;
  try {
    if (enable) {
      return bridge.startFloatingOrbService();
    }
    bridge.stopFloatingOrbService();
    return true;
  } catch {
    return false;
  }
}

export function hasBuiltInOfflineAsr(): boolean {
  try {
    return Boolean(window.OrbNativeBridge?.hasOfflineAsrModel?.());
  } catch {
    return false;
  }
}

export function getOfflineAsrStatus(): OfflineAsrStatus {
  try {
    const raw = window.OrbNativeBridge?.getOfflineAsrStatus?.();
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<OfflineAsrStatus>;
      const source =
        parsed.source === 'bundled' || parsed.source === 'downloaded' ? parsed.source : 'none';
      return {
        source,
        ready: Boolean(parsed.ready),
        downloading: Boolean(parsed.downloading),
        sizeMb: typeof parsed.sizeMb === 'number' ? parsed.sizeMb : 0,
      };
    }
  } catch {
    // ignore
  }
  const ready = hasBuiltInOfflineAsr();
  return {
    source: ready ? 'bundled' : 'none',
    ready,
    downloading: false,
    sizeMb: 0,
  };
}

export function startOfflineAsrModelDownload(): boolean {
  try {
    return Boolean(window.OrbNativeBridge?.downloadOfflineAsrModel?.());
  } catch {
    return false;
  }
}

export function cancelOfflineAsrModelDownload(): void {
  try {
    window.OrbNativeBridge?.cancelOfflineAsrDownload?.();
  } catch {
    // ignore
  }
}

export function deleteOfflineAsrModel(): boolean {
  try {
    return Boolean(window.OrbNativeBridge?.deleteOfflineAsrModel?.());
  } catch {
    return false;
  }
}

export function startAndroidNativeSpeech(): boolean {
  try {
    return Boolean(window.OrbNativeBridge?.startNativeSpeech());
  } catch {
    return false;
  }
}

export function stopAndroidNativeSpeech(): void {
  try {
    window.OrbNativeBridge?.stopNativeSpeech();
  } catch {
    // ignore
  }
}

export function cancelAndroidNativeSpeech(): void {
  try {
    if (window.OrbNativeBridge?.cancelNativeSpeech) {
      window.OrbNativeBridge.cancelNativeSpeech();
    } else {
      window.OrbNativeBridge?.stopNativeSpeech();
    }
  } catch {
    // ignore
  }
}
