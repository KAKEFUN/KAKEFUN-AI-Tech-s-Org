export type ThemeId = 'frost' | 'midnight' | 'bamboo' | 'amber' | 'sakura';

export type AppTab = 'desktop' | 'alarms' | 'schedule' | 'entries';

export type NoteMode = 'sticky' | 'entry';

export type NoteColorTone = 'sun' | 'mint' | 'sky' | 'rose' | 'sand';

export type ScheduleCategory = 'meeting' | 'appointment' | 'personal' | 'focus';

export interface VoiceAlarm {
  id: string;
  ownerId: string;
  title: string;
  targetDate: string; // YYYY-MM-DD
  targetTime: string; // HH:mm
  leadMinutes: number; // 0 - 180
  enabled: boolean;
  sourceTranscript: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface ScheduleEvent {
  id: string;
  ownerId: string;
  title: string;
  date: string; // YYYY-MM-DD
  startTime: string; // HH:mm
  endTime: string; // HH:mm
  category: ScheduleCategory;
  location: string;
  reminderMinutes: number;
  notes: string;
  completed: boolean;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface SmartNote {
  id: string;
  ownerId: string;
  title: string;
  content: string;
  mode: NoteMode;
  colorTone: NoteColorTone;
  posX: number;
  posY: number;
  pinned: boolean;
  completed: boolean;
  checklist: string[];
  createdAtMs: number;
  updatedAtMs: number;
}

export interface ParsedVoiceResponse {
  intent: 'alarm' | 'schedule' | 'note' | 'multi';
  transcript: string;
  reply: string;
  alarms: Array<{
    title: string;
    targetDate: string;
    targetTime: string;
    leadMinutes: number;
  }>;
  schedules: Array<{
    title: string;
    date: string;
    startTime: string;
    endTime: string;
    category: ScheduleCategory;
    location: string;
    reminderMinutes: number;
    notes: string;
  }>;
  notes: Array<{
    title: string;
    content: string;
    mode: NoteMode;
    checklist: string[];
    colorTone: NoteColorTone;
  }>;
}

export interface ThemeMeta {
  id: ThemeId;
  name: string;
  subtitle: string;
  isDark: boolean;
  swatchBg: string;
  swatchSurface: string;
  swatchAccent: string;
}

export const THEMES: ThemeMeta[] = [
  {
    id: 'frost',
    name: '晨雾琉璃',
    subtitle: '清透冷白',
    isDark: false,
    swatchBg: '#F6F8FB',
    swatchSurface: '#FFFFFF',
    swatchAccent: '#2563EB',
  },
  {
    id: 'midnight',
    name: '静谧墨夜',
    subtitle: '深邃暗调',
    isDark: true,
    swatchBg: '#0B1018',
    swatchSurface: '#141B27',
    swatchAccent: '#38BDF8',
  },
  {
    id: 'bamboo',
    name: '竹影宣纸',
    subtitle: '温润松青',
    isDark: false,
    swatchBg: '#F4F2EC',
    swatchSurface: '#FCFBF8',
    swatchAccent: '#1E6F5C',
  },
  {
    id: 'amber',
    name: '落日琥珀',
    subtitle: '暖曜深焙',
    isDark: true,
    swatchBg: '#15110E',
    swatchSurface: '#211B17',
    swatchAccent: '#EA7B2A',
  },
  {
    id: 'sakura',
    name: '樱岚清岚',
    subtitle: '轻绯瓷白',
    isDark: false,
    swatchBg: '#FAF6F7',
    swatchSurface: '#FFFFFF',
    swatchAccent: '#BE3455',
  },
];

export const CATEGORY_LABELS: Record<ScheduleCategory, string> = {
  meeting: '会议',
  appointment: '约定',
  personal: '生活',
  focus: '专注',
};

export const NOTE_TONE_LABELS: Record<NoteColorTone, string> = {
  sun: '暖阳',
  mint: '青荷',
  sky: '晴空',
  rose: '绯樱',
  sand: '素笺',
};

export function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function formatLocalDate(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function formatLocalTime(d: Date): string {
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export function addDaysToDateStr(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  dt.setDate(dt.getDate() + days);
  return formatLocalDate(dt);
}

/**
 * Given targetDate (YYYY-MM-DD), targetTime (HH:mm), and leadMinutes,
 * returns the actual alarm trigger Date object and formatted HH:mm / date string.
 */
export function computeAlarmTrigger(
  targetDate: string,
  targetTime: string,
  leadMinutes: number,
): { triggerDate: Date; triggerTimeStr: string; triggerDateStr: string; targetDateObj: Date } {
  const [y, m, d] = targetDate.split('-').map(Number);
  const [hh, mm] = targetTime.split(':').map(Number);
  const targetDateObj = new Date(y || 2026, (m || 1) - 1, d || 1, hh || 0, mm || 0, 0, 0);
  const triggerDate = new Date(targetDateObj.getTime() - Math.max(0, leadMinutes) * 60_000);
  return {
    triggerDate,
    triggerTimeStr: formatLocalTime(triggerDate),
    triggerDateStr: formatLocalDate(triggerDate),
    targetDateObj,
  };
}

export function formatChineseDateLabel(dateStr: string): string {
  const today = formatLocalDate(new Date());
  const tomorrow = addDaysToDateStr(today, 1);
  const dayAfter = addDaysToDateStr(today, 2);
  const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y || 2026, (m || 1) - 1, d || 1);
  const wd = weekdays[dt.getDay()];

  if (dateStr === today) return `今天 · ${m}月${d}日 ${wd}`;
  if (dateStr === tomorrow) return `明天 · ${m}月${d}日 ${wd}`;
  if (dateStr === dayAfter) return `后天 · ${m}月${d}日 ${wd}`;
  return `${m}月${d}日 ${wd}`;
}

export function formatCountdown(triggerDate: Date, now: Date): string {
  const diffMs = triggerDate.getTime() - now.getTime();
  if (diffMs <= 0) return '已到时间';
  const totalMin = Math.ceil(diffMs / 60_000);
  if (totalMin < 60) return `${totalMin} 分钟后响铃`;
  const hours = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  if (hours < 24) {
    return mins > 0 ? `${hours} 小时 ${mins} 分钟后` : `${hours} 小时后`;
  }
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours > 0 ? `${days} 天 ${remHours} 小时后` : `${days} 天后`;
}
