import React, { useMemo, useRef, useState } from 'react';
import {
  AlarmClock,
  CalendarDays,
  Check,
  GripHorizontal,
  ListTodo,
  Plus,
  Trash2,
} from 'lucide-react';
import {
  AppTab,
  CATEGORY_LABELS,
  computeAlarmTrigger,
  formatChineseDateLabel,
  formatCountdown,
  formatLocalDate,
  NOTE_TONE_LABELS,
  NoteColorTone,
  ScheduleEvent,
  SmartNote,
  ThemeId,
  THEMES,
  VoiceAlarm,
} from '../types';

interface DesktopCanvasProps {
  now: Date;
  themeId: ThemeId;
  onChangeTheme: (id: ThemeId) => void;
  notes: SmartNote[];
  alarms: VoiceAlarm[];
  schedules: ScheduleEvent[];
  onCreateSticky: (title: string, content: string, colorTone: NoteColorTone) => Promise<void>;
  onUpdateNote: (
    id: string,
    patch: Partial<Pick<SmartNote, 'title' | 'content' | 'mode' | 'colorTone' | 'posX' | 'posY' | 'pinned' | 'completed' | 'checklist'>>,
  ) => Promise<void>;
  onDeleteNote: (id: string) => Promise<void>;
  onNavigateTab: (tab: AppTab) => void;
}

const TONE_KEYS: NoteColorTone[] = ['sun', 'mint', 'sky', 'rose', 'sand'];

const TONE_SWATCH_COLORS: Record<NoteColorTone, string> = {
  sun: '#F5C451',
  mint: '#52B788',
  sky: '#60A5FA',
  rose: '#F472B6',
  sand: '#C7BDAE',
};

