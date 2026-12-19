import { useCallback, useEffect, useState } from 'react';
import {
  cancelOfflineAsrModelDownload,
  deleteOfflineAsrModel,
  getOfflineAsrStatus,
  isRunningInsideAndroidApk,
  OfflineAsrStatus,
  startOfflineAsrModelDownload,
} from '../lib/androidBridge';

export interface OfflineAsrDownloadState {
  status: OfflineAsrStatus;
  percent: number;
  downloadedMb: number;
  totalMb: number;
  stage: string;
  error: string | null;
}

type Listener = () => void;

const listeners = new Set<Listener>();
let bridgeBound = false;

let sharedState: OfflineAsrDownloadState = {
  status: getOfflineAsrStatus(),
  percent: 0,
  downloadedMb: 0,
  totalMb: 66.5,
  stage: '',
  error: null,
};

function notifyListeners() {
  listeners.forEach((fn) => fn());
}

function refreshStatusFromNative() {
  sharedState = {
    ...sharedState,
    status: getOfflineAsrStatus(),
  };
  notifyListeners();
}

function ensureNativeCallbacksBound() {
  if (bridgeBound || typeof window === 'undefined') return;
  bridgeBound = true;

  window.__onOfflineModelProgress = (
    percent: number,
    downloadedMb: number,
    totalMb: number,
    stage: string,
  ) => {
    sharedState = {
      status: {
        ...sharedState.status,
        downloading: true,
      },
      percent: Math.max(0, Math.min(100, Math.round(percent))),
      downloadedMb: Number.isFinite(downloadedMb) ? downloadedMb : 0,
      totalMb: Number.isFinite(totalMb) && totalMb > 0 ? totalMb : 66.5,
      stage: stage || '正在下载中文离线语音包...',
      error: null,
    };
    notifyListeners();
  };

  window.__onOfflineModelComplete = () => {
    const fresh = getOfflineAsrStatus();
    sharedState = {
      status: {
        ...fresh,
        ready: true,
        downloading: false,
        source: fresh.source === 'none' ? 'downloaded' : fresh.source,
      },
      percent: 100,
      downloadedMb: fresh.sizeMb || sharedState.totalMb,
      totalMb: fresh.sizeMb || sharedState.totalMb,
      stage: '中文离线语音包已就绪，断网也可永久使用',
      error: null,
    };
    notifyListeners();
  };

  window.__onOfflineModelError = (reason: string) => {
    sharedState = {
      ...sharedState,
      status: {
        ...getOfflineAsrStatus(),
        downloading: false,
      },
      error: reason || '离线语音包下载失败，请检查网络后重试',
    };
    notifyListeners();
  };
}

export function useOfflineAsrModel() {
  const isNativeApk = isRunningInsideAndroidApk();
  const [state, setState] = useState<OfflineAsrDownloadState>(() => {
    ensureNativeCallbacksBound();
    return sharedState;
  });

  useEffect(() => {
    ensureNativeCallbacksBound();
    const handleChange = () => setState({ ...sharedState });
    listeners.add(handleChange);
    if (isNativeApk) {
      refreshStatusFromNative();
    }
    return () => {
      listeners.delete(handleChange);
    };
  }, [isNativeApk]);

  const startDownload = useCallback(() => {
    if (!isNativeApk) return false;
    sharedState = {
      ...sharedState,
      status: { ...sharedState.status, downloading: true },
      percent: 0,
      downloadedMb: 0,
      stage: '正在连接高速镜像节点...',
      error: null,
    };
    notifyListeners();
    const ok = startOfflineAsrModelDownload();
    if (!ok) {
      refreshStatusFromNative();
    }
    return ok;
  }, [isNativeApk]);

  const cancelDownload = useCallback(() => {
    cancelOfflineAsrModelDownload();
  }, []);

  const removeDownloadedModel = useCallback(() => {
    const ok = deleteOfflineAsrModel();
    sharedState = {
      status: getOfflineAsrStatus(),
      percent: 0,
      downloadedMb: 0,
      totalMb: 66.5,
      stage: '',
      error: null,
    };
    notifyListeners();
    return ok;
  }, []);

  return {
    isNativeApk,
    ...state,
    startDownload,
    cancelDownload,
    removeDownloadedModel,
    refreshStatus: refreshStatusFromNative,
  };
}
