import React, { useRef, useState } from 'react';
import { User } from 'firebase/auth';
import {
  Bell,
  CheckCircle2,
  CloudDownload,
  CloudUpload,
  Cpu,
  Download,
  HardDrive,
  Layers,
  Loader2,
  LogOut,
  Smartphone,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { useOfflineAsrModel } from '../hooks/useOfflineAsrModel';
import {
  hasAndroidOverlayPermission,
  isRunningInsideAndroidApk,
  requestAndroidOverlayPermission,
  toggleAndroidFloatingOrb,
} from '../lib/androidBridge';

interface BackupModalProps {
  open: boolean;
  onClose: () => void;
  isOnline: boolean;
  isPersistentStorage: boolean;
  onDeviceOnly: boolean;
  onToggleOnDeviceOnly: (enabled: boolean) => void;
  alarmCount: number;
  scheduleCount: number;
  noteCount: number;
  lastLocalSavedAt: number;
  lastCloudBackupAt: number | null;
  autoBackupEnabled: boolean;
  onToggleAutoBackup: (enabled: boolean) => void;
  user: User | null;
  authLoading: boolean;
  cloudBusy: boolean;
  cloudFeedback: string | null;
  onSignInGoogle: () => Promise<void>;
  onSignOutGoogle: () => Promise<void>;
  onBackupToCloud: () => Promise<void>;
  onRestoreFromCloud: (strategy: 'merge' | 'replace') => Promise<void>;
  onExportLocalJson: () => void;
  onImportLocalJson: (fileText: string) => void;
}

export const BackupModal: React.FC<BackupModalProps> = ({
  open,
  onClose,
  isOnline,
  isPersistentStorage,
  onDeviceOnly,
  onToggleOnDeviceOnly,
  alarmCount,
  scheduleCount,
  noteCount,
  lastLocalSavedAt,
  lastCloudBackupAt,
  autoBackupEnabled,
  onToggleAutoBackup,
  user,
  authLoading,
  cloudBusy,
  cloudFeedback,
  onSignInGoogle,
  onSignOutGoogle,
  onBackupToCloud,
  onRestoreFromCloud,
  onExportLocalJson,
  onImportLocalJson,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);
  const [floatingOrbActive, setFloatingOrbActive] = useState(false);
  const [notifPerm, setNotifPerm] = useState<string>(() =>
    typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'unsupported',
  );

  const isNativeApk = isRunningInsideAndroidApk();
  const offlineAsr = useOfflineAsrModel();

  if (!open) return null;

  const formatTime = (ms: number | null) => {
    if (!ms) return '尚未备份';
    return new Date(ms).toLocaleString('zh-CN', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  };

  const handleRequestNotification = async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    try {
      const result = await Notification.requestPermission();
      setNotifPerm(result);
    } catch {
      // ignore
    }
  };

  const handleToggleNativeFloatingOrb = () => {
    if (!hasAndroidOverlayPermission()) {
      requestAndroidOverlayPermission();
      return;
    }
    const next = !floatingOrbActive;
    if (toggleAndroidFloatingOrb(next)) {
      setFloatingOrbActive(next);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        onImportLocalJson(reader.result);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-sm p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-lg max-h-[88dvh] overflow-y-auto rounded-t-3xl sm:rounded-3xl p-5 sm:p-6 space-y-5 animate-sheet-enter shadow-2xl"
        style={{
          backgroundColor: 'var(--bg-surface)',
          border: '1px solid var(--border-strong)',
          paddingBottom: 'max(1.5rem, env(safe-area-inset-bottom))',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="sm:hidden w-10 h-1.5 rounded-full mx-auto -mt-1 mb-2"
          style={{ backgroundColor: 'var(--border-strong)' }}
        />

        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold" style={{ color: 'var(--text-primary)' }}>
              本机引擎、存储与安卓 APK
            </h2>
            <p className="text-xs mt-0.5" style={{ color: 'var(--text-secondary)' }}>
              核心解析与数据默认全部在手机本地完成，云端备份完全可选。
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭设置面板"
            className="w-10 h-10 rounded-full flex items-center justify-center cursor-pointer shrink-0"
            style={{ backgroundColor: 'var(--bg-surface-muted)', color: 'var(--text-secondary)' }}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Section 1: On-Device Engine & Android APK Capabilities */}
        <section
          className="rounded-2xl p-4 space-y-3"
          style={{
            backgroundColor: 'var(--bg-canvas)',
            border: '1px solid var(--border-subtle)',
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
              <Cpu className="w-4 h-4" style={{ color: 'var(--accent)' }} />
              <span>纯手机端核心引擎</span>
            </div>
            <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
              {isNativeApk ? '安卓原生 APK 环境' : '浏览器 / PWA 环境'}
            </span>
          </div>

          <div className="flex items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="text-xs font-medium" style={{ color: 'var(--text-primary)' }}>
                优先本机离线解析（零服务器）
              </div>
              <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                开启后语音与文字指令直接在手机端秒级解析闹钟、日程与便签，不依赖后端
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={onDeviceOnly || isNativeApk}
              disabled={isNativeApk}
              aria-label="切换纯手机端引擎"
              onClick={() => onToggleOnDeviceOnly(!onDeviceOnly)}
              className="w-12 h-7 rounded-full p-1 transition-colors cursor-pointer shrink-0 flex items-center disabled:opacity-75"
              style={{
                backgroundColor: onDeviceOnly || isNativeApk ? 'var(--accent)' : 'var(--bg-surface-muted)',
              }}
            >
              <span
                className="w-5 h-5 rounded-full bg-white shadow-sm transition-transform"
                style={{ transform: onDeviceOnly || isNativeApk ? 'translateX(20px)' : 'translateX(0px)' }}
              />
            </button>
          </div>

          {isNativeApk && (
            <>
              <div
                className="pt-2.5 space-y-2.5"
                style={{ borderTop: '1px solid var(--border-subtle)' }}
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="space-y-0.5 min-w-0">
                    <div className="text-xs font-medium flex items-center gap-1.5" style={{ color: 'var(--text-primary)' }}>
                      {offlineAsr.status.ready ? (
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
                      ) : (
                        <Download className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
                      )}
                      <span>中文离线语音包</span>
                    </div>
                    <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      {offlineAsr.status.source === 'bundled'
                        ? '完整版已内置中英流式离线模型，断网永久可用'
                        : offlineAsr.status.source === 'downloaded'
                          ? `已下载至本机存储（约 ${Math.max(1, offlineAsr.status.sizeMb).toFixed(1)} MB），永久离线可用`
                          : '轻量版首次一键下载（约 66MB），下载一次后永久断网可用'}
                    </div>
                  </div>

                  {offlineAsr.status.source === 'none' && !offlineAsr.status.downloading && (
                    <button
                      type="button"
                      disabled={!isOnline}
                      onClick={() => offlineAsr.startDownload()}
                      className="min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-medium flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
                      style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-text)' }}
                    >
                      <Download className="w-3.5 h-3.5" />
                      下载中文离线语音包
                    </button>
                  )}

                  {offlineAsr.status.source === 'downloaded' && (
                    <button
                      type="button"
                      onClick={() => offlineAsr.removeDownloadedModel()}
                      className="min-h-[36px] px-2.5 py-1.5 rounded-xl text-xs font-medium flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                      style={{
                        backgroundColor: 'var(--bg-surface)',
                        border: '1px solid var(--border-subtle)',
                        color: 'var(--text-secondary)',
                      }}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      删除
                    </button>
                  )}
                </div>

                {offlineAsr.status.downloading && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="truncate" style={{ color: 'var(--text-secondary)' }}>
                        {offlineAsr.stage || '正在下载中文离线语音包...'}
                      </span>
                      <button
                        type="button"
                        onClick={offlineAsr.cancelDownload}
                        className="underline cursor-pointer shrink-0"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        取消
                      </button>
                    </div>
                    <div
                      className="w-full h-2 rounded-full overflow-hidden"
                      style={{ backgroundColor: 'var(--bg-surface)' }}
                    >
                      <div
                        className="h-full rounded-full transition-all duration-200"
                        style={{
                          width: `${offlineAsr.percent}%`,
                          backgroundColor: 'var(--accent)',
                        }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[11px] font-mono-tabular" style={{ color: 'var(--text-muted)' }}>
                      <span>
                        {offlineAsr.downloadedMb.toFixed(1)} MB / {offlineAsr.totalMb.toFixed(1)} MB
                      </span>
                      <span>{offlineAsr.percent}%</span>
                    </div>
                  </div>
                )}

                {offlineAsr.error && (
                  <div className="text-[11px]" style={{ color: '#DC2626' }}>
                    {offlineAsr.error}
                  </div>
                )}
              </div>

              <div
                className="pt-2.5 flex items-center justify-between gap-3"
                style={{ borderTop: '1px solid var(--border-subtle)' }}
              >
                <div className="space-y-0.5">
                  <div className="text-xs font-medium flex items-center gap-1.5" style={{ color: 'var(--text-primary)' }}>
                    <Layers className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
                    安卓系统桌面全局悬浮灵动球
                  </div>
                  <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    允许在其他应用上方悬浮灵动球，点击直接呼出语音规划
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleToggleNativeFloatingOrb}
                  className="min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-medium cursor-pointer whitespace-nowrap shrink-0"
                  style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-text)' }}
                >
                  {floatingOrbActive ? '关闭悬浮球' : '开启悬浮球'}
                </button>
              </div>
            </>
          )}
        </section>

        {/* Section 2: Local-First Storage & JSON Backup */}
        <section
          className="rounded-2xl p-4 space-y-3"
          style={{
            backgroundColor: 'var(--bg-canvas)',
            border: '1px solid var(--border-subtle)',
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
              <HardDrive className="w-4 h-4" style={{ color: 'var(--accent)' }} />
              <span>本机数据（IndexedDB 持久化）</span>
            </div>
            <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
              {isPersistentStorage ? '已防系统清理' : '已本地保存'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-mono-tabular" style={{ color: 'var(--text-secondary)' }}>
            <span>闹钟 {alarmCount}</span>
            <span aria-hidden="true">·</span>
            <span>日程 {scheduleCount}</span>
            <span aria-hidden="true">·</span>
            <span>便签与条目 {noteCount}</span>
            <span aria-hidden="true">·</span>
            <span>更新于 {formatTime(lastLocalSavedAt)}</span>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              onClick={onExportLocalJson}
              className="min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-medium flex items-center gap-1.5 cursor-pointer"
              style={{
                backgroundColor: 'var(--bg-surface)',
                border: '1px solid var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            >
              <Download className="w-3.5 h-3.5" />
              导出本地文件 (.json)
            </button>

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-medium flex items-center gap-1.5 cursor-pointer"
              style={{
                backgroundColor: 'var(--bg-surface)',
                border: '1px solid var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            >
              <Upload className="w-3.5 h-3.5" />
              从本地文件恢复
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              onChange={handleFileChange}
              className="hidden"
            />
          </div>
        </section>

        {/* Section 3: Optional Firebase Cloud Backup */}
        <section
          className="rounded-2xl p-4 space-y-3.5"
          style={{
            backgroundColor: 'var(--bg-canvas)',
            border: '1px solid var(--border-subtle)',
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
              <CloudUpload className="w-4 h-4" style={{ color: 'var(--accent)' }} />
              <span>Firebase 云端备份（可选）</span>
            </div>
            {user && (
              <span className="text-xs font-mono-tabular" style={{ color: 'var(--text-muted)' }}>
                上次：{formatTime(lastCloudBackupAt)}
              </span>
            )}
          </div>

          {!user ? (
            <div className="space-y-3">
              <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                不登录也可离线使用全部核心功能。需要换机或云端容灾时，再按需登录 Google 备份到 Firebase。
              </p>
              <button
                type="button"
                disabled={authLoading || !isOnline}
                onClick={() => void onSignInGoogle()}
                className="min-h-[44px] w-full px-4 py-2.5 rounded-xl text-sm font-medium flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-text)' }}
              >
                {authLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <CloudUpload className="w-4 h-4" />}
                {!isOnline ? '当前离线，联网后可连接云备份' : authLoading ? '正在连接 Google...' : '登录 Google 开启可选备份'}
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="truncate" style={{ color: 'var(--text-secondary)' }}>
                  已连接：{user.displayName || user.email}
                </span>
                <button
                  type="button"
                  onClick={() => void onSignOutGoogle()}
                  className="inline-flex items-center gap-1 underline cursor-pointer shrink-0"
                  style={{ color: 'var(--text-muted)' }}
                >
                  <LogOut className="w-3.5 h-3.5" />
                  断开账号
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  disabled={cloudBusy || !isOnline}
                  onClick={() => void onBackupToCloud()}
                  className="min-h-[44px] px-4 py-2.5 rounded-xl text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                  style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-text)' }}
                >
                  {cloudBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CloudUpload className="w-3.5 h-3.5" />}
                  立即备份到 Firebase
                </button>

                <button
                  type="button"
                  disabled={cloudBusy || !isOnline}
                  onClick={() => void onRestoreFromCloud('merge')}
                  className="min-h-[44px] px-4 py-2.5 rounded-xl text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    border: '1px solid var(--border-subtle)',
                    color: 'var(--text-primary)',
                  }}
                >
                  <CloudDownload className="w-3.5 h-3.5" />
                  合并云端到本地
                </button>
              </div>

              <div className="flex items-center justify-between gap-3 pt-1">
                <div className="space-y-0.5">
                  <div className="text-xs font-medium" style={{ color: 'var(--text-primary)' }}>
                    联网时自动增量备份
                  </div>
                  <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    默认关闭；开启后本地修改将在联网空闲时自动备份
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={autoBackupEnabled}
                  aria-label="切换自动备份到 Firebase"
                  onClick={() => onToggleAutoBackup(!autoBackupEnabled)}
                  className="w-12 h-7 rounded-full p-1 transition-colors cursor-pointer shrink-0 flex items-center"
                  style={{
                    backgroundColor: autoBackupEnabled ? 'var(--accent)' : 'var(--bg-surface-muted)',
                  }}
                >
                  <span
                    className="w-5 h-5 rounded-full bg-white shadow-sm transition-transform"
                    style={{ transform: autoBackupEnabled ? 'translateX(20px)' : 'translateX(0px)' }}
                  />
                </button>
              </div>

              <div className="pt-1 flex justify-end">
                <button
                  type="button"
                  disabled={cloudBusy || !isOnline}
                  onClick={() => void onRestoreFromCloud('replace')}
                  className="text-[11px] underline cursor-pointer disabled:opacity-40"
                  style={{ color: 'var(--text-muted)' }}
                >
                  用云端备份完全覆盖本机数据
                </button>
              </div>
            </div>
          )}

          {cloudFeedback && (
            <div
              className="rounded-xl px-3.5 py-2 text-xs"
              style={{
                backgroundColor: 'var(--accent-soft)',
                color: 'var(--text-primary)',
              }}
            >
              {cloudFeedback}
            </div>
          )}
        </section>

        {/* Section 4: Android APK Build & PWA Installation */}
        <section
          className="rounded-2xl p-4 space-y-3"
          style={{
            backgroundColor: 'var(--bg-canvas)',
            border: '1px solid var(--border-subtle)',
          }}
        >
          <div className="flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
            <Smartphone className="w-4 h-4" style={{ color: 'var(--accent)' }} />
            <span>安卓安装与 APK 打包</span>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {!isNativeApk && !isInstalled && isInstallable && (
              <button
                type="button"
                onClick={() => void install()}
                className="min-h-[42px] px-4 py-2 rounded-xl text-xs font-medium flex items-center gap-1.5 cursor-pointer"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-text)' }}
              >
                <Smartphone className="w-3.5 h-3.5" />
                安装到手机桌面 (PWA)
              </button>
            )}

            {!isNativeApk && !isInstalled && !isInstallable && isIOS && (
              <button
                type="button"
                onClick={() => setShowIOSGuide((v) => !v)}
                className="min-h-[42px] px-3.5 py-2 rounded-xl text-xs font-medium cursor-pointer"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  border: '1px solid var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              >
                添加到主屏幕指引
              </button>
            )}

            {notifPerm !== 'unsupported' && (
              <button
                type="button"
                disabled={notifPerm === 'granted'}
                onClick={() => void handleRequestNotification()}
                className="min-h-[42px] px-3.5 py-2 rounded-xl text-xs font-medium flex items-center gap-1.5 cursor-pointer disabled:opacity-65"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  border: '1px solid var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              >
                <Bell className="w-3.5 h-3.5" />
                {notifPerm === 'granted'
                  ? '系统通知提醒已开启'
                  : notifPerm === 'denied'
                    ? '通知权限被拒（请在系统设置开启）'
                    : '开启安卓系统闹钟通知'}
              </button>
            )}
          </div>

          {!isNativeApk && (
            <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
              原生 APK 源码已就绪于项目 <code className="font-mono-tabular">android/</code> 目录（内置系统级全局悬浮灵动球、精确闹钟与本机语音识别）。同步到 GitHub 即可由 GitHub Actions 自动云端编译下载 APK，或用 Android Studio 直接构建。
            </p>
          )}

          {showIOSGuide && (
            <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
              在浏览器底部菜单点击「分享」图标，然后选择「添加到主屏幕」，即可全屏运行。
            </p>
          )}
        </section>
      </div>
    </div>
  );
};