export const DesktopCanvas: React.FC<DesktopCanvasProps> = ({
  now,
  themeId,
  onChangeTheme,
  notes,
  alarms,
  schedules,
  onCreateSticky,
  onUpdateNote,
  onDeleteNote,
  onNavigateTab,
}) => {
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragOffset, setDragOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [livePositions, setLivePositions] = useState<Record<string, { x: number; y: number }>>({});
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editContent, setEditContent] = useState('');

  // Quick sticky composer
  const [composerOpen, setComposerOpen] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newContent, setNewContent] = useState('');
  const [newTone, setNewTone] = useState<NoteColorTone>('sun');

  const stickyNotes = useMemo(() => notes.filter((n) => n.mode === 'sticky'), [notes]);
  const todayStr = formatLocalDate(now);

  const nextAlarm = useMemo(() => {
    const active = alarms
      .filter((a) => a.enabled)
      .map((a) => ({ alarm: a, ...computeAlarmTrigger(a.targetDate, a.targetTime, a.leadMinutes) }))
      .filter((x) => x.triggerDate.getTime() > now.getTime() - 60_000)
      .sort((a, b) => a.triggerDate.getTime() - b.triggerDate.getTime());
    return active[0] ?? null;
  }, [alarms, now]);

  const upcomingSchedules = useMemo(() => {
    return schedules
      .filter((s) => !s.completed && s.date >= todayStr)
      .sort((a, b) => `${a.date} ${a.startTime}`.localeCompare(`${b.date} ${b.startTime}`))
      .slice(0, 4);
  }, [schedules, todayStr]);

  const handleStickyPointerDown = (e: React.PointerEvent<HTMLDivElement>, note: SmartNote) => {
    // Only drag on desktop layout (width >= 768px)
    if (window.innerWidth < 768) return;
    const canvasRect = canvasRef.current?.getBoundingClientRect();
    if (!canvasRect) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const currentPos = livePositions[note.id] ?? { x: note.posX, y: note.posY };
    setDraggingId(note.id);
    setDragOffset({
      x: e.clientX - canvasRect.left - currentPos.x,
      y: e.clientY - canvasRect.top - currentPos.y,
    });
  };

  const handleStickyPointerMove = (e: React.PointerEvent<HTMLDivElement>, note: SmartNote) => {
    if (draggingId !== note.id) return;
    const canvasRect = canvasRef.current?.getBoundingClientRect();
    if (!canvasRect) return;
    const maxX = Math.max(24, canvasRect.width - 284);
    const maxY = Math.max(24, canvasRect.height - 190);
    const nextX = Math.round(Math.min(Math.max(16, e.clientX - canvasRect.left - dragOffset.x), maxX));
    const nextY = Math.round(Math.min(Math.max(16, e.clientY - canvasRect.top - dragOffset.y), maxY));
    setLivePositions((prev) => ({ ...prev, [note.id]: { x: nextX, y: nextY } }));
  };

  const handleStickyPointerUp = async (note: SmartNote) => {
    if (draggingId !== note.id) return;
    setDraggingId(null);
    const finalPos = livePositions[note.id];
    if (finalPos && (finalPos.x !== note.posX || finalPos.y !== note.posY)) {
      await onUpdateNote(note.id, { posX: finalPos.x, posY: finalPos.y });
    }
  };

  const startEdit = (note: SmartNote) => {
    setEditingNoteId(note.id);
    setEditTitle(note.title);
    setEditContent(note.content);
  };

  const saveEdit = async (id: string) => {
    await onUpdateNote(id, {
      title: editTitle.trim() || '桌面便签',
      content: editContent.trim(),
    });
    setEditingNoteId(null);
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim() && !newContent.trim()) return;
    await onCreateSticky(newTitle.trim() || '桌面便签', newContent.trim(), newTone);
    setNewTitle('');
    setNewContent('');
    setComposerOpen(false);
  };

  const clockStr = now.toLocaleTimeString('zh-CN', {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });

  const dateCaption = now.toLocaleDateString('zh-CN', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    weekday: 'long',
  });

  return (
    <div className="space-y-6">
      {/* Workspace Toolbar: Live Clock + 5-Theme Palette Switcher */}
      <section
        className="rounded-2xl px-5 py-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4"
        style={{
          backgroundColor: 'var(--bg-surface)',
          border: '1px solid var(--border-subtle)',
        }}
      >
        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
          <div className="font-mono-tabular text-2xl sm:text-3xl font-semibold tracking-tight" style={{ color: 'var(--text-primary)' }}>
            {clockStr}
          </div>
          <div className="text-sm" style={{ color: 'var(--text-secondary)' }}>
            {dateCaption}
          </div>
        </div>

        {/* 5 Curated Style Themes Selector */}
        <div className="flex items-center gap-2 overflow-x-auto pb-0.5 lg:pb-0">
          <span className="text-xs whitespace-nowrap shrink-0 mr-1" style={{ color: 'var(--text-muted)' }}>
            主题配色
          </span>
          <div
            className="flex items-center gap-1 p-1 rounded-xl"
            style={{ backgroundColor: 'var(--bg-surface-muted)' }}
          >
            {THEMES.map((t) => {
              const active = t.id === themeId;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => onChangeTheme(t.id)}
                  className="px-2.5 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-all cursor-pointer"
                  style={{
                    backgroundColor: active ? 'var(--bg-surface)' : 'transparent',
                    color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                    boxShadow: active ? '0 1px 3px rgba(0,0,0,0.08)' : 'none',
                  }}
                  title={`${t.name} · ${t.subtitle}`}
                >
                  <span
                    className="w-3 h-3 rounded-full shrink-0"
                    style={{
                      background: `linear-gradient(135deg, ${t.swatchBg} 45%, ${t.swatchAccent} 45%)`,
                      border: '1px solid rgba(128,128,128,0.35)',
                    }}
                  />
                  <span>{t.name}</span>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* Main 2-Column Desktop Layout: Interactive Sticky Canvas + Focus Rail */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Left/Center: Interactive Desktop Sticky Notes Board */}
        <section
          className="lg:col-span-8 xl:col-span-9 rounded-3xl flex flex-col overflow-hidden"
          style={{
            backgroundColor: 'var(--bg-surface)',
            border: '1px solid var(--border-subtle)',
          }}
        >
          {/* Canvas Header */}
          <div
            className="px-5 py-3.5 flex items-center justify-between gap-4"
            style={{ borderBottom: '1px solid var(--border-subtle)' }}
          >
            <div className="flex items-baseline gap-2.5 min-w-0">
              <h2 className="text-base font-semibold whitespace-nowrap shrink-0" style={{ color: 'var(--text-primary)' }}>
                桌面便签墙
              </h2>
              <span className="text-xs truncate" style={{ color: 'var(--text-muted)' }}>
                {stickyNotes.length} 张便签
                <span className="hidden sm:inline"> · 桌面端可自由拖拽摆放</span>
              </span>
            </div>
            <button
              type="button"
              onClick={() => setComposerOpen((v) => !v)}
              className="px-3.5 py-2 rounded-xl text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              style={{
                backgroundColor: 'var(--accent)',
                color: 'var(--accent-text)',
              }}
            >
              <Plus className="w-3.5 h-3.5" />
              贴新便签
            </button>
          </div>

          {/* Inline Sticky Composer */}
          {composerOpen && (
            <form
              onSubmit={handleCreateSubmit}
              className="px-5 py-4 space-y-3 animate-spring-enter"
              style={{
                backgroundColor: 'var(--bg-surface-muted)',
                borderBottom: '1px solid var(--border-subtle)',
              }}
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="便签标题（如：下午灵感）"
                  maxLength={120}
                  className="px-3.5 py-2 rounded-xl text-sm outline-none"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    border: '1px solid var(--border-subtle)',
                    color: 'var(--text-primary)',
                  }}
                />
                <div className="flex items-center gap-2">
                  <span className="text-xs whitespace-nowrap" style={{ color: 'var(--text-muted)' }}>
                    纸色
                  </span>
                  {TONE_KEYS.map((tone) => (
                    <button
                      key={tone}
                      type="button"
                      onClick={() => setNewTone(tone)}
                      title={NOTE_TONE_LABELS[tone]}
                      className="w-7 h-7 rounded-full flex items-center justify-center cursor-pointer transition-transform"
                      style={{
                        backgroundColor: TONE_SWATCH_COLORS[tone],
                        transform: newTone === tone ? 'scale(1.15)' : 'scale(1)',
                        boxShadow: newTone === tone ? '0 0 0 2px var(--bg-surface), 0 0 0 4px var(--accent)' : 'none',
                      }}
                    >
                      {newTone === tone && <Check className="w-3.5 h-3.5 text-slate-900" />}
                    </button>
                  ))}
                </div>
              </div>
              <textarea
                rows={2}
                value={newContent}
                onChange={(e) => setNewContent(e.target.value)}
                placeholder="写下便签内容，或直接点击右下角灵动球口述..."
                maxLength={2000}
                className="w-full px-3.5 py-2 rounded-xl text-sm outline-none resize-none"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  border: '1px solid var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              />
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setComposerOpen(false)}
                  className="px-3.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 rounded-lg text-xs font-medium cursor-pointer"
                  style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-text)' }}
                >
                  贴到桌面
                </button>
              </div>
            </form>
          )}

          {/* Freeform Desktop Canvas (md+) / Responsive Stack (mobile) */}
          <div
            ref={canvasRef}
            className="relative flex-1 min-h-[480px] sm:min-h-[540px] desktop-canvas-grid p-4 md:p-0 overflow-hidden"
          >
            {stickyNotes.length === 0 ? (
              <div className="h-full min-h-[420px] flex flex-col items-center justify-center text-center px-6 py-12">
                <p className="text-base font-medium mb-1.5" style={{ color: 'var(--text-primary)' }}>
                  桌面暂时是清爽的
                </p>
                <p className="text-sm max-w-sm leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                  点击右下角悬浮灵动球随口说一段话，就能自动生成桌面便签贴在这里，或点击右上角“贴新便签”手动创建。
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 md:block">
                {stickyNotes.map((note) => {
                  const pos = livePositions[note.id] ?? { x: note.posX, y: note.posY };
                  const isDragging = draggingId === note.id;
                  const isEditing = editingNoteId === note.id;

                  return (
                    <article
                      key={note.id}
                      className="md:absolute md:w-[272px] rounded-2xl p-4 sticky-card-surface animate-spring-enter"
                      style={{
                        left: pos.x,
                        top: pos.y,
                        zIndex: isDragging ? 30 : 10,
                        backgroundColor: `var(--tone-${note.colorTone}-bg)`,
                        border: `1px solid var(--tone-${note.colorTone}-border)`,
                        color: 'var(--tone-text)',
                        transform: isDragging ? 'scale(1.03) rotate(-0.8deg)' : 'scale(1)',
                        boxShadow: isDragging ? '0 22px 42px -12px rgba(15,23,42,0.28)' : undefined,
                      }}
                    >
                      {/* Drag Handle + Quick Actions */}
                      <div
                        onPointerDown={(e) => handleStickyPointerDown(e, note)}
                        onPointerMove={(e) => handleStickyPointerMove(e, note)}
                        onPointerUp={() => void handleStickyPointerUp(note)}
                        className="flex items-center justify-between gap-2 pb-2.5 mb-2.5 md:cursor-grab md:active:cursor-grabbing select-none touch-none"
                        style={{ borderBottom: `1px solid var(--tone-${note.colorTone}-border)` }}
                      >
                        <div className="flex items-center gap-1.5 text-[11px]" style={{ color: 'var(--tone-subtext)' }}>
                          <GripHorizontal className="w-3.5 h-3.5 hidden md:block" />
                          <span>{NOTE_TONE_LABELS[note.colorTone]}</span>
                        </div>
                        <div
                          className="flex items-center gap-1"
                          onPointerDown={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            onClick={() => void onUpdateNote(note.id, { mode: 'entry', pinned: false })}
                            title="转为备忘条目"
                            className="px-2 py-1 rounded-md text-[11px] font-medium hover:opacity-80 cursor-pointer transition-opacity"
                            style={{ color: 'var(--tone-subtext)' }}
                          >
                            转条目
                          </button>
                          <button
                            type="button"
                            onClick={() => void onDeleteNote(note.id)}
                            aria-label="删除便签"
                            className="p-1.5 rounded-md hover:opacity-75 cursor-pointer"
                            style={{ color: 'var(--tone-subtext)' }}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {isEditing ? (
                        <div className="space-y-2">
                          <input
                            type="text"
                            value={editTitle}
                            onChange={(e) => setEditTitle(e.target.value)}
                            className="w-full px-2.5 py-1.5 rounded-lg text-sm font-semibold outline-none bg-white/60 dark:bg-black/25"
                          />
                          <textarea
                            rows={3}
                            value={editContent}
                            onChange={(e) => setEditContent(e.target.value)}
                            className="w-full px-2.5 py-1.5 rounded-lg text-xs leading-relaxed outline-none resize-none bg-white/60 dark:bg-black/25"
                          />
                          <div className="flex justify-end gap-2 pt-1">
                            <button
                              type="button"
                              onClick={() => setEditingNoteId(null)}
                              className="text-xs px-2.5 py-1 rounded-md cursor-pointer"
                            >
                              取消
                            </button>
                            <button
                              type="button"
                              onClick={() => void saveEdit(note.id)}
                              className="text-xs px-3 py-1 rounded-md font-medium cursor-pointer"
                              style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-text)' }}
                            >
                              保存
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div onDoubleClick={() => startEdit(note)} className="space-y-2">
                          <h3 className="text-sm font-semibold leading-snug">{note.title}</h3>
                          {note.content && (
                            <p className="text-xs leading-relaxed whitespace-pre-wrap" style={{ color: 'var(--tone-subtext)' }}>
                              {note.content}
                            </p>
                          )}
                          {note.checklist.length > 0 && (
                            <ul className="space-y-1 pt-1">
                              {note.checklist.map((item, idx) => (
                                <li key={idx} className="text-xs flex items-start gap-2" style={{ color: 'var(--tone-subtext)' }}>
                                  <span className="mt-1 w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: 'var(--accent)' }} />
                                  <span>{item}</span>
                                </li>
                              ))}
                            </ul>
                          )}
                          <div className="flex items-center justify-between pt-2">
                            <div className="flex items-center gap-1.5">
                              {TONE_KEYS.map((tone) => (
                                <button
                                  key={tone}
                                  type="button"
                                  aria-label={`切换为${NOTE_TONE_LABELS[tone]}`}
                                  onClick={() => void onUpdateNote(note.id, { colorTone: tone })}
                                  className="w-3.5 h-3.5 rounded-full cursor-pointer transition-transform hover:scale-125"
                                  style={{
                                    backgroundColor: TONE_SWATCH_COLORS[tone],
                                    opacity: note.colorTone === tone ? 1 : 0.45,
                                  }}
                                />
                              ))}
                            </div>
                            <button
                              type="button"
                              onClick={() => startEdit(note)}
                              className="text-[11px] underline underline-offset-2 cursor-pointer"
                              style={{ color: 'var(--tone-subtext)' }}
                            >
                              编辑
                            </button>
                          </div>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        {/* Right Focus Rail: Next Alarm & Upcoming Schedule */}
        <aside className="lg:col-span-4 xl:col-span-3 flex flex-col gap-5">
          {/* Next Alarm Card */}
          <div
            className="rounded-2xl p-5 space-y-3"
            style={{
              backgroundColor: 'var(--bg-surface)',
              border: '1px solid var(--border-subtle)',
            }}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                <AlarmClock className="w-4 h-4" style={{ color: 'var(--accent)' }} />
                <span>下一个响铃</span>
              </div>
              <button
                type="button"
                onClick={() => onNavigateTab('alarms')}
                className="text-xs font-medium cursor-pointer hover:underline"
                style={{ color: 'var(--accent)' }}
              >
                全部闹钟
              </button>
            </div>

            {nextAlarm ? (
              <div className="space-y-1.5">
                <div className="font-mono-tabular text-3xl font-semibold tracking-tight" style={{ color: 'var(--text-primary)' }}>
                  {nextAlarm.triggerTimeStr}
                </div>
                <div className="text-sm font-medium" style={{ color: 'var(--text-primary)' }}>
                  {nextAlarm.alarm.title}
                </div>
                <div className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                  原定 {nextAlarm.alarm.targetTime} · 提前 {nextAlarm.alarm.leadMinutes} 分钟
                </div>
                <div className="text-xs font-mono-tabular pt-1" style={{ color: 'var(--accent)' }}>
                  {formatCountdown(nextAlarm.triggerDate, now)}
                </div>
              </div>
            ) : (
              <p className="text-xs leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                暂无待响闹钟。点击灵动球说一句“下午两点有个会议”即可自动规划。
              </p>
            )}
          </div>

          {/* Upcoming Schedule List */}
          <div
            className="rounded-2xl p-5 flex-1 flex flex-col space-y-3"
            style={{
              backgroundColor: 'var(--bg-surface)',
              border: '1px solid var(--border-subtle)',
            }}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                <CalendarDays className="w-4 h-4" style={{ color: 'var(--accent)' }} />
                <span>近期日程</span>
              </div>
              <button
                type="button"
                onClick={() => onNavigateTab('schedule')}
                className="text-xs font-medium cursor-pointer hover:underline"
                style={{ color: 'var(--accent)' }}
              >
                日程表
              </button>
            </div>

            {upcomingSchedules.length === 0 ? (
              <p className="text-xs leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                暂无近期日程。试试对灵动球说“下周三上午6点有约定”。
              </p>
            ) : (
              <div className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
                {upcomingSchedules.map((evt) => (
                  <div key={evt.id} className="py-2.5 first:pt-0 last:pb-0 space-y-1">
                    <div className="flex items-center justify-between gap-2 text-xs" style={{ color: 'var(--text-muted)' }}>
                      <span>{formatChineseDateLabel(evt.date)}</span>
                      <span className="font-mono-tabular">{evt.startTime}</span>
                    </div>
                    <div className="text-sm font-medium truncate" style={{ color: 'var(--text-primary)' }}>
                      {evt.title}
                    </div>
                    <div className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                      {CATEGORY_LABELS[evt.category]}
                      {evt.location ? ` · ${evt.location}` : ''}
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="pt-2 mt-auto" style={{ borderTop: '1px solid var(--border-subtle)' }}>
              <button
                type="button"
                onClick={() => onNavigateTab('entries')}
                className="w-full py-2 text-xs font-medium flex items-center justify-center gap-1.5 rounded-xl cursor-pointer transition-colors"
                style={{
                  backgroundColor: 'var(--bg-surface-muted)',
                  color: 'var(--text-secondary)',
                }}
              >
                <ListTodo className="w-3.5 h-3.5" />
                查看全部条目 ({notes.filter((n) => n.mode === 'entry').length})
              </button>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
};
