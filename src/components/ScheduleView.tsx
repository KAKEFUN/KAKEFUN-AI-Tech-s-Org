import React, { useMemo, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, MapPin, Plus, Trash2 } from 'lucide-react';
import {
  CATEGORY_LABELS,
  formatChineseDateLabel,
  formatLocalDate,
  pad2,
  ScheduleCategory,
  ScheduleEvent,
} from '../types';

interface ScheduleViewProps {
  schedules: ScheduleEvent[];
  onCreateSchedule: (input: {
    title: string;
    date: string;
    startTime: string;
    endTime: string;
    category: ScheduleCategory;
    location: string;
    reminderMinutes: number;
    notes: string;
  }) => Promise<void>;
  onUpdateSchedule: (
    id: string,
    patch: Partial<
      Pick<
        ScheduleEvent,
        'title' | 'date' | 'startTime' | 'endTime' | 'category' | 'location' | 'reminderMinutes' | 'notes' | 'completed'
      >
    >,
  ) => Promise<void>;
  onDeleteSchedule: (id: string) => Promise<void>;
}

const WEEKDAY_HEADERS = ['一', '二', '三', '四', '五', '六', '日'];
const CATEGORIES: ScheduleCategory[] = ['meeting', 'appointment', 'personal', 'focus'];

