import React, { useState } from 'react';
import { Bell, Minus, Plus, Trash2, Volume2 } from 'lucide-react';
import {
  computeAlarmTrigger,
  formatChineseDateLabel,
  formatCountdown,
  formatLocalDate,
  VoiceAlarm,
} from '../types';
import { playAlarmChime } from '../lib/audio';

interface AlarmsViewProps {
  now: Date;
  alarms: VoiceAlarm[];
  defaultLeadMinutes: number;
  onChangeDefaultLead: (mins: number) => void;
  onCreateAlarm: (input: {
    title: string;
    targetDate: string;
    targetTime: string;
    leadMinutes: number;
    sourceTranscript: string;
  }) => Promise<void>;
  onUpdateAlarm: (
    id: string,
    patch: Partial<Pick<VoiceAlarm, 'title' | 'targetDate' | 'targetTime' | 'leadMinutes' | 'enabled'>>,
  ) => Promise<void>;
  onDeleteAlarm: (id: string) => Promise<void>;
}

const LEAD_PRESETS = [0, 5, 10, 15, 30, 60];

export const AlarmsView: React.FC<AlarmsViewProps> = ({
  now,
  alarms,
  defaultLeadMinutes,
  onChangeDefaultLead,
  onCreateAlarm,
  onUpdateAlarm,
  onDeleteAlarm,
}) => {
  const [composerOpen, setComposerOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [targetDate, setTargetDate] = useState(() => formatLocalDate(new Date()));
  const [targetTime, setTargetTime] = useState('14:00');
  const [leadMinutes, setLeadMinutes] = useState(defaultLeadMinutes);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    await onCreateAlarm({
      title: title.trim(),
      targetDate,
      targetTime,
      leadMinutes,
      sourceTranscript: '手动创建闹钟',
    });
    setTitle('');
    setComposerOpen(false);
  };

  return (
    <div className="space-y-6">
      {/* Header & Default Lead Time Configuration */}
      <section
        className="rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-5"
        style={{
          backgroundColor: 'var(--bg-surface)',
          border: '1px solid var(--border-subtle)',
        }}
      >
        <div>
          <h2 className="text-xl font-semibold tracking-tight" style={{ color: 'var(--text-primary)' }}>
            智能语音闹钟
          </h2>
          <p className="text-sm mt-1" style={{ color: 'var(--text-secondary)' }}>
            语音提及时间点即可自动生成闹钟，并按提前量动态计算实际响铃时刻。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <span className="text-xs whitespace-nowrap" style={{ color: 'var(--text-muted)' }}>
              默认提前量
            </span>
            <div
              className="flex items-center gap-1 p-1 rounded-xl"
              style={{ backgroundColor: 'var(--bg-surface-muted)' }}
            >
              {LEAD_PRESETS.map((m) => {
                const active = defaultLeadMinutes === m;
                return (
                  <button
                    key={m}
                    type="button"
                    onClick={() => onChangeDefaultLead(m)}
                    className="px-2.5 py-1 rounded-lg text-xs font-mono-tabular font-medium cursor-pointer transition-colors whitespace-nowrap"
                    style={{
                      backgroundColor: active ? 'var(--bg-surface)' : 'transparent',
                      color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                      boxShadow: active ? '0 1px 2px rgba(0,0,0,0.08)' : 'none',
                    }}
                  >
                    {m === 0 ? '准点' : `${m}分`}
                  </button>
                );
              })}
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              setLeadMinutes(defaultLeadMinutes);
              setComposerOpen((v) => !v);
            }}
            className="px-4 py-2 rounded-xl text-xs font-medium flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-text)' }}
          >
            <Plus className="w-3.5 h-3.5" />
            新建闹钟
          </button>
        </div>
      </section>

      {/* Manual Alarm Composer */}
      {composerOpen && (
        <form
          onSubmit={handleSubmit}
          className="rounded-2xl p-5 space-y-4 animate-spring-enter"
          style={{
            backgroundColor: 'var(--bg-surface)',
            border: '1px solid var(--border-strong)',
          }}
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <label className="space-y-1.5 block">
              <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                事项名称
              </span>
              <input
                type="text"
                required
                maxLength={160}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="例如：下午产品会议"
                className="w-full px-3.5 py-2.5 rounded-xl text-sm outline-none"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  border: '1px solid var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              />
            </label>

            <label className="space-y-1.5 block">
              <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                目标日期
              </span>
              <input
                type="date"
                required
                value={targetDate}
                onChange={(e) => setTargetDate(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl text-sm font-mono-tabular outline-none"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  border: '1px solid var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              />
            </label>

            <label className="space-y-1.5 block">
              <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                原定时间
              </span>
              <input
                type="time"
                required
                value={targetTime}
                onChange={(e) => setTargetTime(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl text-sm font-mono-tabular outline-none"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  border: '1px solid var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              />
            </label>

            <label className="space-y-1.5 block">
              <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                提前量（{leadMinutes} 分钟）
              </span>
              <div className="pt-2">
                <input
                  type="range"
                  min={0}
                  max={120}
                  step={5}
                  value={leadMinutes}
                  onChange={(e) => setLeadMinutes(Number(e.target.value))}
                  className="w-full lead-slider"
                />
              </div>
            </label>
          </div>

          <div className="flex items-center justify-between pt-2">
            <span className="text-xs font-mono-tabular" style={{ color: 'var(--text-secondary)' }}>
              预计实际响铃：{computeAlarmTrigger(targetDate, targetTime, leadMinutes).triggerTimeStr}
            </span>
            <div className="flex items-center gap-2">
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
                保存闹钟
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Alarms List */}
      {alarms.length === 0 ? (
        <div
          className="rounded-2xl p-12 text-center space-y-2"
          style={{
            backgroundColor: 'var(--bg-surface)',
            border: '1px solid var(--border-subtle)',
          }}
        >
          <p className="text-base font-medium" style={{ color: 'var(--text-primary)' }}>
            还没有规划任何闹钟
          </p>
          <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
            点击右下角灵动球说一句“下午两点有个会议”，系统将自动为您设定可调提前量闹钟。
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {alarms.map((alarm) => {
            const { triggerDate, triggerTimeStr } = computeAlarmTrigger(
              alarm.targetDate,
              alarm.targetTime,
              alarm.leadMinutes,
            );

            return (
              <article
                key={alarm.id}
                className="rounded-2xl p-5 flex flex-col justify-between gap-4 animate-spring-enter"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  border: '1px solid var(--border-subtle)',
                  opacity: alarm.enabled ? 1 : 0.65,
                }}
              >
                {/* Top Row: Actual Trigger Time + Toggle Switch */}
                <div className="flex items-start justify-between gap-4">
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-baseline gap-3">
                      <span
                        className="font-mono-tabular text-3xl font-semibold tracking-tight"
                        style={{ color: 'var(--text-primary)' }}
                      >
                        {triggerTimeStr}
                      </span>
                      <span className="text-xs font-mono-tabular" style={{ color: 'var(--accent)' }}>
                        {alarm.enabled ? formatCountdown(triggerDate, now) : '已暂停'}
                      </span>
                    </div>
                    <h3 className="text-base font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                      {alarm.title}
                    </h3>
                    <div className="text-xs flex flex-wrap items-center gap-x-2 gap-y-0.5" style={{ color: 'var(--text-secondary)' }}>
                      <span>{formatChineseDateLabel(alarm.targetDate)}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-tabular">原定 {alarm.targetTime}</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {alarm.leadMinutes === 0 ? '准点提醒' : `提前 ${alarm.leadMinutes} 分钟`}
                      </span>
                    </div>
                  </div>

                  {/* Accessible Switch */}
                  <button
                    type="button"
                    role="switch"
                    aria-checked={alarm.enabled}
                    aria-label={alarm.enabled ? '关闭闹钟' : '开启闹钟'}
                    onClick={() => void onUpdateAlarm(alarm.id, { enabled: !alarm.enabled })}
                    className="w-12 h-7 rounded-full p-1 transition-colors cursor-pointer shrink-0 flex items-center"
                    style={{
                      backgroundColor: alarm.enabled ? 'var(--accent)' : 'var(--bg-surface-muted)',
                    }}
                  >
                    <span
                      className="w-5 h-5 rounded-full bg-white shadow-sm transition-transform"
                      style={{
                        transform: alarm.enabled ? 'translateX(20px)' : 'translateX(0px)',
                      }}
                    />
                  </button>
                </div>

                {/* Adjustable Lead Time Control */}
                <div
                  className="pt-3.5 space-y-2.5"
                  style={{ borderTop: '1px solid var(--border-subtle)' }}
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span style={{ color: 'var(--text-secondary)' }}>调整提前量</span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          void onUpdateAlarm(alarm.id, {
                            leadMinutes: Math.max(0, alarm.leadMinutes - 5),
                          })
                        }
                        aria-label="减少5分钟提前量"
                        className="w-7 h-7 rounded-lg flex items-center justify-center cursor-pointer"
                        style={{
                          backgroundColor: 'var(--bg-surface-muted)',
                          color: 'var(--text-primary)',
                        }}
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <span
                        className="font-mono-tabular w-16 text-center font-medium"
                        style={{ color: 'var(--text-primary)' }}
                      >
                        {alarm.leadMinutes === 0 ? '0 分钟' : `${alarm.leadMinutes} 分钟`}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          void onUpdateAlarm(alarm.id, {
                            leadMinutes: Math.min(180, alarm.leadMinutes + 5),
                          })
                        }
                        aria-label="增加5分钟提前量"
                        className="w-7 h-7 rounded-lg flex items-center justify-center cursor-pointer"
                        style={{
                          backgroundColor: 'var(--bg-surface-muted)',
                          color: 'var(--text-primary)',
                        }}
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <input
                    type="range"
                    min={0}
                    max={120}
                    step={5}
                    value={Math.min(120, alarm.leadMinutes)}
                    onChange={(e) => void onUpdateAlarm(alarm.id, { leadMinutes: Number(e.target.value) })}
                    className="w-full lead-slider"
                    aria-label="提前量滑块"
                  />

                  <div className="flex items-center justify-between pt-1">
                    <div className="text-xs truncate max-w-[65%]" style={{ color: 'var(--text-muted)' }}>
                      {alarm.sourceTranscript ? (
                        <span className="inline-flex items-center gap-1">
                          <Bell className="w-3 h-3 shrink-0" />
                          <span className="truncate">语音：“{alarm.sourceTranscript}”</span>
                        </span>
                      ) : (
                        '手动闹钟'
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => playAlarmChime()}
                        className="px-2.5 py-1 rounded-lg text-xs flex items-center gap-1 cursor-pointer transition-colors"
                        style={{
                          backgroundColor: 'var(--bg-surface-muted)',
                          color: 'var(--text-secondary)',
                        }}
                      >
                        <Volume2 className="w-3.5 h-3.5" />
                        试听
                      </button>
                      <button
                        type="button"
                        onClick={() => void onDeleteAlarm(alarm.id)}
                        aria-label="删除闹钟"
                        className="p-1.5 rounded-lg cursor-pointer hover:opacity-75"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
