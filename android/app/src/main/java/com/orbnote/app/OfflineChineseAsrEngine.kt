package com.orbnote.app

import android.annotation.SuppressLint
import android.content.Context
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import com.k2fsa.sherpa.onnx.FeatureConfig
import com.k2fsa.sherpa.onnx.OnlineModelConfig
import com.k2fsa.sherpa.onnx.OnlineRecognizer
import com.k2fsa.sherpa.onnx.OnlineRecognizerConfig
import com.k2fsa.sherpa.onnx.OnlineTransducerModelConfig
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.sqrt

/**
 * 100% on-device offline Chinese + English streaming speech recognition engine
 * powered by Sherpa-ONNX (Streaming Zipformer int8) + Android AudioRecord.
 * Zero network calls, zero Google/vendor SpeechRecognizer dependencies.
 */
class OfflineChineseAsrEngine(private val context: Context) {

    private val initExecutor = Executors.newSingleThreadExecutor()
    private val initLock = Any()

    @Volatile
    private var recognizer: OnlineRecognizer? = null

    @Volatile
    private var initError: String? = null

    private val isRecording = AtomicBoolean(false)
    private val isCancelled = AtomicBoolean(false)

    @Volatile
    private var recordThread: Thread? = null

    fun hasBundledModel(): Boolean {
        return try {
            val files = context.assets.list(MODEL_DIR)?.toSet().orEmpty()
            files.contains(ENCODER_FILE) &&
                files.contains(DECODER_FILE) &&
                files.contains(JOINER_FILE) &&
                files.contains(TOKENS_FILE)
        } catch (_: Exception) {
            false
        }
    }

    fun warmUpAsync() {
        if (!hasBundledModel()) return
        initExecutor.execute {
            ensureRecognizerInitialized()
        }
    }

    private fun ensureRecognizerInitialized(): OnlineRecognizer? {
        recognizer?.let { return it }
        synchronized(initLock) {
            recognizer?.let { return it }
            if (!hasBundledModel()) {
                initError = "离线语音模型文件未内置"
                return null
            }
            return try {
                val modelConfig = OnlineModelConfig(
                    transducer = OnlineTransducerModelConfig(
                        encoder = "$MODEL_DIR/$ENCODER_FILE",
                        decoder = "$MODEL_DIR/$DECODER_FILE",
                        joiner = "$MODEL_DIR/$JOINER_FILE",
                    ),
                    tokens = "$MODEL_DIR/$TOKENS_FILE",
                    numThreads = 2,
                    provider = "cpu",
                )
                val config = OnlineRecognizerConfig(
                    featConfig = FeatureConfig(
                        sampleRate = SAMPLE_RATE,
                        featureDim = 80,
                    ),
                    modelConfig = modelConfig,
                    enableEndpoint = true,
                    decodingMethod = "greedy_search",
                )
                val instance = OnlineRecognizer(
                    assetManager = context.assets,
                    config = config,
                )
                recognizer = instance
                initError = null
                instance
            } catch (e: Throwable) {
                initError = "离线中文语音引擎初始化失败：${e.message ?: "未知错误"}"
                null
            }
        }
    }

