import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Cpu, Download, Loader2, Mic, Send, Square, X } from 'lucide-react';
import { AppTab, formatLocalDate, formatLocalTime, ParsedVoiceResponse } from '../types';
import { playOrbCue, triggerHaptic } from '../lib/audio';
import { parseVoiceOnDevice } from '../lib/localVoiceParser';
import {
  cancelAndroidNativeSpeech,
  isRunningInsideAndroidApk,
  startAndroidNativeSpeech,
  stopAndroidNativeSpeech,
} from '../lib/androidBridge';
import { useOfflineAsrModel } from '../hooks/useOfflineAsrModel';

interface DynamicOrbProps {
  defaultLeadMinutes: number;
  isOnline: boolean;
  onDeviceOnly: boolean;
  onParsedResult: (result: ParsedVoiceResponse) => Promise<void>;
  onNavigateTab: (tab: AppTab) => void;
}

interface SpeechRecognitionAlternative {
  transcript: string;
}

interface SpeechRecognitionResult {
  isFinal: boolean;
  0: SpeechRecognitionAlternative;
}

interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResult>;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  onend?: (() => void) | null;
  start: () => void;
  stop: () => void;
}

const QUICK_PROMPTS = [
  '下午两点有个会议',
  '下周三上午6点有约定',
  '半小时后提醒我关火',
  '下班买牛奶和咖啡豆，贴个桌面便签',
];

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const res = typeof reader.result === 'string' ? reader.result : '';
      const base64 = res.includes(',') ? res.split(',')[1] : res;
      resolve(base64);
    };
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

function createAndroidSafeRecorder(stream: MediaStream): MediaRecorder {
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
  ];
  for (const mime of candidates) {
    try {
      if (typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(mime)) {
        return new MediaRecorder(stream, { mimeType: mime });
      }
    } catch {
      // Try next candidate
    }
  }
  return new MediaRecorder(stream);
}

