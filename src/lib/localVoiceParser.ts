import {
  addDaysToDateStr,
  formatLocalDate,
  formatLocalTime,
  NoteColorTone,
  pad2,
  ParsedVoiceResponse,
  ScheduleCategory,
} from '../types';

const CN_NUM_MAP: Record<string, number> = {
  零: 0,
  〇: 0,
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
  十: 10,
  十一: 11,
  十二: 12,
  日: 0,
  天: 0,
};

function parseChineseOrDigit(token: string): number | null {
  const t = token.trim();
  if (!t) return null;
  if (/^\d+$/.test(t)) return Number(t);
  if (t in CN_NUM_MAP) return CN_NUM_MAP[t];
  if (t.startsWith('十') && t.length === 2 && t[1] in CN_NUM_MAP) {
    return 10 + CN_NUM_MAP[t[1]];
  }
  if (t.endsWith('十') && t.length === 2 && t[0] in CN_NUM_MAP) {
    return CN_NUM_MAP[t[0]] * 10;
  }
  if (t.length === 3 && t[1] === '十' && t[0] in CN_NUM_MAP && t[2] in CN_NUM_MAP) {
    return CN_NUM_MAP[t[0]] * 10 + CN_NUM_MAP[t[2]];
  }
  return null;
}

function resolveCategory(text: string): ScheduleCategory {
  if (/会议|开会|例会|评审|讨论|站会|同步/.test(text)) return 'meeting';
  if (/约定|见面|聚餐|吃饭|喝咖啡|约会|拜访|客户|面试|看医生|体检/.test(text)) return 'appointment';
  if (/学习|写作|读书|专注|复习|练琴|代码|整理/.test(text)) return 'focus';
  return 'personal';
}

function resolveNoteTone(text: string): NoteColorTone {
  if (/买|超市|快递|菜|牛奶|咖啡|水果|家务/.test(text)) return 'mint';
  if (/工作|项目|代码|方案|设计|文档|汇报/.test(text)) return 'sky';
  if (/妈妈|爸爸|家人|生日|礼物|朋友|纪念/.test(text)) return 'rose';
  if (/随笔|日记|想法|感悟/.test(text)) return 'sand';
  return 'sun';
}

/**
 * Full on-device Chinese natural-language planner (runs 100% locally on Android CPU, zero server required).
 * Handles:
 * - Countdown alarms: "20分钟后提醒我关火", "半小时后叫我", "2小时后开会"
 * - Same-day & future alarms/schedules: "下午两点有个会议", "下周三上午6点有约定", "12月25日上午9点半体检"
 * - Lead time overrides: "提前半小时", "提前20分钟", "准点提醒"
 * - Casual speech -> Desktop sticky notes OR structured multi-item checklists
 */
