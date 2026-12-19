import React, { useEffect } from 'react';
import { BellRing, Clock, X } from 'lucide-react';
import { VoiceAlarm } from '../types';
import { playAlarmChime, triggerHaptic } from '../lib/audio';

interface AlarmRingOverlayProps {
  alarm: VoiceAlarm;
  onSnooze: (alarm: VoiceAlarm) => void;
  onDismiss: (alarm: VoiceAlarm) => void;
}

export const AlarmRingOverlay: React.FC<AlarmRingOverlayProps> = ({
  alarm,
  onSnooze,
  onDismiss,
}) => {
  useEffect(() => {
    playAlarmChime();
    triggerHaptic([320, 160, 320, 160, 480]);

    const interval = window.setInterval(() => {
      playAlarmChime();
      triggerHaptic([280, 160, 280]);
    }, 3200);

    // Keep Android screen awake while alarm is actively ringing
    let wakeLockSentinel: { release: () => Promise<void> } | null = null;
    const navWithWake = navigator as unknown as {
      wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
    };
    if (navWithWake.wakeLock) {
      void navWithWake.wakeLock
        .request('screen')
        .then((sentinel) => {
          wakeLockSentinel = sentinel;
        })
        .catch(() => {});
    }

    return () => {
      window.clearInterval(interval);
      triggerHaptic(0);
      if (wakeLockSentinel) {
        void wakeLockSentinel.release().catch(() => {});
      }
    };
  }, [alarm.id]);

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/60 backdrop-blur-md">
      <div
        className="w-full max-w-sm rounded-3xl p-6 text-center space-y-5 animate-sheet-enter shadow-2xl"
        style={{
          backgroundColor: 'var(--bg-surface)',
          border: '1px solid var(--border-strong)',
        }}
      >
        <div
          className="w-16 h-16 mx-auto rounded-full flex items-center justify-center animate-alarm-bell"
          style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
        >
          <BellRing className="w-8 h-8" />
        </div>

        <div className="space-y-1.5">
          <div className="text-xs font-medium" style={{ color: 'var(--accent)' }}>
            智能闹钟提醒
          </div>
          <h2 className="text-xl font-semibold" style={{ color: 'var(--text-primary)' }}>
            {alarm.title}
          </h2>
          <p className="text-sm font-mono-tabular" style={{ color: 'var(--text-secondary)' }}>
            原定 {alarm.targetTime} · 提前 {alarm.leadMinutes} 分钟
          </p>
        </div>

        <div className="flex items-center gap-3 pt-2">
          <button
            type="button"
            onClick={() => onSnooze(alarm)}
            className="flex-1 min-h-[48px] py-3 rounded-xl text-sm font-medium flex items-center justify-center gap-1.5 cursor-pointer"
            style={{
              backgroundColor: 'var(--bg-surface-muted)',
              color: 'var(--text-primary)',
            }}
          >
            <Clock className="w-4 h-4" />
            小睡 5 分钟
          </button>
          <button
            type="button"
            onClick={() => onDismiss(alarm)}
            className="flex-1 min-h-[48px] py-3 rounded-xl text-sm font-medium flex items-center justify-center gap-1.5 cursor-pointer"
            style={{
              backgroundColor: 'var(--accent)',
              color: 'var(--accent-text)',
            }}
          >
            <X className="w-4 h-4" />
            知道了
          </button>
        </div>
      </div>
    </div>
  );
};
