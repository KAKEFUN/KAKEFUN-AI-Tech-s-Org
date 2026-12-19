package com.orbnote.app

import android.content.Context
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Pure-Kotlin zero-dependency downloader for the quantized Chinese-English
 * Streaming Zipformer model (~66MB total). Downloads directly into
 * context.filesDir/asr-zh/ using hf-mirror.com (fast in mainland China)
 * with automatic fallback to huggingface.co.
 */
class OfflineModelDownloader(private val context: Context) {

    private val isDownloading = AtomicBoolean(false)
    private val isCancelled = AtomicBoolean(false)

    @Volatile
    private var workerThread: Thread? = null

    fun isCurrentlyDownloading(): Boolean = isDownloading.get()

    fun startDownload(
        onProgress: (percent: Int, downloadedMb: Float, totalMb: Float, stage: String) -> Unit,
        onComplete: () -> Unit,
        onError: (String) -> Unit,
    ): Boolean {
        if (!isDownloading.compareAndSet(false, true)) {
            return false
        }
        isCancelled.set(false)

        val thread = Thread {
            val targetDir = File(context.filesDir, OfflineChineseAsrEngine.MODEL_DIR)
            try {
                if (!targetDir.exists() && !targetDir.mkdirs()) {
                    throw IOException("无法创建本地模型存储目录")
                }

                // Approximate total ~66.5MB for smooth progress before exact headers arrive
                val estimatedTotalBytes = FILES_TO_FETCH.sumOf { it.approxBytes }
                var completedBytesAcrossFiles = 0L

                for ((index, spec) in FILES_TO_FETCH.withIndex()) {
                    if (isCancelled.get()) {
                        throw InterruptedException("已取消下载")
                    }
                    val destFile = File(targetDir, spec.localName)
                    if (destFile.exists() && destFile.length() > 1024L) {
                        completedBytesAcrossFiles += destFile.length()
                        val pct = ((completedBytesAcrossFiles * 100) / maxOf(estimatedTotalBytes, completedBytesAcrossFiles)).toInt().coerceIn(1, 99)
                        onProgress(
                            pct,
                            completedBytesAcrossFiles / (1024f * 1024f),
                            maxOf(estimatedTotalBytes, completedBytesAcrossFiles) / (1024f * 1024f),
                            "已缓存 ${spec.label} (${index + 1}/${FILES_TO_FETCH.size})",
                        )
                        continue
                    }

                    val partFile = File(targetDir, "${spec.localName}.part")
                    var lastErr: Exception? = null
                    var succeeded = false

                    for (baseUrl in MIRROR_BASES) {
                        if (isCancelled.get()) {
                            throw InterruptedException("已取消下载")
                        }
                        try {
                            downloadSingleFile(
                                urlString = "$baseUrl/${spec.remoteName}",
                                partFile = partFile,
                                onBytes = { fileDownloaded, fileTotal ->
                                    val totalNow = completedBytesAcrossFiles + fileDownloaded
                                    val denom = maxOf(
                                        estimatedTotalBytes,
                                        completedBytesAcrossFiles + maxOf(fileTotal, spec.approxBytes),
                                    )
                                    val pct = ((totalNow * 100L) / maxOf(1L, denom)).toInt().coerceIn(0, 99)
                                    onProgress(
                                        pct,
                                        totalNow / (1024f * 1024f),
                                        denom / (1024f * 1024f),
                                        "正在下载 ${spec.label} (${index + 1}/${FILES_TO_FETCH.size})",
                                    )
                                },
                            )
                            if (destFile.exists()) destFile.delete()
                            if (!partFile.renameTo(destFile)) {
                                throw IOException("写入模型文件 ${spec.localName} 失败")
                            }
                            completedBytesAcrossFiles += destFile.length()
                            succeeded = true
                            break
                        } catch (e: InterruptedException) {
                            partFile.delete()
                            throw e
                        } catch (e: Exception) {
                            partFile.delete()
                            lastErr = e
                        }
                    }

                    if (!succeeded) {
                        throw lastErr ?: IOException("下载 ${spec.label} 失败")
                    }
                }

                val finalMb = completedBytesAcrossFiles / (1024f * 1024f)
                onProgress(100, finalMb, finalMb, "下载完成，正在初始化离线语音引擎...")
                isDownloading.set(false)
                onComplete()
            } catch (_: InterruptedException) {
                isDownloading.set(false)
                onError("已取消下载中文离线语音包")
            } catch (e: Throwable) {
                isDownloading.set(false)
                onError("离线语音包下载失败，请检查网络后重试（${e.message ?: "网络异常"}）")
            }
        }
        thread.name = "OrbNote-Model-Downloader"
        workerThread = thread
        thread.start()
        return true
    }

