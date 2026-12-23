import { computeAlarmTrigger, VoiceAlarm } from '../types';

interface IOSMessageHandler {
  postMessage: (message: Record<string, unknown>) => void;
}

declare global {
  interface Window {
    webkit?: {
      messageHandlers?: {
        OrbIOSBridge?: IOSMessageHandler;
      };
    };
    __isOrbNativeIOS?: boolean;
  }
}

export function isRunningInsideIOSApp(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.__isOrbNativeIOS) return true;
  if (window.webkit?.messageHandlers?.OrbIOSBridge) return true;
  return window.location.protocol === 'orbnote:' || window.location.protocol === 'capacitor:';
}

function postToIOS(payload: Record<string, unknown>): boolean {
  try {
    const handler = typeof window !== 'undefined' ? window.webkit?.messageHandlers?.OrbIOSBridge : undefined;
    if (!handler) return false;
    handler.postMessage(payload);
    return true;
  } catch {
    return false;
  }
}

export function syncAlarmToIOSSystem(alarm: VoiceAlarm): boolean {
  if (!isRunningInsideIOSApp()) return false;
  if (!alarm.enabled) {
    return postToIOS({ action: 'cancelAlarm', id: alarm.id });
  }
  const { triggerDate } = computeAlarmTrigger(alarm.targetDate, alarm.targetTime, alarm.leadMinutes);
  if (triggerDate.getTime() <= Date.now()) {
    return false;
  }
  return postToIOS({
    action: 'scheduleAlarm',
    id: alarm.id,
    title: alarm.title,
    triggerAtMillis: triggerDate.getTime(),
    targetTimeLabel: alarm.targetTime,
    leadMinutes: alarm.leadMinutes,
  });
}

export function cancelIOSSystemAlarm(alarmId: string): void {
  if (!isRunningInsideIOSApp()) return;
  postToIOS({ action: 'cancelAlarm', id: alarmId });
}

export function syncAllAlarmsToIOSSystem(alarms: VoiceAlarm[]): void {
  if (!isRunningInsideIOSApp()) return;
  for (const alarm of alarms) {
    syncAlarmToIOSSystem(alarm);
  }
}

export function triggerIOSHaptic(style: 'light' | 'medium' | 'heavy' = 'light'): boolean {
  if (!isRunningInsideIOSApp()) return false;
  return postToIOS({ action: 'haptic', style });
}

export function requestIOSNotificationPermission(): boolean {
  if (!isRunningInsideIOSApp()) return false;
  return postToIOS({ action: 'requestNotificationPermission' });
}