export const DynamicOrb: React.FC<DynamicOrbProps> = ({
  defaultLeadMinutes,
  isOnline,
  onDeviceOnly,
  onParsedResult,
  onNavigateTab,
}) => {
  const isNativeApk = isRunningInsideAndroidApk();
  const offlineAsr = useOfflineAsrModel();
  const hasOfflineAsr = offlineAsr.status.ready;
  const preferLocalEngine = onDeviceOnly || isNativeApk || !isOnline;

  const getSafeBounds = useCallback(() => {
    if (typeof window === 'undefined') {
      return { maxX: 1120, maxY: 620, minY: 76, vw: 1200, vh: 760 };
    }
    const vw = window.visualViewport?.width ?? window.innerWidth;
    const vh = window.visualViewport?.height ?? window.innerHeight;
    const isMobile = vw < 768;
    const bottomReserve = isMobile ? 148 : 96;
    return {
      vw,
      vh,
      minY: 72,
      maxX: Math.max(14, vw - 78),
      maxY: Math.max(88, vh - bottomReserve),
    };
  }, []);

  const [orbPos, setOrbPos] = useState<{ x: number; y: number }>(() => {
    const b = getSafeBounds();
    return { x: b.maxX, y: b.maxY };
  });

  const [viewportMetrics, setViewportMetrics] = useState<{ vw: number; vh: number; offsetTop: number }>(() => ({
    vw: typeof window !== 'undefined' ? (window.visualViewport?.width ?? window.innerWidth) : 1200,
    vh: typeof window !== 'undefined' ? (window.visualViewport?.height ?? window.innerHeight) : 760,
    offsetTop: typeof window !== 'undefined' ? (window.visualViewport?.offsetTop ?? 0) : 0,
  }));

  const [panelOpen, setPanelOpen] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [liveCaption, setLiveCaption] = useState('');
  const [manualText, setManualText] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<ParsedVoiceResponse | null>(null);
  const [audioBars, setAudioBars] = useState<number[]>([0.2, 0.35, 0.25, 0.4, 0.3, 0.22, 0.32, 0.2]);
  const [isDraggingOrb, setIsDraggingOrb] = useState(false);

  const dragRef = useRef<{
    active: boolean;
    moved: boolean;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
  }>({
    active: false,
    moved: false,
    startClientX: 0,
    startClientY: 0,
    origX: 0,
    origY: 0,
  });

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);
  const speechRecRef = useRef<SpeechRecognitionLike | null>(null);
  const liveCaptionRef = useRef<string>('');
  const pushedHistoryRef = useRef(false);
  const usingNativeSpeechRef = useRef(false);
  const nativeStopTimerRef = useRef<number | null>(null);
  const manualInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const syncViewport = () => {
      const b = getSafeBounds();
      setViewportMetrics({
        vw: b.vw,
        vh: b.vh,
        offsetTop: window.visualViewport?.offsetTop ?? 0,
      });
      setOrbPos((prev) => ({
        x: Math.min(Math.max(14, prev.x), b.maxX),
        y: Math.min(Math.max(b.minY, prev.y), b.maxY),
      }));
    };

    window.addEventListener('resize', syncViewport);
    window.visualViewport?.addEventListener('resize', syncViewport);
    window.visualViewport?.addEventListener('scroll', syncViewport);
    return () => {
      window.removeEventListener('resize', syncViewport);
      window.visualViewport?.removeEventListener('resize', syncViewport);
      window.visualViewport?.removeEventListener('scroll', syncViewport);
    };
  }, [getSafeBounds]);

  const cleanupAudioHardware = useCallback(() => {
    if (usingNativeSpeechRef.current) {
      cancelAndroidNativeSpeech();
      usingNativeSpeechRef.current = false;
    }
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (nativeStopTimerRef.current !== null) {
      window.clearTimeout(nativeStopTimerRef.current);
      nativeStopTimerRef.current = null;
    }
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (speechRecRef.current) {
      try {
        speechRecRef.current.stop();
      } catch {
        // ignore
      }
      speechRecRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    analyserRef.current = null;
    setAudioBars([0.2, 0.35, 0.25, 0.4, 0.3, 0.22, 0.32, 0.2]);
  }, []);

  useEffect(() => {
    return () => {
      cleanupAudioHardware();
    };
  }, [cleanupAudioHardware]);

  // Process utterance: On-Device-First when in APK / On-Device mode / Offline, or Cloud Gemini when online in Web mode
  const processUtterance = useCallback(
    async (payload: { audioBase64?: string; mimeType?: string; text?: string }) => {
      setIsProcessing(true);
      setErrorMsg(null);

      // Pure On-Device Execution Path (0ms network latency, works inside standalone Android APK)
      if (preferLocalEngine) {
        if (payload.text && payload.text.trim()) {
          const localParsed = parseVoiceOnDevice(payload.text, defaultLeadMinutes);
          setLastResult(localParsed);
          await onParsedResult(localParsed);
          playOrbCue('success');
        } else {
          setErrorMsg('本机未捕获到清晰语音转写，请靠近麦克风重试，或直接输入/点击下方示例。');
        }
        setIsProcessing(false);
        return;
      }

      // Online Web Enhancement Path (Gemini audio transcription + structured intent)
      try {
        const now = new Date();
        const res = await fetch('/api/voice/parse', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...payload,
            clientLocalDate: formatLocalDate(now),
            clientLocalTime: formatLocalTime(now),
            clientWeekday: now.getDay(),
            defaultLeadMinutes,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || '语音解析失败，请稍后重试。');
        }
        const parsed = data as ParsedVoiceResponse;
        setLastResult(parsed);
        await onParsedResult(parsed);
        playOrbCue('success');
      } catch (err) {
        const isNetworkError = err instanceof TypeError;
        if (isNetworkError && payload.text) {
          const localParsed = parseVoiceOnDevice(payload.text, defaultLeadMinutes);
          setLastResult(localParsed);
          await onParsedResult(localParsed);
          playOrbCue('success');
        } else {
          setErrorMsg(err instanceof Error ? err.message : '解析请求失败，请检查网络或切换本机引擎。');
        }
      } finally {
        setIsProcessing(false);
      }
    },
    [preferLocalEngine, defaultLeadMinutes, onParsedResult],
  );

  // Register Android Native Bridge speech & floating-orb callbacks when inside APK
  useEffect(() => {
    window.__onNativeSpeechPartial = (text: string) => {
      liveCaptionRef.current = text;
      setLiveCaption(text);
    };
    window.__onNativeSpeechRms = (level: number) => {
      const clamped = Math.max(0.14, Math.min(1, Number(level) || 0.16));
      setAudioBars([
        Math.max(0.14, clamped * 0.65),
        Math.max(0.16, clamped * 0.88),
        Math.min(1, clamped * 1.05),
        Math.min(1, clamped * 0.95),
        Math.min(1, clamped * 1.08),
        Math.max(0.16, clamped * 0.85),
        Math.max(0.14, clamped * 0.72),
        Math.max(0.14, clamped * 0.55),
      ]);
    };
    window.__onNativeSpeechResult = (text: string) => {
      usingNativeSpeechRef.current = false;
      setIsRecording(false);
      if (nativeStopTimerRef.current !== null) {
        window.clearTimeout(nativeStopTimerRef.current);
        nativeStopTimerRef.current = null;
      }
      if (timerRef.current !== null) {
        window.clearInterval(timerRef.current);
        timerRef.current = null;
      }
      setAudioBars([0.2, 0.35, 0.25, 0.4, 0.3, 0.22, 0.32, 0.2]);
      const clean = text.trim();
      if (clean) {
        liveCaptionRef.current = clean;
        setLiveCaption(clean);
        void processUtterance({ text: clean });
      } else {
        setErrorMsg('未识别到语音内容，请再试一次。');
      }
    };
    window.__onNativeSpeechError = (reason: string) => {
      usingNativeSpeechRef.current = false;
      setIsRecording(false);
      if (nativeStopTimerRef.current !== null) {
        window.clearTimeout(nativeStopTimerRef.current);
        nativeStopTimerRef.current = null;
      }
      if (timerRef.current !== null) {
        window.clearInterval(timerRef.current);
        timerRef.current = null;
      }
      setAudioBars([0.2, 0.35, 0.25, 0.4, 0.3, 0.22, 0.32, 0.2]);
      setErrorMsg(reason || '安卓本机语音识别未启动，您可以直接输入文字指令。');
      if (reason && reason.includes('输入法')) {
        window.setTimeout(() => manualInputRef.current?.focus(), 120);
      }
    };
    window.__onNativeSpeechCancelled = () => {
      usingNativeSpeechRef.current = false;
      setIsRecording(false);
      if (nativeStopTimerRef.current !== null) {
        window.clearTimeout(nativeStopTimerRef.current);
        nativeStopTimerRef.current = null;
      }
      if (timerRef.current !== null) {
        window.clearInterval(timerRef.current);
        timerRef.current = null;
      }
      setAudioBars([0.2, 0.35, 0.25, 0.4, 0.3, 0.22, 0.32, 0.2]);
    };
    window.__onNativeOrbTrigger = () => {
      setPanelOpen(true);
    };
    return () => {
      delete window.__onNativeSpeechPartial;
      delete window.__onNativeSpeechRms;
      delete window.__onNativeSpeechResult;
      delete window.__onNativeSpeechError;
      delete window.__onNativeSpeechCancelled;
      delete window.__onNativeOrbTrigger;
    };
  }, [processUtterance]);

  // Android Hardware Back Button closes voice panel cleanly
  useEffect(() => {
    if (!panelOpen) {
      pushedHistoryRef.current = false;
      return;
    }
    try {
      window.history.pushState({ orbPanel: true }, '');
      pushedHistoryRef.current = true;
    } catch {
      // ignore
    }
    const handlePopState = () => {
      pushedHistoryRef.current = false;
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.onstop = null;
        mediaRecorderRef.current.stop();
      }
      cleanupAudioHardware();
      setIsRecording(false);
      setPanelOpen(false);
    };
    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
    };
  }, [panelOpen, cleanupAudioHardware]);

  const startRecording = useCallback(async () => {
    setErrorMsg(null);
    setLastResult(null);
    setLiveCaption('');
    liveCaptionRef.current = '';
    setRecordSeconds(0);

    // 1. If running inside our native Android APK, invoke built-in Offline Chinese ASR (Sherpa-ONNX) directly!
    if (isNativeApk && startAndroidNativeSpeech()) {
      usingNativeSpeechRef.current = true;
      setIsRecording(true);
      playOrbCue('start');
      timerRef.current = window.setInterval(() => {
        setRecordSeconds((s) => s + 1);
      }, 1000);
      return;
    }

    // 2. Web / Android Chrome PWA path
    const SpeechRecCtor =
      (window as unknown as { SpeechRecognition?: new () => SpeechRecognitionLike }).SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => SpeechRecognitionLike }).webkitSpeechRecognition;

    // Pure on-device mode with Web Speech API (no audio upload needed)
    if (preferLocalEngine && SpeechRecCtor && !navigator.mediaDevices?.getUserMedia) {
      try {
        const rec = new SpeechRecCtor();
        rec.lang = 'zh-CN';
        rec.continuous = false;
        rec.interimResults = true;
        rec.onresult = (event) => {
          const pieces: string[] = [];
          for (let i = 0; i < event.results.length; i++) {
            const txt = (event.results[i][0]?.transcript ?? '').trim();
            if (txt && pieces[pieces.length - 1] !== txt) pieces.push(txt);
          }
          const combined = pieces.join('');
          liveCaptionRef.current = combined;
          setLiveCaption(combined);
        };
        rec.onend = () => {
          setIsRecording(false);
          cleanupAudioHardware();
          if (liveCaptionRef.current) {
            void processUtterance({ text: liveCaptionRef.current });
          }
        };
        rec.onerror = () => {
          setIsRecording(false);
          cleanupAudioHardware();
        };
        rec.start();
        speechRecRef.current = rec;
        setIsRecording(true);
        playOrbCue('start');
        return;
      } catch {
        // fall through to mic capture
      }
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      setErrorMsg('当前环境未开放麦克风接口，您可以直接在下方输入或点击快捷指令（全本机解析）。');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      mediaStreamRef.current = stream;

      const AudioCtx =
        window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        const ctx = new AudioCtx();
        audioCtxRef.current = ctx;
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 64;
        source.connect(analyser);
        analyserRef.current = analyser;

        const freqData = new Uint8Array(analyser.frequencyBinCount);
        const pump = () => {
          if (!analyserRef.current) return;
          analyserRef.current.getByteFrequencyData(freqData);
          const nextBars: number[] = [];
          for (let i = 0; i < 8; i++) {
            const val = freqData[i * 2 + 1] ?? 0;
            nextBars.push(Math.max(0.16, Math.min(1, val / 190)));
          }
          setAudioBars(nextBars);
          rafRef.current = requestAnimationFrame(pump);
        };
        rafRef.current = requestAnimationFrame(pump);
      }

      if (SpeechRecCtor) {
        try {
          const rec = new SpeechRecCtor();
          rec.lang = 'zh-CN';
          rec.continuous = true;
          rec.interimResults = true;
          rec.onresult = (event) => {
            const pieces: string[] = [];
            for (let i = 0; i < event.results.length; i++) {
              const txt = (event.results[i][0]?.transcript ?? '').trim();
              if (txt && pieces[pieces.length - 1] !== txt) {
                pieces.push(txt);
              }
            }
            const combined = pieces.join('');
            liveCaptionRef.current = combined;
            setLiveCaption(combined);
          };
          rec.onerror = () => {};
          rec.start();
          speechRecRef.current = rec;
        } catch {
          // ignore
        }
      }

      const recorder = createAndroidSafeRecorder(stream);
      audioChunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) {
          audioChunksRef.current.push(e.data);
        }
      };

      recorder.onstop = async () => {
        const mimeType = recorder.mimeType || 'audio/webm';
        const blob = new Blob(audioChunksRef.current, { type: mimeType });
        const fallbackCaption = liveCaptionRef.current;
        cleanupAudioHardware();

        if (blob.size < 400 && !fallbackCaption) {
          setErrorMsg('录音时间过短，请靠近麦克风多说几个字，或直接输入指令。');
          return;
        }

        try {
          const audioBase64 = !preferLocalEngine && blob.size >= 400 ? await blobToBase64(blob) : undefined;
          await processUtterance({
            audioBase64,
            mimeType,
            text: fallbackCaption || undefined,
          });
        } catch {
          setErrorMsg('音频处理失败，请重试。');
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start(250);
      setIsRecording(true);
      playOrbCue('start');

      timerRef.current = window.setInterval(() => {
        setRecordSeconds((s) => s + 1);
      }, 1000);
    } catch {
      cleanupAudioHardware();
      setIsRecording(false);
      setErrorMsg('未能获取麦克风权限。请在手机浏览器或系统设置允许麦克风访问，或直接输入/点击下方示例。');
    }
  }, [isNativeApk, preferLocalEngine, cleanupAudioHardware, processUtterance]);

  const stopRecording = useCallback(() => {
    setIsRecording(false);
    playOrbCue('stop');
    if (usingNativeSpeechRef.current) {
      stopAndroidNativeSpeech();
      usingNativeSpeechRef.current = false;
      if (timerRef.current !== null) {
        window.clearInterval(timerRef.current);
        timerRef.current = null;
      }
      const pendingPartial = liveCaptionRef.current.trim();
      if (pendingPartial) {
        nativeStopTimerRef.current = window.setTimeout(() => {
          nativeStopTimerRef.current = null;
          void processUtterance({ text: pendingPartial });
        }, 700);
      }
      return;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    } else {
      cleanupAudioHardware();
      if (liveCaptionRef.current) {
        void processUtterance({ text: liveCaptionRef.current });
      }
    }
  }, [cleanupAudioHardware, processUtterance]);

  const cancelRecording = useCallback(() => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.onstop = null;
      mediaRecorderRef.current.stop();
    }
    cleanupAudioHardware();
    setIsRecording(false);
    setRecordSeconds(0);
  }, [cleanupAudioHardware]);

  const handleOrbClick = useCallback(() => {
    triggerHaptic(14);
    if (!panelOpen) {
      setPanelOpen(true);
      void startRecording();
      return;
    }
    if (isRecording) {
      stopRecording();
    } else if (!isProcessing) {
      void startRecording();
    }
  }, [panelOpen, isRecording, isProcessing, startRecording, stopRecording]);

  const handlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      active: true,
      moved: false,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: orbPos.x,
      origY: orbPos.y,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!dragRef.current.active) return;
    const dx = e.clientX - dragRef.current.startClientX;
    const dy = e.clientY - dragRef.current.startClientY;
    if (Math.hypot(dx, dy) > 8) {
      dragRef.current.moved = true;
      setIsDraggingOrb(true);
    }
    if (dragRef.current.moved) {
      const b = getSafeBounds();
      const nextX = Math.min(Math.max(14, dragRef.current.origX + dx), b.maxX);
      const nextY = Math.min(Math.max(b.minY, dragRef.current.origY + dy), b.maxY);
      setOrbPos({ x: nextX, y: nextY });
    }
  };

  const handlePointerUp = () => {
    const wasMoved = dragRef.current.moved;
    dragRef.current.active = false;
    dragRef.current.moved = false;
    setIsDraggingOrb(false);

    if (wasMoved) {
      const b = getSafeBounds();
      if (b.vw < 768) {
        setOrbPos((prev) => ({
          x: prev.x + 32 < b.vw / 2 ? 14 : b.maxX,
          y: Math.min(Math.max(b.minY, prev.y), b.maxY),
        }));
      }
    } else {
      handleOrbClick();
    }
  };

  const handleTextSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = manualText.trim();
    if (!trimmed || isProcessing) return;
    if (isRecording) cancelRecording();
    setManualText('');
    await processUtterance({ text: trimmed });
  };

  const handleQuickPrompt = async (phrase: string) => {
    if (isProcessing) return;
    if (isRecording) cancelRecording();
    await processUtterance({ text: phrase });
  };

  const handleClosePanel = () => {
    if (isRecording) cancelRecording();
    setPanelOpen(false);
    setErrorMsg(null);
    if (pushedHistoryRef.current) {
      pushedHistoryRef.current = false;
      try {
        window.history.back();
      } catch {
        // ignore
      }
    }
  };

  const panelStyle: React.CSSProperties = (() => {
    const { vw, vh, offsetTop } = viewportMetrics;
    const isMobile = vw < 640;
    const panelWidth = isMobile ? vw - 24 : Math.min(392, vw - 24);
    const maxHeight = Math.max(240, vh - 96);

    if (isMobile) {
      return {
        left: 12,
        top: Math.max(offsetTop + 12, offsetTop + vh - Math.min(430, maxHeight) - 12),
        width: panelWidth,
        maxHeight,
      };
    }

    const preferLeft = orbPos.x + 68 - panelWidth;
    const clampedLeft = Math.min(Math.max(12, preferLeft), vw - panelWidth - 12);
    const placeAbove = orbPos.y > 410;
    const topPos = placeAbove ? Math.max(72, orbPos.y - 400) : Math.min(vh - 380, orbPos.y + 82);
    return {
      left: clampedLeft,
      top: topPos,
      width: panelWidth,
      maxHeight,
    };
  })();

  const formattedTimer = `${String(Math.floor(recordSeconds / 60)).padStart(2, '0')}:${String(recordSeconds % 60).padStart(2, '0')}`;

  return (
    <>
      {panelOpen && (
        <div
          className="fixed z-50 rounded-3xl p-5 backdrop-blur-xl animate-sheet-enter shadow-2xl overflow-y-auto"
          style={{
            ...panelStyle,
            backgroundColor: 'var(--bg-glass)',
            border: '1px solid var(--border-strong)',
          }}
        >
          <div className="flex items-center justify-between gap-3 mb-4">
            <div>
              <h3 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                {isRecording ? '正在聆听语音指令' : isProcessing ? '正在智能规划...' : '灵动球语音助手'}
              </h3>
              <p className="text-xs mt-0.5 flex items-center gap-1.5" style={{ color: 'var(--text-muted)' }}>
                {hasOfflineAsr ? (
                  <>
                    <Cpu className="w-3 h-3 shrink-0" />
                    <span>
                      {offlineAsr.status.source === 'downloaded'
                        ? '已下载中文离线语音包 · 断网可用'
                        : '内置中文离线语音包 · 断网可用'}
                    </span>
                  </>
                ) : preferLocalEngine ? (
                  <>
                    <Cpu className="w-3 h-3 shrink-0" />
                    <span>手机端本地引擎 · 零服务器秒级规划</span>
                  </>
                ) : (
                  <span>云端增强识别 · 自动回落手机本地引擎</span>
                )}
              </p>
            </div>
            <button
              type="button"
              onClick={handleClosePanel}
              aria-label="关闭录音面板"
              className="w-10 h-10 rounded-full flex items-center justify-center transition-colors cursor-pointer shrink-0"
              style={{
                backgroundColor: 'var(--bg-surface-muted)',
                color: 'var(--text-secondary)',
              }}
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div
            className="rounded-2xl p-4 mb-4 flex flex-col items-center justify-center gap-3"
            style={{
              backgroundColor: 'var(--bg-surface)',
              border: '1px solid var(--border-subtle)',
            }}
          >
            {isRecording ? (
              <>
                <div className="flex items-center justify-center gap-1.5 h-10">
                  {audioBars.map((level, i) => (
                    <span
                      key={i}
                      className="w-1.5 rounded-full transition-transform duration-100"
                      style={{
                        height: '36px',
                        transform: `scaleY(${level})`,
                        backgroundColor: 'var(--accent)',
                      }}
                    />
                  ))}
                </div>
                <div className="flex items-center gap-3">
                  <span className="font-mono-tabular text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                    {formattedTimer}
                  </span>
                  <button
                    type="button"
                    onClick={stopRecording}
                    className="min-h-[40px] px-4 py-2 rounded-xl text-xs font-medium flex items-center gap-1.5 cursor-pointer transition-transform active:scale-95"
                    style={{
                      backgroundColor: 'var(--accent)',
                      color: 'var(--accent-text)',
                    }}
                  >
                    <Square className="w-3 h-3 fill-current" />
                    结束并规划
                  </button>
                </div>
                {liveCaption && (
                  <p className="text-xs text-center leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                    “{liveCaption}”
                  </p>
                )}
              </>
            ) : isProcessing ? (
              <div className="py-3 flex flex-col items-center gap-2">
                <Loader2 className="w-6 h-6 animate-spin" style={{ color: 'var(--accent)' }} />
                <span className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                  正在自动规划并存入本机...
                </span>
              </div>
            ) : (
              <div className="w-full flex items-center justify-between gap-3">
                <span className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                  点击开始语音，或直接输入自然语言
                </span>
                <button
                  type="button"
                  onClick={() => void startRecording()}
                  className="min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-medium flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-transform active:scale-95"
                  style={{
                    backgroundColor: 'var(--accent)',
                    color: 'var(--accent-text)',
                  }}
                >
                  <Mic className="w-3.5 h-3.5" />
                  开始录音
                </button>
              </div>
            )}
          </div>

          {isNativeApk && !hasOfflineAsr && (
            <div
              className="rounded-2xl p-3.5 mb-3 space-y-2.5"
              style={{
                backgroundColor: 'var(--accent-soft)',
                border: '1px solid var(--border-subtle)',
              }}
            >
              {offlineAsr.status.downloading ? (
                <>
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-medium truncate" style={{ color: 'var(--text-primary)' }}>
                      {offlineAsr.stage || '正在下载中文离线语音包...'}
                    </span>
                    <button
                      type="button"
                      onClick={offlineAsr.cancelDownload}
                      className="text-[11px] underline cursor-pointer shrink-0"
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
                  <div className="flex items-center justify-between text-[11px] font-mono-tabular" style={{ color: 'var(--text-secondary)' }}>
                    <span>
                      {offlineAsr.downloadedMb.toFixed(1)} MB / {offlineAsr.totalMb.toFixed(1)} MB
                    </span>
                    <span>{offlineAsr.percent}%</span>
                  </div>
                </>
              ) : (
                <div className="flex items-center justify-between gap-2.5">
                  <div className="space-y-0.5 min-w-0">
                    <div className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                      下载中文离线语音包（约 66MB）
                    </div>
                    <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                      下载一次后永久断网可用，不依赖手机自带语音服务
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={!isOnline}
                    onClick={() => offlineAsr.startDownload()}
                    className="min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-medium flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
                    style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-text)' }}
                  >
                    <Download className="w-3.5 h-3.5" />
                    {isOnline ? '一键下载' : '需联网'}
                  </button>
                </div>
              )}

              {offlineAsr.error && (
                <div className="text-[11px] leading-relaxed" style={{ color: '#DC2626' }}>
                  {offlineAsr.error}
                </div>
              )}
            </div>
          )}

          {errorMsg && (
            <div
              className="rounded-xl px-3.5 py-2.5 mb-3 text-xs leading-relaxed"
              style={{
                backgroundColor: 'rgba(220, 38, 38, 0.10)',
                color: '#DC2626',
              }}
            >
              {errorMsg}
            </div>
          )}

          {lastResult && !isRecording && !isProcessing && (
            <div
              className="rounded-xl p-3.5 mb-3 space-y-2 animate-spring-enter"
              style={{
                backgroundColor: 'var(--accent-soft)',
                border: '1px solid var(--border-subtle)',
              }}
            >
              <div className="text-xs" style={{ color: 'var(--text-muted)' }}>
                识别内容：“{lastResult.transcript}”
              </div>
              <div className="text-sm font-medium leading-snug" style={{ color: 'var(--text-primary)' }}>
                {lastResult.reply}
              </div>
              <div className="flex flex-wrap items-center gap-3 pt-1 text-xs font-medium">
                {lastResult.alarms.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      onNavigateTab('alarms');
                      handleClosePanel();
                    }}
                    className="underline underline-offset-4 cursor-pointer"
                    style={{ color: 'var(--accent)' }}
                  >
                    查看闹钟 ({lastResult.alarms.length})
                  </button>
                )}
                {lastResult.schedules.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      onNavigateTab('schedule');
                      handleClosePanel();
                    }}
                    className="underline underline-offset-4 cursor-pointer"
                    style={{ color: 'var(--accent)' }}
                  >
                    查看日程 ({lastResult.schedules.length})
                  </button>
                )}
                {lastResult.notes.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      onNavigateTab(lastResult.notes[0].mode === 'sticky' ? 'desktop' : 'entries');
                      handleClosePanel();
                    }}
                    className="underline underline-offset-4 cursor-pointer"
                    style={{ color: 'var(--accent)' }}
                  >
                    查看便签 ({lastResult.notes.length})
                  </button>
                )}
              </div>
            </div>
          )}

          <form onSubmit={handleTextSubmit} className="flex items-center gap-2 mb-3">
            <input
              ref={manualInputRef}
              type="text"
              value={manualText}
              onChange={(e) => setManualText(e.target.value)}
              placeholder="输入指令，如：下午两点有个会议"
              className="flex-1 min-w-0 min-h-[44px] px-3.5 py-2.5 rounded-xl text-sm outline-none"
              style={{
                backgroundColor: 'var(--bg-surface)',
                border: '1px solid var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            />
            <button
              type="submit"
              disabled={!manualText.trim() || isProcessing}
              aria-label="发送指令"
              className="w-11 h-11 rounded-xl flex items-center justify-center cursor-pointer disabled:opacity-40 transition-transform active:scale-95 shrink-0"
              style={{
                backgroundColor: 'var(--accent)',
                color: 'var(--accent-text)',
              }}
            >
              <Send className="w-4 h-4" />
            </button>
          </form>

          <div className="space-y-1.5">
            <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              快捷指令体验
            </div>
            <div className="grid grid-cols-1 gap-1.5">
              {QUICK_PROMPTS.map((phrase) => (
                <button
                  key={phrase}
                  type="button"
                  disabled={isProcessing}
                  onClick={() => void handleQuickPrompt(phrase)}
                  className="text-left text-xs min-h-[38px] px-3 py-1.5 rounded-xl transition-colors cursor-pointer truncate"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    border: '1px solid var(--border-subtle)',
                    color: 'var(--text-secondary)',
                  }}
                >
                  “{phrase}”
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      <div
        className={`fixed z-40 android-no-callout ${
          panelOpen && viewportMetrics.vw < 640 ? 'opacity-0 pointer-events-none scale-75' : 'opacity-100 scale-100'
        }`}
        style={{
          left: orbPos.x,
          top: orbPos.y,
          transition: isDraggingOrb
            ? 'none'
            : 'left 220ms cubic-bezier(0.16, 1, 0.3, 1), top 220ms cubic-bezier(0.16, 1, 0.3, 1), opacity 180ms ease, transform 180ms ease',
        }}
      >
        {isRecording && (
          <>
            <span
              className="pointer-events-none absolute inset-0 rounded-full orb-recording-ring-1"
              style={{ border: '2px solid var(--accent)' }}
            />
            <span
              className="pointer-events-none absolute inset-0 rounded-full orb-recording-ring-2"
              style={{ border: '2px solid var(--orb-2)' }}
            />
            <span
              className="pointer-events-none absolute inset-0 rounded-full orb-recording-ring-3"
              style={{ border: '2px solid var(--orb-3)' }}
            />
          </>
        )}

        <button
          type="button"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onContextMenu={(e) => e.preventDefault()}
          aria-label={isRecording ? '停止录音并规划' : '点击灵动球开始语音录音，可拖动位置'}
          title="点击录音 · 拖拽移动灵动球"
          className="relative w-16 h-16 rounded-full orb-shell flex items-center justify-center overflow-hidden cursor-grab active:cursor-grabbing focus-visible:outline-2 focus-visible:outline-offset-4 android-no-callout"
        >
          <span className="pointer-events-none absolute -inset-3 opacity-80 blur-md orb-aurora-layer" />
          <span
            className="pointer-events-none absolute inset-1 rounded-full"
            style={{
              background:
                'radial-gradient(circle at 32% 24%, rgba(255,255,255,0.48), rgba(255,255,255,0.06) 52%, transparent 72%)',
            }}
          />
          <span className="relative z-10 text-white drop-shadow-sm flex items-center justify-center">
            {isProcessing ? (
              <Loader2 className="w-6 h-6 animate-spin" />
            ) : isRecording ? (
              <Square className="w-5 h-5 fill-current" />
            ) : (
              <Mic className="w-6 h-6" />
            )}
          </span>
        </button>
      </div>
    </>
  );
};
