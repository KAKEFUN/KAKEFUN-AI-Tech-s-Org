import React, { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, User } from 'firebase/auth';
import {
  AlarmClock,
  CalendarDays,
  HardDrive,
  LayoutGrid,
  ListTodo,
  Smartphone,
  WifiOff,
} from 'lucide-react';
import {
  AppTab,
  computeAlarmTrigger,
  formatLocalDate,
  formatLocalTime,
  NoteColorTone,
  NoteMode,
  ParsedVoiceResponse,
  ScheduleCategory,
  ScheduleEvent,
  SmartNote,
  ThemeId,
  THEMES,
  VoiceAlarm,
} from './types';
import { auth, googleProvider } from './lib/firebase';
import {
  backupLocalDataToFirebase,
  generateSafeId,
  getSeedLocalData,
  restoreDataFromFirebase,
} from './lib/storage';
import {
  exportSnapshotToJsonFile,
  loadSnapshotFromIndexedDB,
  LocalDataSnapshot,
  parseImportedJsonBackup,
  readMirrorSnapshotSync,
  requestPersistentStorage,
  saveSnapshotLocally,
} from './lib/localDb';
import { sendSystemNotification, unlockAudioEngine } from './lib/audio';
import {
  cancelAndroidSystemAlarm,
  syncAlarmToAndroidSystem,
  syncAllAlarmsToAndroidSystem,
} from './lib/androidBridge';
import {
  cancelIOSSystemAlarm,
  syncAlarmToIOSSystem,
  syncAllAlarmsToIOSSystem,
} from './lib/iosBridge';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import { usePWAInstall } from './hooks/usePWAInstall';
import { DynamicOrb } from './components/DynamicOrb';
import { DesktopCanvas } from './components/DesktopCanvas';
import { AlarmsView } from './components/AlarmsView';
import { ScheduleView } from './components/ScheduleView';
import { EntriesView } from './components/EntriesView';
import { AlarmRingOverlay } from './components/AlarmRingOverlay';
import { BackupModal } from './components/BackupModal';

const NAV_ITEMS: Array<{ id: AppTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'desktop', label: '桌面便签', icon: LayoutGrid },
  { id: 'alarms', label: '智能闹钟', icon: AlarmClock },
  { id: 'schedule', label: '日程表', icon: CalendarDays },
  { id: 'entries', label: '备忘条目', icon: ListTodo },
];

function buildInitialSnapshot(): LocalDataSnapshot {
  const mirror = readMirrorSnapshotSync();
  if (mirror) return mirror;
  const seed = getSeedLocalData();
  return {
    version: 2,
    alarms: seed.alarms,
    schedules: seed.schedules,
    notes: seed.notes,
    themeId: 'frost',
    defaultLeadMinutes: 15,
    autoBackupEnabled: false,
    onDeviceOnly: true,
    lastLocalSavedAt: Date.now(),
    lastCloudBackupAt: null,
  };
}