    @SuppressLint("MissingPermission")
    fun startListening(
        onPartial: (String) -> Unit,
        onRms: (Float) -> Unit,
        onFinal: (String) -> Unit,
        onError: (String) -> Unit,
    ) {
        stopRecordingThreadOnly(cancel = true)

        isCancelled.set(false)
        isRecording.set(true)

        val worker = Thread {
            val engine = ensureRecognizerInitialized()
            if (engine == null) {
                isRecording.set(false)
                if (!isCancelled.get()) {
                    onError(initError ?: "内置离线中文语音引擎不可用，请重试或直接输入文字")
                }
                return@Thread
            }

            val minBufBytes = AudioRecord.getMinBufferSize(
                SAMPLE_RATE,
                AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT,
            )
            if (minBufBytes == AudioRecord.ERROR || minBufBytes == AudioRecord.ERROR_BAD_VALUE) {
                isRecording.set(false)
                if (!isCancelled.get()) {
                    onError("手机麦克风参数初始化失败，请检查录音权限")
                }
                return@Thread
            }

            val bufferBytes = maxOf(minBufBytes * 2, CHUNK_SAMPLES * 2 * 4)
            val audioRecord = createSafeAudioRecord(bufferBytes)
            if (audioRecord == null || audioRecord.state != AudioRecord.STATE_INITIALIZED) {
                audioRecord?.release()
                isRecording.set(false)
                if (!isCancelled.get()) {
                    onError("麦克风启动失败，请确认未被其他应用占用")
                }
                return@Thread
            }

            val stream = engine.createStream()
            val pcmBuffer = ShortArray(CHUNK_SAMPLES)
            val floatBuffer = FloatArray(CHUNK_SAMPLES)
            val committedBuilder = StringBuilder()
            var lastEmittedText = ""
            var lastSpeechAtMs = System.currentTimeMillis()
            val startedAtMs = lastSpeechAtMs
            var hasDetectedAnyText = false

            try {
                audioRecord.startRecording()
                while (isRecording.get()) {
                    val readCount = audioRecord.read(pcmBuffer, 0, pcmBuffer.size)
                    if (readCount <= 0) continue

                    var sumSq = 0.0
                    val samples = if (readCount == floatBuffer.size) {
                        for (i in 0 until readCount) {
                            val v = pcmBuffer[i] / 32768.0f
                            floatBuffer[i] = v
                            sumSq += (v * v).toDouble()
                        }
                        floatBuffer
                    } else {
                        val partialBuf = FloatArray(readCount)
                        for (i in 0 until readCount) {
                            val v = pcmBuffer[i] / 32768.0f
                            partialBuf[i] = v
                            sumSq += (v * v).toDouble()
                        }
                        partialBuf
                    }

                    val rms = sqrt(sumSq / readCount).toFloat()
                    onRms((rms * 7.5f).coerceIn(0.08f, 1.0f))

                    stream.acceptWaveform(samples, sampleRate = SAMPLE_RATE)
                    while (engine.isReady(stream)) {
                        engine.decode(stream)
                    }

                    val currentSegment = cleanRecognizedText(engine.getResult(stream).text)
                    val combined = combineText(committedBuilder.toString(), currentSegment)

                    if (combined.isNotEmpty() && combined != lastEmittedText) {
                        lastEmittedText = combined
                        hasDetectedAnyText = true
                        lastSpeechAtMs = System.currentTimeMillis()
                        onPartial(combined)
                    }

                    if (engine.isEndpoint(stream) && currentSegment.isNotEmpty()) {
                        if (committedBuilder.isNotEmpty()) committedBuilder.append("，")
                        committedBuilder.append(currentSegment)
                        engine.reset(stream)
                        val committedNow = committedBuilder.toString().trim()
                        if (committedNow.length >= 2) {
                            // Natural sentence end detected by Zipformer endpoint detector
                            isRecording.set(false)
                            break
                        }
                    }

                    val nowMs = System.currentTimeMillis()
                    if (!hasDetectedAnyText && nowMs - startedAtMs > MAX_INITIAL_SILENCE_MS) {
                        isRecording.set(false)
                        break
                    }
                    if (hasDetectedAnyText && nowMs - lastSpeechAtMs > MAX_TRAILING_SILENCE_MS) {
                        isRecording.set(false)
                        break
                    }
                }

                // Flush trailing tail padding so final Chinese syllables are never truncated
                if (!isCancelled.get()) {
                    stream.acceptWaveform(FloatArray(TAIL_PADDING_SAMPLES), sampleRate = SAMPLE_RATE)
                    while (engine.isReady(stream)) {
                        engine.decode(stream)
                    }
                    val tailSegment = cleanRecognizedText(engine.getResult(stream).text)
                    val finalText = combineText(committedBuilder.toString(), tailSegment)
                    if (finalText.isNotEmpty()) {
                        onFinal(finalText)
                    } else {
                        onError("未检测到清晰语音内容，请靠近麦克风重试")
                    }
                }
            } catch (e: Throwable) {
                if (!isCancelled.get()) {
                    onError("离线语音识别中断：${e.message ?: "请重试"}")
                }
            } finally {
                isRecording.set(false)
                try {
                    if (audioRecord.recordingState == AudioRecord.RECORDSTATE_RECORDING) {
                        audioRecord.stop()
                    }
                } catch (_: Exception) {
                    // ignore
                }
                try {
                    audioRecord.release()
                } catch (_: Exception) {
                    // ignore
                }
                try {
                    stream.release()
                } catch (_: Exception) {
                    // ignore
                }
            }
        }
        worker.name = "OrbNote-Offline-ASR"
        recordThread = worker
        worker.start()
    }

    fun stopListening() {
        isRecording.set(false)
    }

    fun cancelListening() {
        stopRecordingThreadOnly(cancel = true)
    }

    fun release() {
        stopRecordingThreadOnly(cancel = true)
        initExecutor.shutdownNow()
        synchronized(initLock) {
            try {
                recognizer?.release()
            } catch (_: Exception) {
                // ignore
            }
            recognizer = null
        }
    }

    private fun stopRecordingThreadOnly(cancel: Boolean) {
        if (cancel) {
            isCancelled.set(true)
        }
        isRecording.set(false)
        val previous = recordThread
        recordThread = null
        if (previous != null && previous.isAlive && previous != Thread.currentThread()) {
            try {
                previous.join(400)
            } catch (_: InterruptedException) {
                // ignore
            }
        }
    }

    @SuppressLint("MissingPermission")
    private fun createSafeAudioRecord(bufferBytes: Int): AudioRecord? {
        val sources = intArrayOf(
            MediaRecorder.AudioSource.VOICE_RECOGNITION,
            MediaRecorder.AudioSource.MIC,
        )
        for (source in sources) {
            try {
                val rec = AudioRecord(
                    source,
                    SAMPLE_RATE,
                    AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT,
                    bufferBytes,
                )
                if (rec.state == AudioRecord.STATE_INITIALIZED) {
                    return rec
                }
                rec.release()
            } catch (_: Exception) {
                // try next source
            }
        }
        return null
    }

    private fun cleanRecognizedText(raw: String): String {
        return raw
            .replace(Regex("\\s+"), " ")
            .replace(Regex("(?<=[\\u4e00-\\u9fa5])\\s+(?=[\\u4e00-\\u9fa5])"), "")
            .trim()
    }

    private fun combineText(committed: String, current: String): String {
        return when {
            committed.isEmpty() -> current
            current.isEmpty() -> committed
            else -> "$committed，$current"
        }.trim()
    }

    companion object {
        private const val MODEL_DIR = "asr-zh"
        private const val ENCODER_FILE = "encoder.int8.onnx"
        private const val DECODER_FILE = "decoder.onnx"
        private const val JOINER_FILE = "joiner.int8.onnx"
        private const val TOKENS_FILE = "tokens.txt"

        private const val SAMPLE_RATE = 16000
        private const val CHUNK_SAMPLES = 1600 // 100ms chunks
        private const val TAIL_PADDING_SAMPLES = 4800 // 300ms silence flush
        private const val MAX_INITIAL_SILENCE_MS = 10_000L
        private const val MAX_TRAILING_SILENCE_MS = 2_400L
    }
}