export const ScheduleView: React.FC<ScheduleViewProps> = ({
  schedules,
  onCreateSchedule,
  onUpdateSchedule,
  onDeleteSchedule,
}) => {
  const todayStr = formatLocalDate(new Date());
  const [selectedDate, setSelectedDate] = useState<string>(todayStr);
  const [viewMode, setViewMode] = useState<'day' | 'upcoming'>('upcoming');
  const [cursorMonth, setCursorMonth] = useState<{ year: number; month: number }>(() => {
    const d = new Date();
    return { year: d.getFullYear(), month: d.getMonth() };
  });

  const [composerOpen, setComposerOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [date, setDate] = useState(selectedDate);
  const [startTime, setStartTime] = useState('06:00');
  const [endTime, setEndTime] = useState('07:00');
  const [category, setCategory] = useState<ScheduleCategory>('appointment');
  const [location, setLocation] = useState('');
  const [reminderMinutes, setReminderMinutes] = useState(15);
  const [notes, setNotes] = useState('');

  const datesWithEvents = useMemo(() => {
    const map = new Map<string, number>();
    for (const s of schedules) {
      map.set(s.date, (map.get(s.date) ?? 0) + 1);
    }
    return map;
  }, [schedules]);

  const calendarDays = useMemo(() => {
    const { year, month } = cursorMonth;
    const firstDay = new Date(year, month, 1);
    const startOffset = (firstDay.getDay() + 6) % 7; // Monday = 0
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const cells: Array<{ dateStr: string | null; dayNum: number | null }> = [];
    for (let i = 0; i < startOffset; i++) {
      cells.push({ dateStr: null, dayNum: null });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      cells.push({
        dateStr: `${year}-${pad2(month + 1)}-${pad2(d)}`,
        dayNum: d,
      });
    }
    return cells;
  }, [cursorMonth]);

  const visibleEvents = useMemo(() => {
    if (viewMode === 'day') {
      return schedules.filter((s) => s.date === selectedDate);
    }
    return schedules.filter((s) => s.date >= todayStr);
  }, [schedules, viewMode, selectedDate, todayStr]);

  const shiftMonth = (delta: number) => {
    setCursorMonth((prev) => {
      const dt = new Date(prev.year, prev.month + delta, 1);
      return { year: dt.getFullYear(), month: dt.getMonth() };
    });
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    await onCreateSchedule({
      title: title.trim(),
      date,
      startTime,
      endTime,
      category,
      location: location.trim(),
      reminderMinutes,
      notes: notes.trim(),
    });
    setTitle('');
    setLocation('');
    setNotes('');
    setComposerOpen(false);
    setSelectedDate(date);
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Left: Interactive Monthly Calendar */}
      <section
        className="lg:col-span-5 xl:col-span-4 rounded-2xl p-5 space-y-4"
        style={{
          backgroundColor: 'var(--bg-surface)',
          border: '1px solid var(--border-subtle)',
        }}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold font-mono-tabular" style={{ color: 'var(--text-primary)' }}>
            {cursorMonth.year}年 {cursorMonth.month + 1}月
          </h2>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => shiftMonth(-1)}
              aria-label="上个月"
              className="w-8 h-8 rounded-lg flex items-center justify-center cursor-pointer"
              style={{ backgroundColor: 'var(--bg-surface-muted)', color: 'var(--text-secondary)' }}
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                const now = new Date();
                setCursorMonth({ year: now.getFullYear(), month: now.getMonth() });
                setSelectedDate(todayStr);
                setViewMode('day');
              }}
              className="px-2.5 h-8 rounded-lg text-xs font-medium cursor-pointer"
              style={{ backgroundColor: 'var(--bg-surface-muted)', color: 'var(--text-secondary)' }}
            >
              今天
            </button>
            <button
              type="button"
              onClick={() => shiftMonth(1)}
              aria-label="下个月"
              className="w-8 h-8 rounded-lg flex items-center justify-center cursor-pointer"
              style={{ backgroundColor: 'var(--bg-surface-muted)', color: 'var(--text-secondary)' }}
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-7 gap-1 text-center">
          {WEEKDAY_HEADERS.map((wd) => (
            <div key={wd} className="text-xs py-1.5 font-medium" style={{ color: 'var(--text-muted)' }}>
              {wd}
            </div>
          ))}
          {calendarDays.map((cell, idx) => {
            if (!cell.dateStr || cell.dayNum === null) {
              return <div key={`empty-${idx}`} className="h-10" />;
            }
            const isSelected = cell.dateStr === selectedDate && viewMode === 'day';
            const isToday = cell.dateStr === todayStr;
            const count = datesWithEvents.get(cell.dateStr) ?? 0;

            return (
              <button
                key={cell.dateStr}
                type="button"
                onClick={() => {
                  setSelectedDate(cell.dateStr!);
                  setDate(cell.dateStr!);
                  setViewMode('day');
                }}
                className="h-10 rounded-xl flex flex-col items-center justify-center relative cursor-pointer transition-colors font-mono-tabular text-xs font-medium"
                style={{
                  backgroundColor: isSelected
                    ? 'var(--accent)'
                    : isToday
                      ? 'var(--accent-soft)'
                      : 'transparent',
                  color: isSelected
                    ? 'var(--accent-text)'
                    : isToday
                      ? 'var(--accent)'
                      : 'var(--text-primary)',
                }}
              >
                <span>{cell.dayNum}</span>
                {count > 0 && (
                  <span
                    className="w-1 h-1 rounded-full mt-0.5"
                    style={{
                      backgroundColor: isSelected ? 'var(--accent-text)' : 'var(--accent)',
                    }}
                  />
                )}
              </button>
            );
          })}
        </div>

        <div
          className="pt-3 text-xs leading-relaxed"
          style={{ borderTop: '1px solid var(--border-subtle)', color: 'var(--text-muted)' }}
        >
          提示：点击灵动球说出“下周三上午6点有约定”，系统会自动推算具体日期并标注在日历上。
        </div>
      </section>

      {/* Right: Chronological Schedule List */}
      <section className="lg:col-span-7 xl:col-span-8 space-y-4">
        <div
          className="rounded-2xl p-5 flex flex-wrap items-center justify-between gap-3"
          style={{
            backgroundColor: 'var(--bg-surface)',
            border: '1px solid var(--border-subtle)',
          }}
        >
          <div className="flex items-center gap-3">
            <div
              className="flex items-center gap-1 p-1 rounded-xl"
              style={{ backgroundColor: 'var(--bg-surface-muted)' }}
            >
              <button
                type="button"
                onClick={() => setViewMode('upcoming')}
                className="px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer whitespace-nowrap"
                style={{
                  backgroundColor: viewMode === 'upcoming' ? 'var(--bg-surface)' : 'transparent',
                  color: viewMode === 'upcoming' ? 'var(--text-primary)' : 'var(--text-secondary)',
                }}
              >
                全部近期 ({schedules.filter((s) => s.date >= todayStr).length})
              </button>
              <button
                type="button"
                onClick={() => setViewMode('day')}
                className="px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer whitespace-nowrap"
                style={{
                  backgroundColor: viewMode === 'day' ? 'var(--bg-surface)' : 'transparent',
                  color: viewMode === 'day' ? 'var(--text-primary)' : 'var(--text-secondary)',
                }}
              >
                {formatChineseDateLabel(selectedDate)}
              </button>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              setDate(selectedDate);
              setComposerOpen((v) => !v);
            }}
            className="px-4 py-2 rounded-xl text-xs font-medium flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-text)' }}
          >
            <Plus className="w-3.5 h-3.5" />
            添加日程
          </button>
        </div>

        {/* Manual Schedule Composer */}
        {composerOpen && (
          <form
            onSubmit={handleCreate}
            className="rounded-2xl p-5 space-y-4 animate-spring-enter"
            style={{
              backgroundColor: 'var(--bg-surface)',
              border: '1px solid var(--border-strong)',
            }}
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="space-y-1 block">
                <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                  日程标题
                </span>
                <input
                  type="text"
                  required
                  maxLength={160}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="例如：下周三上午与客户约定"
                  className="w-full px-3.5 py-2.5 rounded-xl text-sm outline-none"
                  style={{
                    backgroundColor: 'var(--bg-canvas)',
                    border: '1px solid var(--border-subtle)',
                    color: 'var(--text-primary)',
                  }}
                />
              </label>

              <label className="space-y-1 block">
                <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                  类型
                </span>
                <div className="grid grid-cols-4 gap-1 p-1 rounded-xl" style={{ backgroundColor: 'var(--bg-surface-muted)' }}>
                  {CATEGORIES.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setCategory(c)}
                      className="py-1.5 rounded-lg text-xs font-medium cursor-pointer"
                      style={{
                        backgroundColor: category === c ? 'var(--bg-surface)' : 'transparent',
                        color: category === c ? 'var(--text-primary)' : 'var(--text-secondary)',
                      }}
                    >
                      {CATEGORY_LABELS[c]}
                    </button>
                  ))}
                </div>
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <label className="space-y-1 block">
                <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                  日期
                </span>
                <input
                  type="date"
                  required
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl text-sm font-mono-tabular outline-none"
                  style={{
                    backgroundColor: 'var(--bg-canvas)',
                    border: '1px solid var(--border-subtle)',
                    color: 'var(--text-primary)',
                  }}
                />
              </label>
              <label className="space-y-1 block">
                <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                  开始时间
                </span>
                <input
                  type="time"
                  required
                  value={startTime}
                  onChange={(e) => setStartTime(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl text-sm font-mono-tabular outline-none"
                  style={{
                    backgroundColor: 'var(--bg-canvas)',
                    border: '1px solid var(--border-subtle)',
                    color: 'var(--text-primary)',
                  }}
                />
              </label>
              <label className="space-y-1 block">
                <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                  结束时间
                </span>
                <input
                  type="time"
                  required
                  value={endTime}
                  onChange={(e) => setEndTime(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl text-sm font-mono-tabular outline-none"
                  style={{
                    backgroundColor: 'var(--bg-canvas)',
                    border: '1px solid var(--border-subtle)',
                    color: 'var(--text-primary)',
                  }}
                />
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="space-y-1 block">
                <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                  地点（可选）
                </span>
                <input
                  type="text"
                  maxLength={160}
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder="会议室、咖啡馆或线上链接"
                  className="w-full px-3.5 py-2 rounded-xl text-sm outline-none"
                  style={{
                    backgroundColor: 'var(--bg-canvas)',
                    border: '1px solid var(--border-subtle)',
                    color: 'var(--text-primary)',
                  }}
                />
              </label>

              <label className="space-y-1 block">
                <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                  提前提醒（{reminderMinutes} 分钟）
                </span>
                <div className="pt-2.5">
                  <input
                    type="range"
                    min={0}
                    max={120}
                    step={5}
                    value={reminderMinutes}
                    onChange={(e) => setReminderMinutes(Number(e.target.value))}
                    className="w-full lead-slider"
                  />
                </div>
              </label>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setComposerOpen(false)}
                className="px-4 py-2 rounded-xl text-xs font-medium cursor-pointer"
                style={{ color: 'var(--text-secondary)' }}
              >
                取消
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl text-xs font-medium cursor-pointer"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-text)' }}
              >
                加入日程表
              </button>
            </div>
          </form>
        )}

        {/* Schedule Rows */}
        {visibleEvents.length === 0 ? (
          <div
            className="rounded-2xl p-12 text-center space-y-2"
            style={{
              backgroundColor: 'var(--bg-surface)',
              border: '1px solid var(--border-subtle)',
            }}
          >
            <p className="text-base font-medium" style={{ color: 'var(--text-primary)' }}>
              {viewMode === 'day' ? `${formatChineseDateLabel(selectedDate)} 暂无日程` : '暂无近期日程'}
            </p>
            <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
              试试点击右下角灵动球说出“下周三上午6点有约定”，即可自动排期。
            </p>
          </div>
        ) : (
          <div
            className="rounded-2xl divide-y overflow-hidden"
            style={{
              backgroundColor: 'var(--bg-surface)',
              border: '1px solid var(--border-subtle)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            {visibleEvents.map((evt) => (
              <div
                key={evt.id}
                className="p-5 flex items-start justify-between gap-4 animate-spring-enter"
                style={{
                  opacity: evt.completed ? 0.58 : 1,
                  borderColor: 'var(--border-subtle)',
                }}
              >
                <div className="flex items-start gap-4 min-w-0">
                  {/* Completion Checkbox */}
                  <button
                    type="button"
                    aria-label={evt.completed ? '标记为未完成' : '标记为已完成'}
                    onClick={() => void onUpdateSchedule(evt.id, { completed: !evt.completed })}
                    className="mt-0.5 w-6 h-6 rounded-lg flex items-center justify-center shrink-0 cursor-pointer transition-colors"
                    style={{
                      backgroundColor: evt.completed ? 'var(--accent)' : 'transparent',
                      border: evt.completed ? '1px solid var(--accent)' : '1.5px solid var(--border-strong)',
                      color: 'var(--accent-text)',
                    }}
                  >
                    {evt.completed && <Check className="w-3.5 h-3.5" />}
                  </button>

                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs" style={{ color: 'var(--text-muted)' }}>
                      <span className="font-medium" style={{ color: 'var(--accent)' }}>
                        {formatChineseDateLabel(evt.date)}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-tabular">
                        {evt.startTime} – {evt.endTime}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{CATEGORY_LABELS[evt.category]}</span>
                      {evt.reminderMinutes > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>提前 {evt.reminderMinutes} 分钟提醒</span>
                        </>
                      )}
                    </div>

                    <h3
                      className={`text-base font-semibold ${evt.completed ? 'line-through' : ''}`}
                      style={{ color: 'var(--text-primary)' }}
                    >
                      {evt.title}
                    </h3>

                    {(evt.location || evt.notes) && (
                      <div className="text-xs flex flex-wrap items-center gap-x-3 gap-y-1 pt-0.5" style={{ color: 'var(--text-secondary)' }}>
                        {evt.location && (
                          <span className="inline-flex items-center gap-1">
                            <MapPin className="w-3.5 h-3.5 shrink-0" />
                            {evt.location}
                          </span>
                        )}
                        {evt.notes && <span>{evt.notes}</span>}
                      </div>
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => void onDeleteSchedule(evt.id)}
                  aria-label="删除日程"
                  className="p-2 rounded-lg cursor-pointer hover:opacity-75 shrink-0"
                  style={{ color: 'var(--text-muted)' }}
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