export function parseVoiceOnDevice(text: string, defaultLeadMinutes: number): ParsedVoiceResponse {
  const cleaned = text.trim();
  const now = new Date();
  const todayStr = formatLocalDate(now);

  // 0. Check explicit lead time overrides
  let leadMinutes = defaultLeadMinutes;
  if (/准点|不用提前|不提前/.test(cleaned)) {
    leadMinutes = 0;
  } else {
    const leadMatch = cleaned.match(
      /提前\s*(半小时|([0-9]{1,3}|[一二两三四五六七八九十]{1,3})\s*(?:分钟|分|小时|个小时))/,
    );
    if (leadMatch) {
      if (leadMatch[1] === '半小时') {
        leadMinutes = 30;
      } else if (leadMatch[2]) {
        const val = parseChineseOrDigit(leadMatch[2]);
        if (val !== null) {
          leadMinutes = leadMatch[1].includes('小时') ? Math.min(180, val * 60) : Math.min(180, val);
        }
      }
    }
  }

  // 1. Check relative countdown alarm ("20分钟后提醒我...", "半小时后...", "2小时后...")
  const countdownMatch = cleaned.match(
    /(半小时|([0-9]{1,3}|[一二两三四五六七八九十]{1,3})\s*(?:分钟|分|小时|个小时))\s*(?:之后|以后|后)/,
  );
  if (countdownMatch) {
    let deltaMins = 30;
    if (countdownMatch[1] !== '半小时' && countdownMatch[2]) {
      const n = parseChineseOrDigit(countdownMatch[2]) ?? 15;
      deltaMins = countdownMatch[1].includes('小时') ? n * 60 : n;
    }
    const targetDt = new Date(now.getTime() + Math.max(1, deltaMins) * 60_000);
    const targetDate = formatLocalDate(targetDt);
    const targetTime = formatLocalTime(targetDt);
    const rawTitle = cleaned
      .replace(countdownMatch[0], '')
      .replace(/^[，,。\s]*(?:提醒我|叫我|闹钟|要|去)?/, '')
      .replace(/[。！!，,]+$/, '')
      .trim();
    const title = rawTitle.slice(0, 32) || '倒计时提醒';
    // Countdown alarms trigger on the exact computed time unless user explicitly specified a lead time
    const effectiveLead = cleaned.includes('提前') ? leadMinutes : 0;

    return {
      intent: 'alarm',
      transcript: cleaned,
      reply: `本机已规划 ${targetTime}「${title}」闹钟（${deltaMins} 分钟后响铃）。`,
      alarms: [{ title, targetDate, targetTime, leadMinutes: effectiveLead }],
      schedules: [],
      notes: [],
    };
  }

  // 2. Parse explicit or relative calendar date
  let targetDate = todayStr;
  let hasExplicitFutureDate = false;
  let matchedDateToken = '';

  const explicitMonthDay = cleaned.match(/([0-9]{1,2}|[一二三四五六七八九十]{1,2})\s*月\s*([0-9]{1,2}|[一二三四五六七八九十]{1,3})\s*[日号]/);
  const daysLaterMatch = cleaned.match(/([0-9]{1,2}|[一二两三四五六七八九十]{1,2})\s*天(?:之后|以后|后)/);
  const nextNextWeekMatch = cleaned.match(/下下周([一二三四五六日天])/);
  const nextWeekMatch = cleaned.match(/下(?:个)?(?:周|星期)([一二三四五六日天])/);
  const thisWeekMatch = cleaned.match(/(?:本周|这周|周|星期)([一二三四五六日天])/);

  if (explicitMonthDay) {
    const m = parseChineseOrDigit(explicitMonthDay[1]);
    const d = parseChineseOrDigit(explicitMonthDay[2]);
    if (m && d && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      let y = now.getFullYear();
      const candidate = new Date(y, m - 1, d);
      if (candidate.getTime() < new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) {
        y += 1;
      }
      targetDate = `${y}-${pad2(m)}-${pad2(d)}`;
      hasExplicitFutureDate = targetDate !== todayStr;
      matchedDateToken = explicitMonthDay[0];
    }
  } else if (cleaned.includes('大后天')) {
    targetDate = addDaysToDateStr(todayStr, 3);
    hasExplicitFutureDate = true;
    matchedDateToken = '大后天';
  } else if (cleaned.includes('后天')) {
    targetDate = addDaysToDateStr(todayStr, 2);
    hasExplicitFutureDate = true;
    matchedDateToken = '后天';
  } else if (cleaned.includes('明天') || cleaned.includes('明早') || cleaned.includes('明晚')) {
    targetDate = addDaysToDateStr(todayStr, 1);
    hasExplicitFutureDate = true;
    matchedDateToken = cleaned.includes('明天') ? '明天' : cleaned.includes('明早') ? '明早' : '明晚';
  } else if (daysLaterMatch) {
    const d = parseChineseOrDigit(daysLaterMatch[1]) ?? 1;
    targetDate = addDaysToDateStr(todayStr, Math.min(365, Math.max(1, d)));
    hasExplicitFutureDate = true;
    matchedDateToken = daysLaterMatch[0];
  } else if (nextNextWeekMatch) {
    const wd = CN_NUM_MAP[nextNextWeekMatch[1]] ?? 1;
    const todayWd = now.getDay();
    const daysUntilNextMonday = ((8 - todayWd) % 7) || 7;
    const offsetFromMonday = wd === 0 ? 6 : wd - 1;
    targetDate = addDaysToDateStr(todayStr, daysUntilNextMonday + 7 + offsetFromMonday);
    hasExplicitFutureDate = true;
    matchedDateToken = nextNextWeekMatch[0];
  } else if (nextWeekMatch) {
    const wd = CN_NUM_MAP[nextWeekMatch[1]] ?? 1;
    const todayWd = now.getDay();
    const daysUntilNextMonday = ((8 - todayWd) % 7) || 7;
    const offsetFromMonday = wd === 0 ? 6 : wd - 1;
    targetDate = addDaysToDateStr(todayStr, daysUntilNextMonday + offsetFromMonday);
    hasExplicitFutureDate = true;
    matchedDateToken = nextWeekMatch[0];
  } else if (thisWeekMatch) {
    const wd = CN_NUM_MAP[thisWeekMatch[1]] ?? 1;
    const todayWd = now.getDay();
    let delta = wd - todayWd;
    if (delta < 0) delta += 7;
    targetDate = addDaysToDateStr(todayStr, delta);
    if (delta > 0) hasExplicitFutureDate = true;
    matchedDateToken = thisWeekMatch[0];
  }

  // 3. Parse clock time ("下午两点", "上午6点半", "14:30", "明早7点")
  const timeRegex =
    /(凌晨|早上|早晨|明早|上午|中午|下午|傍晚|晚上|明晚)?\s*([0-9]{1,2}|[一二两三四五六七八九十]{1,3})\s*(?:点|时|:|：)\s*(半|一刻|三刻|[0-9]{1,2}|[一二三四五六七八九十]{1,3})?\s*(?:分|整)?/;
  const timeMatch = cleaned.match(timeRegex);

  if (timeMatch) {
    const period = timeMatch[1] || '';
    let hour = parseChineseOrDigit(timeMatch[2]) ?? 9;
    let minute = 0;
    if (timeMatch[3]) {
      if (timeMatch[3] === '半') minute = 30;
      else if (timeMatch[3] === '一刻') minute = 15;
      else if (timeMatch[3] === '三刻') minute = 45;
      else minute = parseChineseOrDigit(timeMatch[3]) ?? 0;
    }

    if ((period === '下午' || period === '傍晚' || period === '晚上' || period === '明晚') && hour < 12) {
      hour += 12;
    } else if (period === '中午' && hour < 11) {
      hour += 12;
    } else if (period === '凌晨' && hour === 12) {
      hour = 0;
    }
    hour = Math.max(0, Math.min(23, hour));
    minute = Math.max(0, Math.min(59, minute));

    const startTime = `${pad2(hour)}:${pad2(minute)}`;
    const endHour = hour >= 23 ? 23 : hour + 1;
    const endMin = hour >= 23 ? 59 : minute;
    const endTime = `${pad2(endHour)}:${pad2(endMin)}`;

    // Extract clean location if "在XX" appears
    let location = '';
    const locMatch = cleaned.match(/在([\u4e00-\u9fa5A-Za-z0-9]{2,14})(?:开会|见面|吃饭|聚餐|约定|上课|办公|有)?/);
    if (locMatch && !/^(今天|明天|后天|上午|下午|晚上)/.test(locMatch[1])) {
      location = locMatch[1];
    }

    let strippedTitle = cleaned;
    if (matchedDateToken) strippedTitle = strippedTitle.replace(matchedDateToken, '');
    strippedTitle = strippedTitle
      .replace(/今天|今日|准点|不用提前|不提前/g, '')
      .replace(timeRegex, '')
      .replace(/提前\s*(?:半小时|(?:[0-9]{1,3}|[一二两三四五六七八九十]{1,3})\s*(?:分钟|分|小时|个小时))/g, '')
      .replace(/^[有个去要提醒我叫我设个定个安排，。,\s]+/, '')
      .replace(/[。！!，,]+$/, '')
      .trim();

    const title =
      strippedTitle.slice(0, 32) ||
      (cleaned.includes('会议') ? '会议提醒' : cleaned.includes('约定') ? '重要约定' : '定时提醒');
    const category = resolveCategory(cleaned);

    const isMeetingOrSchedule = hasExplicitFutureDate || /约定|日程|会议|开会|见面|评审|预约|聚餐|体检/.test(cleaned);
    const shouldCreateAlarm = !hasExplicitFutureDate || /闹钟|提醒|会议|开会|起床|吃药|叫我/.test(cleaned);

    const alarms = shouldCreateAlarm
      ? [{ title, targetDate, targetTime: startTime, leadMinutes }]
      : [];
    const schedules = isMeetingOrSchedule
      ? [
          {
            title,
            date: targetDate,
            startTime,
            endTime,
            category,
            location,
            reminderMinutes: leadMinutes,
            notes: `语音记录：“${cleaned}”`,
          },
        ]
      : [];

    const summaryParts: string[] = [];
    if (alarms.length > 0) {
      summaryParts.push(
        `闹钟 ${startTime}${leadMinutes > 0 ? `（提前 ${leadMinutes} 分钟响铃）` : '（准点响铃）'}`,
      );
    }
    if (schedules.length > 0) {
      summaryParts.push(`日程 ${targetDate} ${startTime}`);
    }

    return {
      intent: alarms.length > 0 && schedules.length > 0 ? 'multi' : alarms.length > 0 ? 'alarm' : 'schedule',
      transcript: cleaned,
      reply: `本机已自动规划「${title}」：${summaryParts.join('，并同步至')}。`,
      alarms,
      schedules,
      notes: [],
    };
  }

  // 4. Casual speech -> Sticky note on desktop OR structured checklist entry
  const parts = cleaned
    .split(/[，,、；;。\n]+|(?:\s*(?:还有|以及|并且|顺便|另外|和)\s*)/)
    .map((s) =>
      s
        .replace(/^(顺手|记得|帮我|请帮我|贴个桌面便签|贴到桌面|贴在桌面|记一下|记个条目|记录一下|备忘)/, '')
        .replace(/(贴个桌面便签|贴到桌面|贴在桌面|放桌面|记成条目|存成条目)$/, '')
        .trim(),
    )
    .filter((s) => s.length >= 2);

  const explicitlyEntry = /条目|清单|列表|归档/.test(cleaned) && !/贴.*桌面|桌面便签/.test(cleaned);
  const wantsSticky = /桌面|便签|贴/.test(cleaned) || (!explicitlyEntry && parts.length <= 2);
  const checklist = parts.length >= 2 ? parts.slice(0, 15) : [];
  const colorTone = resolveNoteTone(cleaned);

  return {
    intent: 'note',
    transcript: cleaned,
    reply: wantsSticky
      ? '本机已整理为桌面便签，已直接贴在您的桌面墙。'
      : `本机已整理为备忘条目（提取 ${checklist.length} 项清单）。`,
    alarms: [],
    schedules: [],
    notes: [
      {
        title: (parts[0] || cleaned).slice(0, 22) || '随手便签',
        content: cleaned,
        mode: wantsSticky ? 'sticky' : 'entry',
        checklist,
        colorTone,
      },
    ],
  };
}

// Backward-compatible alias
export const parseVoiceOffline = parseVoiceOnDevice;
