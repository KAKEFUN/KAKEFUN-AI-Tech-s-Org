import {
  ScheduleEvent,
  SmartNote,
  ThemeId,
  VoiceAlarm,
} from '../types';

const DB_NAME = 'orbnote_android_local_db';
const DB_VERSION = 1;
const STORE_NAME = 'snapshots';
const SNAPSHOT_KEY = 'primary';

export interface LocalDataSnapshot {
  version: number;
  alarms: VoiceAlarm[];
  schedules: ScheduleEvent[];
  notes: SmartNote[];
  themeId: ThemeId;
  defaultLeadMinutes: number;
  autoBackupEnabled: boolean;
  onDeviceOnly?: boolean;
  lastLocalSavedAt: number;
  lastCloudBackupAt: number | null;
}

const LS_MIRROR_KEY = 'orbnote_snapshot_mirror_v2';

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/**
 * Request persistent storage on Android Chrome so the OS avoids evicting local IndexedDB data.
 */
export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (navigator.storage && typeof navigator.storage.persist === 'function') {
      const already = await navigator.storage.persisted?.();
      if (already) return true;
      return await navigator.storage.persist();
    }
  } catch {
    // Ignore on unsupported WebViews
  }
  return false;
}

function isValidAlarm(item: unknown): item is VoiceAlarm {
  if (!item || typeof item !== 'object') return false;
  const a = item as Partial<VoiceAlarm>;
  return (
    typeof a.id === 'string' &&
    typeof a.title === 'string' &&
    typeof a.targetDate === 'string' &&
    typeof a.targetTime === 'string' &&
    typeof a.leadMinutes === 'number' &&
    Number.isFinite(a.leadMinutes)
  );
}

function isValidSchedule(item: unknown): item is ScheduleEvent {
  if (!item || typeof item !== 'object') return false;
  const s = item as Partial<ScheduleEvent>;
  return (
    typeof s.id === 'string' &&
    typeof s.title === 'string' &&
    typeof s.date === 'string' &&
    typeof s.startTime === 'string' &&
    typeof s.endTime === 'string'
  );
}

function isValidNote(item: unknown): item is SmartNote {
  if (!item || typeof item !== 'object') return false;
  const n = item as Partial<SmartNote>;
  return (
    typeof n.id === 'string' &&
    typeof n.title === 'string' &&
    typeof n.content === 'string' &&
    Array.isArray(n.checklist)
  );
}

export function readMirrorSnapshotSync(): LocalDataSnapshot | null {
  try {
    const raw = localStorage.getItem(LS_MIRROR_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LocalDataSnapshot>;
    if (!parsed || !Array.isArray(parsed.alarms) || !Array.isArray(parsed.schedules) || !Array.isArray(parsed.notes)) {
      return null;
    }
    return {
      version: 2,
      alarms: parsed.alarms.filter(isValidAlarm),
      schedules: parsed.schedules.filter(isValidSchedule),
      notes: parsed.notes.filter(isValidNote),
      themeId: (parsed.themeId as ThemeId) || 'frost',
      defaultLeadMinutes: typeof parsed.defaultLeadMinutes === 'number' && Number.isFinite(parsed.defaultLeadMinutes) ? parsed.defaultLeadMinutes : 15,
      autoBackupEnabled: Boolean(parsed.autoBackupEnabled),
      onDeviceOnly: typeof parsed.onDeviceOnly === 'boolean' ? parsed.onDeviceOnly : true,
      lastLocalSavedAt: typeof parsed.lastLocalSavedAt === 'number' && Number.isFinite(parsed.lastLocalSavedAt) ? parsed.lastLocalSavedAt : Date.now(),
      lastCloudBackupAt: typeof parsed.lastCloudBackupAt === 'number' && Number.isFinite(parsed.lastCloudBackupAt) ? parsed.lastCloudBackupAt : null,
    };
  } catch {
    return null;
  }
}

export async function loadSnapshotFromIndexedDB(): Promise<LocalDataSnapshot | null> {
  const db = await openDb();
  if (!db) return readMirrorSnapshotSync();

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(SNAPSHOT_KEY);
      req.onsuccess = () => {
        db.close();
        const val = req.result as LocalDataSnapshot | undefined;
        if (val && Array.isArray(val.alarms) && Array.isArray(val.schedules) && Array.isArray(val.notes)) {
          resolve(val);
        } else {
          resolve(readMirrorSnapshotSync());
        }
      };
      req.onerror = () => {
        db.close();
        resolve(readMirrorSnapshotSync());
      };
    } catch {
      db.close();
      resolve(readMirrorSnapshotSync());
    }
  });
}

export async function saveSnapshotLocally(snapshot: LocalDataSnapshot): Promise<void> {
  // 1. Synchronous localStorage mirror for instant boot and fallback
  try {
    localStorage.setItem(LS_MIRROR_KEY, JSON.stringify(snapshot));
  } catch {
    // Android WebView may throw QuotaExceededError; IndexedDB still handles primary persistence
  }

  // 2. Durable IndexedDB write
  const db = await openDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(snapshot, SNAPSHOT_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
      tx.onabort = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

export function exportSnapshotToJsonFile(snapshot: LocalDataSnapshot): void {
  const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const stamp = new Date().toISOString().slice(0, 10);
  a.href = url;
  a.download = `orbnote-local-backup-${stamp}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function parseImportedJsonBackup(rawText: string): LocalDataSnapshot | null {
  try {
    const parsed = JSON.parse(rawText) as Partial<LocalDataSnapshot>;
    if (!parsed || !Array.isArray(parsed.alarms) || !Array.isArray(parsed.schedules) || !Array.isArray(parsed.notes)) {
      return null;
    }
    const alarms = parsed.alarms.filter(isValidAlarm).slice(0, 80);
    const schedules = parsed.schedules.filter(isValidSchedule).slice(0, 80);
    const notes = parsed.notes.filter(isValidNote).slice(0, 80);
    return {
      version: 2,
      alarms,
      schedules,
      notes,
      themeId: (parsed.themeId as ThemeId) || 'frost',
      defaultLeadMinutes:
        typeof parsed.defaultLeadMinutes === 'number' && Number.isFinite(parsed.defaultLeadMinutes)
          ? Math.min(180, Math.max(0, Math.round(parsed.defaultLeadMinutes)))
          : 15,
      autoBackupEnabled: Boolean(parsed.autoBackupEnabled),
      onDeviceOnly: typeof parsed.onDeviceOnly === 'boolean' ? parsed.onDeviceOnly : true,
      lastLocalSavedAt: Date.now(),
      lastCloudBackupAt:
        typeof parsed.lastCloudBackupAt === 'number' && Number.isFinite(parsed.lastCloudBackupAt)
          ? parsed.lastCloudBackupAt
          : null,
    };
  } catch {
    return null;
  }
}
