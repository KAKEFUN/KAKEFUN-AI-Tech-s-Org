import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  addDaysToDateStr,
  formatLocalDate,
  NoteColorTone,
  NoteMode,
  ScheduleCategory,
  ScheduleEvent,
  SmartNote,
  ThemeId,
  VoiceAlarm,
} from '../types';

const VALID_THEMES: ThemeId[] = ['frost', 'midnight', 'bamboo', 'amber', 'sakura'];
const VALID_CATEGORIES: ScheduleCategory[] = ['meeting', 'appointment', 'personal', 'focus'];
const VALID_MODES: NoteMode[] = ['sticky', 'entry'];
const VALID_TONES: NoteColorTone[] = ['sun', 'mint', 'sky', 'rose', 'sand'];

const DATE_RE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const TIME_RE = /^[0-9]{2}:[0-9]{2}$/;
const ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

// Safe document ID matching ^[a-zA-Z0-9_\-]+$ (max 128 chars)
export function generateSafeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  const ts = Date.now().toString(36);
  return `${prefix}_${ts}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
}

function sanitizeDocId(rawId: string, prefix: string): string {
  const cleaned = String(rawId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
  return ID_RE.test(cleaned) ? cleaned : generateSafeId(prefix);
}

function clampString(val: string, maxLen: number, fallback = ''): string {
  const trimmed = (val ?? '').trim();
  const s = trimmed || fallback;
  return s.slice(0, maxLen);
}

function clampNumber(val: number, min: number, max: number, fallback: number): number {
  if (typeof val !== 'number' || Number.isNaN(val)) return fallback;
  return Math.min(max, Math.max(min, Math.round(val)));
}

function sanitizeDate(val: string): string {
  return DATE_RE.test(val) ? val : formatLocalDate(new Date());
}

function sanitizeTime(val: string, fallback = '09:00'): string {
  return TIME_RE.test(val) ? val : fallback;
}

function sanitizeChecklist(items: string[]): string[] {
  if (!Array.isArray(items)) return [];
  return items
    .map((item) => clampString(String(item ?? ''), 200))
    .filter((item) => item.length > 0)
    .slice(0, 15);
}

function tsToMs(value: unknown): number {
  if (value instanceof Timestamp) return value.toMillis();
  if (typeof value === 'number') return value;
  return Date.now();
}

// ============================================================================
// Optional Firebase Cloud Backup & Restore (One-Time Reads/Writes, Local-First)
// ============================================================================
export async function ensureUserProfile(
  uid: string,
  displayName: string,
  themeId: ThemeId,
  defaultLeadMinutes: number,
): Promise<void> {
  const userPath = `users/${uid}`;
  const ref = doc(db, 'users', uid);
  const safeTheme: ThemeId = VALID_THEMES.includes(themeId) ? themeId : 'frost';
  const safeLead = clampNumber(defaultLeadMinutes, 0, 180, 15);
  const safeName = clampString(displayName, 120, '灵动纪用户');

  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, {
        displayName: safeName,
        themeId: safeTheme,
        defaultLeadMinutes: safeLead,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        uid,
        displayName: safeName,
        themeId: safeTheme,
        defaultLeadMinutes: safeLead,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, userPath);
  }
}

export interface BackupSummary {
  alarmCount: number;
  scheduleCount: number;
  noteCount: number;
  backedUpAt: number;
}

/**
 * Backs up local-first alarms, schedules, notes, and preferences to Firebase Firestore.
 * Strictly follows firestore.rules: Master Gate parent doc, exact allowed keys, immutable createdAt on update.
 */
export async function backupLocalDataToFirebase(
  uid: string,
  displayName: string,
  payload: {
    alarms: VoiceAlarm[];
    schedules: ScheduleEvent[];
    notes: SmartNote[];
    themeId: ThemeId;
    defaultLeadMinutes: number;
  },
): Promise<BackupSummary> {
  // 1. Ensure parent /users/{uid} exists (Master Gate) & update preferences
  await ensureUserProfile(uid, displayName, payload.themeId, payload.defaultLeadMinutes);

  // 2. Sync Alarms
  const alarmsColPath = `users/${uid}/alarms`;
  let existingAlarmIds = new Set<string>();
  try {
    const existingSnap = await getDocs(
      query(collection(db, alarmsColPath), where('ownerId', '==', uid), limit(80)),
    );
    existingAlarmIds = new Set(existingSnap.docs.map((d) => d.id));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, alarmsColPath);
  }

  const localAlarmIds = new Set<string>();
  const boundedAlarms = payload.alarms.slice(0, 60);
  for (const alm of boundedAlarms) {
    const safeId = sanitizeDocId(alm.id, 'alm');
    localAlarmIds.add(safeId);
    const docPath = `${alarmsColPath}/${safeId}`;
    const ref = doc(db, alarmsColPath, safeId);
    try {
      if (existingAlarmIds.has(safeId)) {
        await updateDoc(ref, {
          title: clampString(alm.title, 160, '语音闹钟'),
          targetDate: sanitizeDate(alm.targetDate),
          targetTime: sanitizeTime(alm.targetTime),
          leadMinutes: clampNumber(alm.leadMinutes, 0, 180, 15),
          enabled: Boolean(alm.enabled),
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(ref, {
          ownerId: uid,
          title: clampString(alm.title, 160, '语音闹钟'),
          targetDate: sanitizeDate(alm.targetDate),
          targetTime: sanitizeTime(alm.targetTime),
          leadMinutes: clampNumber(alm.leadMinutes, 0, 180, 15),
          enabled: Boolean(alm.enabled),
          sourceTranscript: clampString(alm.sourceTranscript, 500),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, docPath);
    }
  }
  for (const staleId of existingAlarmIds) {
    if (!localAlarmIds.has(staleId)) {
      try {
        await deleteDoc(doc(db, alarmsColPath, staleId));
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `${alarmsColPath}/${staleId}`);
      }
    }
  }

  // 3. Sync Schedules
  const schedulesColPath = `users/${uid}/schedules`;
  let existingScheduleIds = new Set<string>();
  try {
    const existingSnap = await getDocs(
      query(collection(db, schedulesColPath), where('ownerId', '==', uid), limit(80)),
    );
    existingScheduleIds = new Set(existingSnap.docs.map((d) => d.id));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, schedulesColPath);
  }

  const localScheduleIds = new Set<string>();
  const boundedSchedules = payload.schedules.slice(0, 60);
  for (const sch of boundedSchedules) {
    const safeId = sanitizeDocId(sch.id, 'sch');
    localScheduleIds.add(safeId);
    const docPath = `${schedulesColPath}/${safeId}`;
    const ref = doc(db, schedulesColPath, safeId);
    const safeCategory: ScheduleCategory = VALID_CATEGORIES.includes(sch.category) ? sch.category : 'appointment';
    try {
      if (existingScheduleIds.has(safeId)) {
        await updateDoc(ref, {
          title: clampString(sch.title, 160, '日程安排'),
          date: sanitizeDate(sch.date),
          startTime: sanitizeTime(sch.startTime),
          endTime: sanitizeTime(sch.endTime, '10:00'),
          category: safeCategory,
          location: clampString(sch.location, 160),
          reminderMinutes: clampNumber(sch.reminderMinutes, 0, 180, 15),
          notes: clampString(sch.notes, 600),
          completed: Boolean(sch.completed),
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(ref, {
          ownerId: uid,
          title: clampString(sch.title, 160, '日程安排'),
          date: sanitizeDate(sch.date),
          startTime: sanitizeTime(sch.startTime),
          endTime: sanitizeTime(sch.endTime, '10:00'),
          category: safeCategory,
          location: clampString(sch.location, 160),
          reminderMinutes: clampNumber(sch.reminderMinutes, 0, 180, 15),
          notes: clampString(sch.notes, 600),
          completed: Boolean(sch.completed),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, docPath);
    }
  }
  for (const staleId of existingScheduleIds) {
    if (!localScheduleIds.has(staleId)) {
      try {
        await deleteDoc(doc(db, schedulesColPath, staleId));
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `${schedulesColPath}/${staleId}`);
      }
    }
  }

  // 4. Sync Notes
  const notesColPath = `users/${uid}/notes`;
  let existingNoteIds = new Set<string>();
  try {
    const existingSnap = await getDocs(
      query(collection(db, notesColPath), where('ownerId', '==', uid), limit(80)),
    );
    existingNoteIds = new Set(existingSnap.docs.map((d) => d.id));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, notesColPath);
  }

  const localNoteIds = new Set<string>();
  const boundedNotes = payload.notes.slice(0, 60);
  for (const nt of boundedNotes) {
    const safeId = sanitizeDocId(nt.id, 'not');
    localNoteIds.add(safeId);
    const docPath = `${notesColPath}/${safeId}`;
    const ref = doc(db, notesColPath, safeId);
    const safeMode: NoteMode = VALID_MODES.includes(nt.mode) ? nt.mode : 'sticky';
    const safeTone: NoteColorTone = VALID_TONES.includes(nt.colorTone) ? nt.colorTone : 'sun';
    try {
      if (existingNoteIds.has(safeId)) {
        await updateDoc(ref, {
          title: clampString(nt.title, 120, '语音便签'),
          content: clampString(nt.content, 2000),
          mode: safeMode,
          colorTone: safeTone,
          posX: clampNumber(nt.posX, 0, 5000, 48),
          posY: clampNumber(nt.posY, 0, 5000, 48),
          pinned: Boolean(nt.pinned),
          completed: Boolean(nt.completed),
          checklist: sanitizeChecklist(nt.checklist),
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(ref, {
          ownerId: uid,
          title: clampString(nt.title, 120, '语音便签'),
          content: clampString(nt.content, 2000),
          mode: safeMode,
          colorTone: safeTone,
          posX: clampNumber(nt.posX, 0, 5000, 48),
          posY: clampNumber(nt.posY, 0, 5000, 48),
          pinned: Boolean(nt.pinned),
          completed: Boolean(nt.completed),
          checklist: sanitizeChecklist(nt.checklist),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, docPath);
    }
  }
  for (const staleId of existingNoteIds) {
    if (!localNoteIds.has(staleId)) {
      try {
        await deleteDoc(doc(db, notesColPath, staleId));
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `${notesColPath}/${staleId}`);
      }
    }
  }

  return {
    alarmCount: boundedAlarms.length,
    scheduleCount: boundedSchedules.length,
    noteCount: boundedNotes.length,
    backedUpAt: Date.now(),
  };
}

export interface CloudRestorePayload {
  alarms: VoiceAlarm[];
  schedules: ScheduleEvent[];
  notes: SmartNote[];
  themeId: ThemeId | null;
  defaultLeadMinutes: number | null;
}

/**
 * Fetches cloud backup snapshot from Firebase Firestore on demand (one-time getDoc/getDocs).
 */
export async function restoreDataFromFirebase(uid: string): Promise<CloudRestorePayload> {
  let themeId: ThemeId | null = null;
  let defaultLeadMinutes: number | null = null;

  try {
    const profileSnap = await getDoc(doc(db, 'users', uid));
    if (profileSnap.exists()) {
      const data = profileSnap.data();
      if (VALID_THEMES.includes(data.themeId)) themeId = data.themeId as ThemeId;
      if (typeof data.defaultLeadMinutes === 'number') {
        defaultLeadMinutes = clampNumber(data.defaultLeadMinutes, 0, 180, 15);
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `users/${uid}`);
  }

  const alarmsPath = `users/${uid}/alarms`;
  let alarms: VoiceAlarm[] = [];
  try {
    const snap = await getDocs(query(collection(db, alarmsPath), where('ownerId', '==', uid), limit(80)));
    alarms = snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        ownerId: String(data.ownerId ?? uid),
        title: String(data.title ?? '提醒'),
        targetDate: sanitizeDate(String(data.targetDate ?? '')),
        targetTime: sanitizeTime(String(data.targetTime ?? '09:00')),
        leadMinutes: clampNumber(Number(data.leadMinutes), 0, 180, 15),
        enabled: Boolean(data.enabled),
        sourceTranscript: String(data.sourceTranscript ?? ''),
        createdAtMs: tsToMs(data.createdAt),
        updatedAtMs: tsToMs(data.updatedAt),
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, alarmsPath);
  }

  const schedulesPath = `users/${uid}/schedules`;
  let schedules: ScheduleEvent[] = [];
  try {
    const snap = await getDocs(query(collection(db, schedulesPath), where('ownerId', '==', uid), limit(80)));
    schedules = snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        ownerId: String(data.ownerId ?? uid),
        title: String(data.title ?? '日程安排'),
        date: sanitizeDate(String(data.date ?? '')),
        startTime: sanitizeTime(String(data.startTime ?? '09:00')),
        endTime: sanitizeTime(String(data.endTime ?? '10:00'), '10:00'),
        category: VALID_CATEGORIES.includes(data.category) ? (data.category as ScheduleCategory) : 'appointment',
        location: String(data.location ?? ''),
        reminderMinutes: clampNumber(Number(data.reminderMinutes), 0, 180, 15),
        notes: String(data.notes ?? ''),
        completed: Boolean(data.completed),
        createdAtMs: tsToMs(data.createdAt),
        updatedAtMs: tsToMs(data.updatedAt),
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, schedulesPath);
  }

  const notesPath = `users/${uid}/notes`;
  let notes: SmartNote[] = [];
  try {
    const snap = await getDocs(query(collection(db, notesPath), where('ownerId', '==', uid), limit(80)));
    notes = snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        ownerId: String(data.ownerId ?? uid),
        title: String(data.title ?? '随手记'),
        content: String(data.content ?? ''),
        mode: VALID_MODES.includes(data.mode) ? (data.mode as NoteMode) : 'sticky',
        colorTone: VALID_TONES.includes(data.colorTone) ? (data.colorTone as NoteColorTone) : 'sun',
        posX: clampNumber(Number(data.posX), 0, 5000, 40),
        posY: clampNumber(Number(data.posY), 0, 5000, 40),
        pinned: Boolean(data.pinned),
        completed: Boolean(data.completed),
        checklist: sanitizeChecklist(Array.isArray(data.checklist) ? data.checklist : []),
        createdAtMs: tsToMs(data.createdAt),
        updatedAtMs: tsToMs(data.updatedAt),
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, notesPath);
  }

  alarms.sort((a, b) => `${a.targetDate} ${a.targetTime}`.localeCompare(`${b.targetDate} ${b.targetTime}`));
  schedules.sort((a, b) => `${a.date} ${a.startTime}`.localeCompare(`${b.date} ${b.startTime}`));
  notes.sort((a, b) => b.updatedAtMs - a.updatedAtMs);

  return { alarms, schedules, notes, themeId, defaultLeadMinutes };
}

// ============================================================================
// Initial Seed Data for First-Run Local Storage
// ============================================================================
function getNextWednesdayDate(): string {
  const now = new Date();
  const day = now.getDay();
  const daysUntilNextMonday = ((8 - day) % 7) || 7;
  return addDaysToDateStr(formatLocalDate(now), daysUntilNextMonday + 2);
}

export function getSeedLocalData(): {
  alarms: VoiceAlarm[];
  schedules: ScheduleEvent[];
  notes: SmartNote[];
} {
  const today = formatLocalDate(new Date());
  const nextWed = getNextWednesdayDate();
  const nowMs = Date.now();

  return {
    alarms: [
      {
        id: 'alm_seed_meeting',
        ownerId: 'local',
        title: '下午产品评审会议',
        targetDate: today,
        targetTime: '14:00',
        leadMinutes: 15,
        enabled: true,
        sourceTranscript: '下午两点有个会议',
        createdAtMs: nowMs - 3600_000,
        updatedAtMs: nowMs - 3600_000,
      },
    ],
    schedules: [
      {
        id: 'sch_seed_meeting',
        ownerId: 'local',
        title: '下午产品评审会议',
        date: today,
        startTime: '14:00',
        endTime: '15:00',
        category: 'meeting',
        location: '三楼玻璃会议室',
        reminderMinutes: 15,
        notes: '通过灵动球语音自动同步',
        completed: false,
        createdAtMs: nowMs - 3600_000,
        updatedAtMs: nowMs - 3600_000,
      },
      {
        id: 'sch_seed_nextwed',
        ownerId: 'local',
        title: '晨跑与早餐约定',
        date: nextWed,
        startTime: '06:00',
        endTime: '07:00',
        category: 'appointment',
        location: '滨江公园东门',
        reminderMinutes: 20,
        notes: '语音指令：“下周三上午6点有约定”',
        completed: false,
        createdAtMs: nowMs - 1800_000,
        updatedAtMs: nowMs - 1800_000,
      },
    ],
    notes: [
      {
        id: 'not_seed_sticky1',
        ownerId: 'local',
        title: '灵动球使用灵感',
        content: '所有数据优先保存在本机设备，离线也能流畅记录；点击右上角可按需备份到 Firebase 或导出本地文件。',
        mode: 'sticky',
        colorTone: 'sun',
        posX: 36,
        posY: 36,
        pinned: true,
        completed: false,
        checklist: [],
        createdAtMs: nowMs - 7200_000,
        updatedAtMs: nowMs - 7200_000,
      },
      {
        id: 'not_seed_sticky2',
        ownerId: 'local',
        title: '下班顺路采购',
        content: '回家前经过超市记得带几样常备食材。',
        mode: 'sticky',
        colorTone: 'mint',
        posX: 344,
        posY: 64,
        pinned: true,
        completed: false,
        checklist: ['鲜牛奶 1L', '中度烘焙咖啡豆', '无糖气泡水'],
        createdAtMs: nowMs - 5400_000,
        updatedAtMs: nowMs - 5400_000,
      },
      {
        id: 'not_seed_entry1',
        ownerId: 'local',
        title: '本周待跟进条目',
        content: '日常语音整理出的三件小事，完成后可以直接勾选归档。',
        mode: 'entry',
        colorTone: 'sky',
        posX: 60,
        posY: 280,
        pinned: false,
        completed: false,
        checklist: ['给妈妈回电话确认周末聚餐', '整理 Q4 设计稿归档链接', '预约牙科例行洗牙'],
        createdAtMs: nowMs - 2400_000,
        updatedAtMs: nowMs - 2400_000,
      },
    ],
  };
}