export default function App() {
  const isOnline = useOnlineStatus();
  const { isInstallable, isInstalled, install } = usePWAInstall();

  const [activeTab, setActiveTab] = useState<AppTab>('desktop');
  const [now, setNow] = useState<Date>(() => new Date());

  // Local-First Single Source of Truth
  const initialRef = useRef<LocalDataSnapshot | null>(null);
  if (!initialRef.current) {
    initialRef.current = buildInitialSnapshot();
  }
  const [alarms, setAlarms] = useState<VoiceAlarm[]>(initialRef.current.alarms);
  const [schedules, setSchedules] = useState<ScheduleEvent[]>(initialRef.current.schedules);
  const [notes, setNotes] = useState<SmartNote[]>(initialRef.current.notes);
  const [themeId, setThemeId] = useState<ThemeId>(initialRef.current.themeId);
  const [defaultLeadMinutes, setDefaultLeadMinutes] = useState<number>(initialRef.current.defaultLeadMinutes);
  const [autoBackupEnabled, setAutoBackupEnabled] = useState<boolean>(initialRef.current.autoBackupEnabled);
  const [onDeviceOnly, setOnDeviceOnly] = useState<boolean>(
    initialRef.current.onDeviceOnly ?? true,
  );
  const [lastLocalSavedAt, setLastLocalSavedAt] = useState<number>(initialRef.current.lastLocalSavedAt);
  const [lastCloudBackupAt, setLastCloudBackupAt] = useState<number | null>(initialRef.current.lastCloudBackupAt);
  const [isPersistentStorage, setIsPersistentStorage] = useState(false);
  const [hydrated, setHydrated] = useState(false);

  // Optional Firebase Backup State
  const [user, setUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(false);
  const [backupModalOpen, setBackupModalOpen] = useState(false);
  const [cloudBusy, setCloudBusy] = useState(false);
  const [cloudFeedback, setCloudFeedback] = useState<string | null>(null);

  // Live Alarm Triggering
  const [ringingAlarm, setRingingAlarm] = useState<VoiceAlarm | null>(null);
  const triggeredAlarmKeysRef = useRef<Set<string>>(new Set());
  const autoBackupTimerRef = useRef<number | null>(null);
  const modalHistoryPushedRef = useRef(false);

  // 1. Hydrate from IndexedDB & request Android persistent storage on boot
  useEffect(() => {
    let active = true;
    void (async () => {
      const persisted = await requestPersistentStorage();
      if (active) setIsPersistentStorage(persisted);

      const idbSnap = await loadSnapshotFromIndexedDB();
      if (active && idbSnap) {
        setAlarms(idbSnap.alarms);
        setSchedules(idbSnap.schedules);
        setNotes(idbSnap.notes);
        setThemeId(idbSnap.themeId);
        setDefaultLeadMinutes(idbSnap.defaultLeadMinutes);
        setAutoBackupEnabled(idbSnap.autoBackupEnabled);
        if (typeof idbSnap.onDeviceOnly === 'boolean') setOnDeviceOnly(idbSnap.onDeviceOnly);
        setLastLocalSavedAt(idbSnap.lastLocalSavedAt);
        setLastCloudBackupAt(idbSnap.lastCloudBackupAt);
        syncAllAlarmsToAndroidSystem(idbSnap.alarms);
        syncAllAlarmsToIOSSystem(idbSnap.alarms);
      }
      if (active) setHydrated(true);
    })();
    return () => {
      active = false;
    };
  }, []);

  // 2. Unlock Web Audio engine on first user pointer interaction (Android Chrome requirement)
  useEffect(() => {
    const handleFirstGesture = () => {
      unlockAudioEngine();
    };
    window.addEventListener('pointerdown', handleFirstGesture, { once: true, passive: true });
    return () => window.removeEventListener('pointerdown', handleFirstGesture);
  }, []);

  // 3. Apply theme CSS variables, .dark class, and Android system status-bar theme-color meta
  useEffect(() => {
    const meta = THEMES.find((t) => t.id === themeId) ?? THEMES[0];
    document.documentElement.setAttribute('data-theme', meta.id);
    if (meta.isDark) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
    const themeColorMeta = document.querySelector('meta[name="theme-color"]');
    if (themeColorMeta) {
      themeColorMeta.setAttribute('content', meta.swatchBg);
    }
  }, [themeId]);

  // 4. Persist every local mutation durably to IndexedDB + localStorage mirror
  useEffect(() => {
    if (!hydrated) return;
    const savedAt = Date.now();
    setLastLocalSavedAt(savedAt);
    const snapshot: LocalDataSnapshot = {
      version: 2,
      alarms,
      schedules,
      notes,
      themeId,
      defaultLeadMinutes,
      autoBackupEnabled,
      onDeviceOnly,
      lastLocalSavedAt: savedAt,
      lastCloudBackupAt,
    };
    void saveSnapshotLocally(snapshot);
  }, [hydrated, alarms, schedules, notes, themeId, defaultLeadMinutes, autoBackupEnabled, onDeviceOnly, lastCloudBackupAt]);

  // 5. Optional debounced Firebase auto-backup (ONLY when explicitly enabled by user AND online)
  useEffect(() => {
    if (!hydrated || !autoBackupEnabled || !user?.uid || !isOnline) return;
    if (autoBackupTimerRef.current !== null) {
      window.clearTimeout(autoBackupTimerRef.current);
    }
    autoBackupTimerRef.current = window.setTimeout(() => {
      void backupLocalDataToFirebase(user.uid, user.displayName || '灵动纪用户', {
        alarms,
        schedules,
        notes,
        themeId,
        defaultLeadMinutes,
      })
        .then((res) => {
          setLastCloudBackupAt(res.backedUpAt);
        })
        .catch((err) => {
          console.error('Optional auto-backup error:', err);
        });
    }, 2500);

    return () => {
      if (autoBackupTimerRef.current !== null) {
        window.clearTimeout(autoBackupTimerRef.current);
      }
    };
  }, [hydrated, autoBackupEnabled, user?.uid, user?.displayName, isOnline, alarms, schedules, notes, themeId, defaultLeadMinutes]);

  // 6. Live 1-second clock + Android visibilitychange/focus catch-up
  const checkDueAlarms = useCallback(
    (referenceNow: Date) => {
      if (ringingAlarm) return;
      const nowMs = referenceNow.getTime();
      // 15-minute catch-up window handles Android background timer throttling gracefully
      const CATCHUP_WINDOW_MS = 15 * 60_000;
      for (const alarm of alarms) {
        if (!alarm.enabled) continue;
        const { triggerDate } = computeAlarmTrigger(alarm.targetDate, alarm.targetTime, alarm.leadMinutes);
        const diff = nowMs - triggerDate.getTime();
        if (diff >= 0 && diff < CATCHUP_WINDOW_MS) {
          const key = `${alarm.id}_${triggerDate.getTime()}`;
          if (!triggeredAlarmKeysRef.current.has(key)) {
            triggeredAlarmKeysRef.current.add(key);
            setRingingAlarm(alarm);
            sendSystemNotification(
              `灵动纪闹钟：${alarm.title}`,
              `原定 ${alarm.targetTime} · 提前 ${alarm.leadMinutes} 分钟提醒`,
            );
            break;
          }
        }
      }
    },
    [alarms, ringingAlarm],
  );

  useEffect(() => {
    const interval = window.setInterval(() => {
      const current = new Date();
      setNow(current);
      checkDueAlarms(current);
    }, 1000);

    const handleResume = () => {
      if (document.visibilityState === 'visible') {
        const current = new Date();
        setNow(current);
        checkDueAlarms(current);
      }
    };

    document.addEventListener('visibilitychange', handleResume);
    window.addEventListener('focus', handleResume);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', handleResume);
      window.removeEventListener('focus', handleResume);
    };
  }, [checkDueAlarms]);

  // 7. Firebase Auth listener (strictly optional — signing in never overwrites local data)
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
    });
    return unsub;
  }, []);

  // 8. Android Hardware Back Button closes BackupModal cleanly
  useEffect(() => {
    if (!backupModalOpen) {
      modalHistoryPushedRef.current = false;
      return;
    }
    try {
      window.history.pushState({ backupModal: true }, '');
      modalHistoryPushedRef.current = true;
    } catch {
      // ignore
    }
    const handlePop = () => {
      modalHistoryPushedRef.current = false;
      setBackupModalOpen(false);
    };
    window.addEventListener('popstate', handlePop);
    return () => window.removeEventListener('popstate', handlePop);
  }, [backupModalOpen]);

  const closeBackupModal = () => {
    setBackupModalOpen(false);
    if (modalHistoryPushedRef.current) {
      modalHistoryPushedRef.current = false;
      try {
        window.history.back();
      } catch {
        // ignore
      }
    }
  };

  // Optional Cloud Auth & Backup/Restore Handlers
  const handleGoogleSignIn = async () => {
    setAuthLoading(true);
    setCloudFeedback(null);
    try {
      await signInWithPopup(auth, googleProvider);
      setCloudFeedback('已连接 Google 账号。您的本地数据保持不变，可随时手动备份或恢复。');
    } catch (err) {
      console.error('Sign in failed:', err);
      setCloudFeedback('登录未完成，您可继续纯本地离线使用。');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
    setAutoBackupEnabled(false);
    setCloudFeedback('已断开云端账号，所有本机数据均完好保留。');
  };

  const handleBackupToCloud = async () => {
    if (!user?.uid) return;
    setCloudBusy(true);
    setCloudFeedback(null);
    try {
      const summary = await backupLocalDataToFirebase(user.uid, user.displayName || '灵动纪用户', {
        alarms,
        schedules,
        notes,
        themeId,
        defaultLeadMinutes,
      });
      setLastCloudBackupAt(summary.backedUpAt);
      setCloudFeedback(
        `备份完成：已上传 ${summary.alarmCount} 条闹钟、${summary.scheduleCount} 条日程、${summary.noteCount} 条便签至 Firebase。`,
      );
    } catch (err) {
      console.error('Backup failed:', err);
      setCloudFeedback('云端备份失败，请确认网络畅通后重试，本机数据不受影响。');
    } finally {
      setCloudBusy(false);
    }
  };

  const handleRestoreFromCloud = async (strategy: 'merge' | 'replace') => {
    if (!user?.uid) return;
    setCloudBusy(true);
    setCloudFeedback(null);
    try {
      const cloud = await restoreDataFromFirebase(user.uid);
      if (strategy === 'replace') {
        setAlarms(cloud.alarms);
        setSchedules(cloud.schedules);
        setNotes(cloud.notes);
        if (cloud.themeId) setThemeId(cloud.themeId);
        if (cloud.defaultLeadMinutes !== null) setDefaultLeadMinutes(cloud.defaultLeadMinutes);
        setCloudFeedback(
          `已用云端备份覆盖本地（共 ${cloud.alarms.length} 闹钟、${cloud.schedules.length} 日程、${cloud.notes.length} 便签）。`,
        );
      } else {
        setAlarms((prev) => {
          const map = new Map(prev.map((a) => [a.id, a]));
          for (const item of cloud.alarms) {
            const cur = map.get(item.id);
            if (!cur || item.updatedAtMs > cur.updatedAtMs) map.set(item.id, item);
          }
          return Array.from(map.values()).sort((a, b) =>
            `${a.targetDate} ${a.targetTime}`.localeCompare(`${b.targetDate} ${b.targetTime}`),
          );
        });
        setSchedules((prev) => {
          const map = new Map(prev.map((s) => [s.id, s]));
          for (const item of cloud.schedules) {
            const cur = map.get(item.id);
            if (!cur || item.updatedAtMs > cur.updatedAtMs) map.set(item.id, item);
          }
          return Array.from(map.values()).sort((a, b) =>
            `${a.date} ${a.startTime}`.localeCompare(`${b.date} ${b.startTime}`),
          );
        });
        setNotes((prev) => {
          const map = new Map(prev.map((n) => [n.id, n]));
          for (const item of cloud.notes) {
            const cur = map.get(item.id);
            if (!cur || item.updatedAtMs > cur.updatedAtMs) map.set(item.id, item);
          }
          return Array.from(map.values()).sort((a, b) => b.updatedAtMs - a.updatedAtMs);
        });
        setCloudFeedback('已将云端记录安全合并至本机存储。');
      }
    } catch (err) {
      console.error('Restore failed:', err);
      setCloudFeedback('从 Firebase 读取失败，请检查网络连接后重试。');
    } finally {
      setCloudBusy(false);
    }
  };

  // Offline Local JSON Export / Import
  const handleExportLocalJson = () => {
    exportSnapshotToJsonFile({
      version: 2,
      alarms,
      schedules,
      notes,
      themeId,
      defaultLeadMinutes,
      autoBackupEnabled,
      onDeviceOnly,
      lastLocalSavedAt,
      lastCloudBackupAt,
    });
    setCloudFeedback('已导出本地 JSON 备份文件。');
  };

  const handleImportLocalJson = (rawText: string) => {
    const parsed = parseImportedJsonBackup(rawText);
    if (!parsed) {
      setCloudFeedback('备份文件格式无效，请选择由灵动纪导出的 JSON 文件。');
      return;
    }
    setAlarms(parsed.alarms);
    setSchedules(parsed.schedules);
    setNotes(parsed.notes);
    setThemeId(parsed.themeId);
    setDefaultLeadMinutes(parsed.defaultLeadMinutes);
    setCloudFeedback('已从本地 JSON 文件成功恢复全部数据。');
  };

  // Local-First CRUD Operations (Instant, Zero Network Dependency)
  const handleCreateAlarm = useCallback(
    async (input: {
      title: string;
      targetDate: string;
      targetTime: string;
      leadMinutes: number;
      sourceTranscript: string;
    }) => {
      const nowMs = Date.now();
      const item: VoiceAlarm = {
        id: generateSafeId('alm'),
        ownerId: user?.uid || 'local',
        ...input,
        enabled: true,
        createdAtMs: nowMs,
        updatedAtMs: nowMs,
      };
      setAlarms((prev) =>
        [...prev, item].sort((a, b) =>
          `${a.targetDate} ${a.targetTime}`.localeCompare(`${b.targetDate} ${b.targetTime}`),
        ),
      );
      syncAlarmToAndroidSystem(item);
      syncAlarmToIOSSystem(item);
    },
    [user?.uid],
  );

  const handleUpdateAlarm = useCallback(
    async (
      id: string,
      patch: Partial<Pick<VoiceAlarm, 'title' | 'targetDate' | 'targetTime' | 'leadMinutes' | 'enabled'>>,
    ) => {
      setAlarms((prev) =>
        prev.map((a) => {
          if (a.id !== id) return a;
          const updated = { ...a, ...patch, updatedAtMs: Date.now() };
          syncAlarmToAndroidSystem(updated);
          syncAlarmToIOSSystem(updated);
          return updated;
        }),
      );
    },
    [],
  );

  const handleDeleteAlarm = useCallback(async (id: string) => {
    cancelAndroidSystemAlarm(id);
    cancelIOSSystemAlarm(id);
    setAlarms((prev) => prev.filter((a) => a.id !== id));
  }, []);

  const handleCreateSchedule = useCallback(
    async (input: {
      title: string;
      date: string;
      startTime: string;
      endTime: string;
      category: ScheduleCategory;
      location: string;
      reminderMinutes: number;
      notes: string;
    }) => {
      const nowMs = Date.now();
      const item: ScheduleEvent = {
        id: generateSafeId('sch'),
        ownerId: user?.uid || 'local',
        ...input,
        completed: false,
        createdAtMs: nowMs,
        updatedAtMs: nowMs,
      };
      setSchedules((prev) =>
        [...prev, item].sort((a, b) =>
          `${a.date} ${a.startTime}`.localeCompare(`${b.date} ${b.startTime}`),
        ),
      );
    },
    [user?.uid],
  );

  const handleUpdateSchedule = useCallback(
    async (
      id: string,
      patch: Partial<
        Pick<
          ScheduleEvent,
          'title' | 'date' | 'startTime' | 'endTime' | 'category' | 'location' | 'reminderMinutes' | 'notes' | 'completed'
        >
      >,
    ) => {
      setSchedules((prev) =>
        prev.map((s) => (s.id === id ? { ...s, ...patch, updatedAtMs: Date.now() } : s)),
      );
    },
    [],
  );

  const handleDeleteSchedule = useCallback(async (id: string) => {
    setSchedules((prev) => prev.filter((s) => s.id !== id));
  }, []);

  const computeNextStickyPos = useCallback((): { posX: number; posY: number } => {
    const stickyCount = notes.filter((n) => n.mode === 'sticky').length;
    const col = stickyCount % 3;
    const row = Math.floor(stickyCount / 3) % 3;
    return {
      posX: 36 + col * 292,
      posY: 36 + row * 196,
    };
  }, [notes]);

  const handleCreateNote = useCallback(
    async (
      title: string,
      content: string,
      mode: NoteMode,
      checklist: string[],
      colorTone: NoteColorTone = 'sun',
    ) => {
      const { posX, posY } = computeNextStickyPos();
      const nowMs = Date.now();
      const item: SmartNote = {
        id: generateSafeId('not'),
        ownerId: user?.uid || 'local',
        title,
        content,
        mode,
        colorTone,
        posX,
        posY,
        pinned: mode === 'sticky',
        completed: false,
        checklist,
        createdAtMs: nowMs,
        updatedAtMs: nowMs,
      };
      setNotes((prev) => [item, ...prev]);
    },
    [user?.uid, computeNextStickyPos],
  );

  const handleUpdateNote = useCallback(
    async (
      id: string,
      patch: Partial<
        Pick<
          SmartNote,
          'title' | 'content' | 'mode' | 'colorTone' | 'posX' | 'posY' | 'pinned' | 'completed' | 'checklist'
        >
      >,
    ) => {
      setNotes((prev) =>
        prev.map((n) => (n.id === id ? { ...n, ...patch, updatedAtMs: Date.now() } : n)),
      );
    },
    [],
  );

  const handleDeleteNote = useCallback(async (id: string) => {
    setNotes((prev) => prev.filter((n) => n.id !== id));
  }, []);

  const handleParsedVoiceResult = useCallback(
    async (parsed: ParsedVoiceResponse) => {
      for (const alm of parsed.alarms) {
        await handleCreateAlarm({
          title: alm.title,
          targetDate: alm.targetDate,
          targetTime: alm.targetTime,
          leadMinutes: alm.leadMinutes,
          sourceTranscript: parsed.transcript,
        });
      }

      for (const sch of parsed.schedules) {
        await handleCreateSchedule({
          title: sch.title,
          date: sch.date,
          startTime: sch.startTime,
          endTime: sch.endTime,
          category: sch.category,
          location: sch.location,
          reminderMinutes: sch.reminderMinutes,
          notes: sch.notes || `语音记录：“${parsed.transcript}”`,
        });
      }

      for (const nt of parsed.notes) {
        await handleCreateNote(nt.title, nt.content, nt.mode, nt.checklist, nt.colorTone);
      }
    },
    [handleCreateAlarm, handleCreateSchedule, handleCreateNote],
  );

  const handleSnoozeAlarm = (alarm: VoiceAlarm) => {
    setRingingAlarm(null);
    const snoozeTarget = new Date(Date.now() + 5 * 60_000);
    void handleUpdateAlarm(alarm.id, {
      targetDate: formatLocalDate(snoozeTarget),
      targetTime: formatLocalTime(snoozeTarget),
      leadMinutes: 0,
      enabled: true,
    });
  };

  const handleDismissAlarm = (alarm: VoiceAlarm) => {
    setRingingAlarm(null);
    void handleUpdateAlarm(alarm.id, { enabled: false });
  };

  return (
    <div
      className="min-h-[100dvh] flex flex-col pb-24 md:pb-8"
      style={{ backgroundColor: 'var(--bg-canvas)', color: 'var(--text-primary)' }}
    >
      {/* Top Bar: Strict 3-Zone Contract [Wordmark] — [4 Nav Links] — [1 Local Storage / Backup Control] */}
      <header
        className="sticky top-0 z-40 backdrop-blur-md pt-safe-header"
        style={{
          backgroundColor: 'var(--bg-glass)',
          borderBottom: '1px solid var(--border-subtle)',
        }}
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-8">
          <button
            type="button"
            onClick={() => setActiveTab('desktop')}
            className="text-lg font-bold tracking-tight whitespace-nowrap shrink-0 cursor-pointer min-h-[44px] flex items-center"
            style={{ color: 'var(--text-primary)' }}
          >
            灵动纪
          </button>

          <nav className="hidden md:flex items-center gap-7" aria-label="主导航">
            {NAV_ITEMS.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className="relative py-1.5 text-sm font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                  style={{
                    color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                  }}
                >
                  {item.label}
                  {active && (
                    <span
                      className="absolute left-0 right-0 -bottom-[17px] h-0.5 rounded-full"
                      style={{ backgroundColor: 'var(--accent)' }}
                    />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Single Primary Local Storage & Optional Firebase Backup Trigger */}
          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={() => {
                setCloudFeedback(null);
                setBackupModalOpen(true);
              }}
              className="min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              style={{
                backgroundColor: 'var(--bg-surface-muted)',
                color: 'var(--text-primary)',
              }}
            >
              <HardDrive className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
              <span>{user ? '本地 · 云备份' : '本地存储'}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Non-intrusive Android Offline Banner OR 1-Tap PWA Install Prompt Strip */}
      {(!isOnline || (isInstallable && !isInstalled)) && (
        <div className="max-w-7xl w-full mx-auto px-4 sm:px-6 pt-3 flex flex-wrap items-center justify-between gap-2">
          {!isOnline && (
            <div
              className="rounded-xl px-3.5 py-2 text-xs flex items-center gap-2"
              style={{
                backgroundColor: 'rgba(217, 119, 6, 0.12)',
                color: '#B45309',
              }}
            >
              <WifiOff className="w-3.5 h-3.5 shrink-0" />
              <span>当前处于离线模式 · 所有记录安全保存在本机，并支持离线解析。</span>
            </div>
          )}

          {isInstallable && !isInstalled && (
            <button
              type="button"
              onClick={() => void install()}
              className="ml-auto min-h-[38px] px-3.5 py-1.5 rounded-xl text-xs font-medium flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
              style={{
                backgroundColor: 'var(--accent-soft)',
                color: 'var(--accent)',
              }}
            >
              <Smartphone className="w-3.5 h-3.5" />
              安装到手机桌面
            </button>
          )}
        </div>
      )}

      {/* Main Viewport Container */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-5 sm:py-6">
        {activeTab === 'desktop' && (
          <DesktopCanvas
            now={now}
            themeId={themeId}
            onChangeTheme={setThemeId}
            notes={notes}
            alarms={alarms}
            schedules={schedules}
            onCreateSticky={(t, c, tone) => handleCreateNote(t, c, 'sticky', [], tone)}
            onUpdateNote={handleUpdateNote}
            onDeleteNote={handleDeleteNote}
            onNavigateTab={setActiveTab}
          />
        )}

        {activeTab === 'alarms' && (
          <AlarmsView
            now={now}
            alarms={alarms}
            defaultLeadMinutes={defaultLeadMinutes}
            onChangeDefaultLead={setDefaultLeadMinutes}
            onCreateAlarm={handleCreateAlarm}
            onUpdateAlarm={handleUpdateAlarm}
            onDeleteAlarm={handleDeleteAlarm}
          />
        )}

        {activeTab === 'schedule' && (
          <ScheduleView
            schedules={schedules}
            onCreateSchedule={handleCreateSchedule}
            onUpdateSchedule={handleUpdateSchedule}
            onDeleteSchedule={handleDeleteSchedule}
          />
        )}

        {activeTab === 'entries' && (
          <EntriesView
            notes={notes}
            onCreateEntry={(t, c, m, list) => handleCreateNote(t, c, m, list, 'sky')}
            onUpdateNote={handleUpdateNote}
            onDeleteNote={handleDeleteNote}
          />
        )}
      </main>

      {/* Mobile Fixed Thumb-Zone Bottom Tab Bar (respects Android gesture bar safe area) */}
      <nav
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 backdrop-blur-md grid grid-cols-4 min-h-[60px] pb-safe-nav"
        aria-label="移动端导航"
        style={{
          backgroundColor: 'var(--bg-glass)',
          borderTop: '1px solid var(--border-subtle)',
        }}
      >
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className="flex flex-col items-center justify-center gap-1 min-h-[48px] py-1.5 cursor-pointer"
              style={{ color: active ? 'var(--accent)' : 'var(--text-muted)' }}
            >
              <Icon className="w-5 h-5" />
              <span className="text-[11px] font-medium whitespace-nowrap">{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Always-On Draggable Floating Dynamic Orb */}
      <DynamicOrb
        defaultLeadMinutes={defaultLeadMinutes}
        isOnline={isOnline}
        onDeviceOnly={onDeviceOnly}
        onParsedResult={handleParsedVoiceResult}
        onNavigateTab={setActiveTab}
      />

      {/* Local Storage & Optional Firebase Backup Modal */}
      <BackupModal
        open={backupModalOpen}
        onClose={closeBackupModal}
        isOnline={isOnline}
        isPersistentStorage={isPersistentStorage}
        onDeviceOnly={onDeviceOnly}
        onToggleOnDeviceOnly={setOnDeviceOnly}
        alarmCount={alarms.length}
        scheduleCount={schedules.length}
        noteCount={notes.length}
        lastLocalSavedAt={lastLocalSavedAt}
        lastCloudBackupAt={lastCloudBackupAt}
        autoBackupEnabled={autoBackupEnabled}
        onToggleAutoBackup={setAutoBackupEnabled}
        user={user}
        authLoading={authLoading}
        cloudBusy={cloudBusy}
        cloudFeedback={cloudFeedback}
        onSignInGoogle={handleGoogleSignIn}
        onSignOutGoogle={handleSignOut}
        onBackupToCloud={handleBackupToCloud}
        onRestoreFromCloud={handleRestoreFromCloud}
        onExportLocalJson={handleExportLocalJson}
        onImportLocalJson={handleImportLocalJson}
      />

      {/* Live Ringing Alarm Alert Modal */}
      {ringingAlarm && (
        <AlarmRingOverlay
          alarm={ringingAlarm}
          onSnooze={handleSnoozeAlarm}
          onDismiss={handleDismissAlarm}
        />
      )}
    </div>
  );
}
