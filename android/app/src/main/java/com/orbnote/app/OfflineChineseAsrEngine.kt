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
import java.io.File
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.sqrt

/**
 * 100% on-device offline Chinese + English streaming speech recognition engine
 * powered by Sherpa-ONNX (Streaming Zipformer int8) + Android AudioRecord.
 *
 * Supports BOTH APK editions seamlessly:
 * 1. Bundled Full APK: loads directly from APK assets/asr-zh/ via AssetManager.
 * 2. Lite APK: loads from permanently downloaded files in context.filesDir/asr-zh/.
 */
class OfflineChineseAsrEngine(private val context: Context) {

    private val initExecutor = Executors.newSingleThreadExecutor()
    private val initLock = Any()

    @Volatile
    private var recognizer: OnlineRecognizer? = null

    @Volatile
    private var loadedFromSource: String = SOURCE_NONE

    @Volatile
    private var initError: String? = null

    private val isRecording = AtomicBoolean(false)
    private val isCancelled = AtomicBoolean(false)

    @Volatile
    private var recordThread: Thread? = null

    fun getDownloadedModelDir(): File = File(context.filesDir, MODEL_DIR)

    fun hasBundledModel(): Boolean {
        return try {
            val files = context.assets.list(MODEL_DIR)?.toSet().orEmpty()
            REQUIRED_FILES.all { files.contains(it) }
        } catch (_: Exception) {
            false
        }
    }

    fun hasDownloadedModel(): Boolean {
        val dir = getDownloadedModelDir()
        if (!dir.exists() || !dir.isDirectory) return false
        return REQUIRED_FILES.all { name ->
            val f = File(dir, name)
            f.exists() && f.isFile && f.length() > 1024L
        }
    }

    fun hasReadyModel(): Boolean = hasBundledModel() || hasDownloadedModel()

    fun getModelSource(): String {
        return when {
            hasBundledModel() -> SOURCE_BUNDLED
            hasDownloadedModel() -> SOURCE_DOWNLOADED
            else -> SOURCE_NONE
        }
    }

    fun getDownloadedModelSizeBytes(): Long {
        val dir = getDownloadedModelDir()
        if (!dir.exists()) return 0L
        return REQUIRED_FILES.sumOf { name ->
            val f = File(dir, name)
            if (f.exists()) f.length() else 0L
        }
    }

    fun warmUpAsync() {
        if (!hasReadyModel()) return
        initExecutor.execute {
            ensureRecognizerInitialized()
        }
    }

    fun reloadAfterModelChange() {
        stopRecordingThreadOnly(cancel = true)
        synchronized(initLock) {
            try {
                recognizer?.release()
            } catch (_: Exception) {
                // ignore
            }
            recognizer = null
            loadedFromSource = SOURCE_NONE
            initError = null
        }
        warmUpAsync()
    }

    fun deleteDownloadedModel(): Boolean {
        stopRecordingThreadOnly(cancel = true)
        synchronized(initLock) {
            if (loadedFromSource == SOURCE_DOWNLOADED) {
                try {
                    recognizer?.release()
                } catch (_: Exception) {
                    // ignore
                }
                recognizer = null
                loadedFromSource = SOURCE_NONE
                initError = null
            }
        }
        val dir = getDownloadedModelDir()
        return if (dir.exists()) {
            dir.deleteRecursively()
        } else {
            true
        }
    }

    private fun ensureRecognizerInitialized(): OnlineRecognizer? {
        val currentSource = getModelSource()
        if (recognizer != null && loadedFromSource == currentSource && currentSource != SOURCE_NONE) {
            return recognizer
        }
        synchronized(initLock) {
            val targetSource = getModelSource()
            if (recognizer != null && loadedFromSource == targetSource && targetSource != SOURCE_NONE) {
                return recognizer
            }
            try {
                recognizer?.release()
            } catch (_: Exception) {
                // ignore
            }
            recognizer = null
            loadedFromSource = SOURCE_NONE

            if (targetSource == SOURCE_NONE) {
                initError = "尚未安装中文离线语音包，请点击“下载中文离线语音包”一键安装"
                return null
            }

            return try {
                val useAssets = targetSource == SOURCE_BUNDLED
                val prefix = if (useAssets) MODEL_DIR else getDownloadedModelDir().absolutePath

                val modelConfig = OnlineModelConfig(
                    transducer = OnlineTransducerModelConfig(
                        encoder = "$prefix/$ENCODER_FILE",
                        decoder = "$prefix/$DECODER_FILE",
                        joiner = "$prefix/$JOINER_FILE",
                    ),
                    tokens = "$prefix/$TOKENS_FILE",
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
                    assetManager = if (useAssets) context.assets else null,
                    config = config,
                )
                recognizer = instance
                loadedFromSource = targetSource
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
            loadedFromSource = SOURCE_NONE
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
        const val MODEL_DIR = "asr-zh"
        const val ENCODER_FILE = "encoder.int8.onnx"
        const val DECODER_FILE = "decoder.onnx"
        const val JOINER_FILE = "joiner.int8.onnx"
        const val TOKENS_FILE = "tokens.txt"

        const val SOURCE_BUNDLED = "bundled"
        const val SOURCE_DOWNLOADED = "downloaded"
        const val SOURCE_NONE = "none"

        val REQUIRED_FILES = listOf(
            ENCODER_FILE,
            DECODER_FILE,
            JOINER_FILE,
            TOKENS_FILE,
        )

        private const val SAMPLE_RATE = 16000
        private const val CHUNK_SAMPLES = 1600
        private const val TAIL_PADDING_SAMPLES = 4800
        private const val MAX_INITIAL_SILENCE_MS = 10_000L
        private const val MAX_TRAILING_SILENCE_MS = 2_400L
    }
}