    fun cancel() {
        isCancelled.set(true)
        workerThread?.interrupt()
    }

    private fun downloadSingleFile(
        urlString: String,
        partFile: File,
        onBytes: (downloaded: Long, fileTotal: Long) -> Unit,
    ) {
        var currentUrl = urlString
        var conn: HttpURLConnection? = null
        try {
            var redirects = 0
            while (redirects < MAX_REDIRECTS) {
                val c = (URL(currentUrl).openConnection() as HttpURLConnection).apply {
                    connectTimeout = 15_000
                    readTimeout = 30_000
                    instanceFollowRedirects = false
                    setRequestProperty("User-Agent", "OrbNote-Android/1.1")
                }
                val code = c.responseCode
                if (code == HttpURLConnection.HTTP_MOVED_PERM ||
                    code == HttpURLConnection.HTTP_MOVED_TEMP ||
                    code == HttpURLConnection.HTTP_SEE_OTHER ||
                    code == 307 || code == 308
                ) {
                    val location = c.getHeaderField("Location")
                    c.disconnect()
                    if (location.isNullOrBlank()) {
                        throw IOException("重定向地址为空")
                    }
                    currentUrl = URL(URL(currentUrl), location).toString()
                    redirects++
                    continue
                }
                if (code !in 200..299) {
                    c.disconnect()
                    throw IOException("HTTP $code")
                }
                conn = c
                break
            }

            val activeConn = conn ?: throw IOException("重定向次数过多")
            val totalLen = activeConn.contentLengthLong
            var downloaded = 0L
            var lastEmitMs = 0L

            activeConn.inputStream.use { input ->
                FileOutputStream(partFile).use { output ->
                    val buf = ByteArray(32 * 1024)
                    while (true) {
                        if (isCancelled.get()) {
                            throw InterruptedException("已取消下载")
                        }
                        val read = input.read(buf)
                        if (read == -1) break
                        output.write(buf, 0, read)
                        downloaded += read
                        val now = System.currentTimeMillis()
                        if (now - lastEmitMs >= 160L) {
                            lastEmitMs = now
                            onBytes(downloaded, totalLen)
                        }
                    }
                    output.flush()
                }
            }
            if (downloaded <= 1024L) {
                throw IOException("下载文件不完整")
            }
            onBytes(downloaded, maxOf(totalLen, downloaded))
        } finally {
            conn?.disconnect()
        }
    }

    private data class ModelFileSpec(
        val remoteName: String,
        val localName: String,
        val label: String,
        val approxBytes: Long,
    )

    companion object {
        private const val MAX_REDIRECTS = 8
        private const val REPO_PATH = "csukuangfj/sherpa-onnx-streaming-zipformer-bilingual-zh-en-2023-02-20/resolve/main"

        private val MIRROR_BASES = listOf(
            "https://hf-mirror.com/$REPO_PATH",
            "https://huggingface.co/$REPO_PATH",
        )

        private val FILES_TO_FETCH = listOf(
            ModelFileSpec(
                remoteName = "tokens.txt",
                localName = OfflineChineseAsrEngine.TOKENS_FILE,
                label = "中文词表",
                approxBytes = 64L * 1024L,
            ),
            ModelFileSpec(
                remoteName = "joiner-epoch-99-avg-1.int8.onnx",
                localName = OfflineChineseAsrEngine.JOINER_FILE,
                label = "连接层模型",
                approxBytes = 4L * 1024L * 1024L,
            ),
            ModelFileSpec(
                remoteName = "decoder-epoch-99-avg-1.onnx",
                localName = OfflineChineseAsrEngine.DECODER_FILE,
                label = "解码器模型",
                approxBytes = 14L * 1024L * 1024L,
            ),
            ModelFileSpec(
                remoteName = "encoder-epoch-99-avg-1.int8.onnx",
                localName = OfflineChineseAsrEngine.ENCODER_FILE,
                label = "声学编码器",
                approxBytes = 48L * 1024L * 1024L,
            ),
        )
    }
}
