package com.orbnote.app

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.AlarmManager
import android.app.PendingIntent
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.provider.Settings
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.webkit.WebViewAssetLoader
import org.json.JSONObject
import java.net.URLConnection

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private lateinit var offlineAsrEngine: OfflineChineseAsrEngine
    private lateinit var offlineModelDownloader: OfflineModelDownloader
    private var speechRecognizer: SpeechRecognizer? = null
    private var pendingSpeechAfterPermission = false

    private val permissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { grants ->
        if (pendingSpeechAfterPermission) {
            pendingSpeechAfterPermission = false
            if (grants[Manifest.permission.RECORD_AUDIO] == true) {
                startOnDeviceSpeechRecognizer(retryWithDefaultLocale = false)
            } else {
                val msg = JSONObject.quote("请授予麦克风权限后再使用语音功能，或直接输入文字")
                dispatchJs("window.__onNativeSpeechError && window.__onNativeSpeechError($msg);")
            }
        }
    }

    private val speechIntentLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        if (result.resultCode == Activity.RESULT_OK) {
            val text = result.data
                ?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)
                ?.firstOrNull()
                ?.trim()
                .orEmpty()
            if (text.isNotEmpty()) {
                val quoted = JSONObject.quote(text)
                dispatchJs("window.__onNativeSpeechResult && window.__onNativeSpeechResult($quoted);")
            } else {
                val msg = JSONObject.quote("未识别到清晰语音，请重试或点击输入框使用输入法语音")
                dispatchJs("window.__onNativeSpeechError && window.__onNativeSpeechError($msg);")
            }
        } else {
            dispatchJs("window.__onNativeSpeechCancelled && window.__onNativeSpeechCancelled();")
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        offlineAsrEngine = OfflineChineseAsrEngine(applicationContext)
        offlineModelDownloader = OfflineModelDownloader(applicationContext)
        offlineAsrEngine.warmUpAsync()

        requestRuntimePermissionsIfNeeded()

        webView = WebView(this).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.databaseEnabled = true
            settings.mediaPlaybackRequiresUserGesture = false
            settings.cacheMode = WebSettings.LOAD_DEFAULT
            settings.allowFileAccess = false
            settings.allowContentAccess = true
        }

        // Serves bundled offline dist/ inside assets/www/ on a clean HTTPS origin so IndexedDB & ES Modules work 100% locally.
        val assetLoader = WebViewAssetLoader.Builder()
            .setDomain("appassets.androidplatform.net")
            .addPathHandler("/") { path ->
                val target = if (path.isEmpty() || path == "/") "index.html" else path
                serveAsset("www/$target") ?: serveAsset("www/index.html")
            }
            .build()

        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView,
                request: WebResourceRequest
            ): WebResourceResponse? {
                return assetLoader.shouldInterceptRequest(request.url)
            }

            override fun onPageFinished(view: WebView, url: String?) {
                super.onPageFinished(view, url)
                if (intent?.getBooleanExtra(EXTRA_TRIGGER_VOICE, false) == true) {
                    intent?.removeExtra(EXTRA_TRIGGER_VOICE)
                    dispatchJs("window.__onNativeOrbTrigger && window.__onNativeOrbTrigger();")
                }
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onPermissionRequest(request: PermissionRequest) {
                runOnUiThread {
                    if (request.resources.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE)) {
                        request.grant(request.resources)
                    } else {
                        request.deny()
                    }
                }
            }
        }

        webView.addJavascriptInterface(OrbNativeBridge(), "OrbNativeBridge")
        setContentView(webView)
        webView.loadUrl("https://appassets.androidplatform.net/index.html")

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (webView.canGoBack()) {
                    webView.goBack()
                } else {
                    isEnabled = false
                    onBackPressedDispatcher.onBackPressed()
                }
            }
        })
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        if (intent.getBooleanExtra(EXTRA_TRIGGER_VOICE, false)) {
            intent.removeExtra(EXTRA_TRIGGER_VOICE)
            dispatchJs("window.__onNativeOrbTrigger && window.__onNativeOrbTrigger();")
        }
    }

    override fun onDestroy() {
        offlineModelDownloader.cancel()
        offlineAsrEngine.release()
        speechRecognizer?.destroy()
        speechRecognizer = null
        super.onDestroy()
    }

    private fun serveAsset(assetPath: String): WebResourceResponse? {
        return try {
            val stream = assets.open(assetPath)
            val mime = when {
                assetPath.endsWith(".html") -> "text/html"
                assetPath.endsWith(".js") || assetPath.endsWith(".mjs") -> "application/javascript"
                assetPath.endsWith(".css") -> "text/css"
                assetPath.endsWith(".json") || assetPath.endsWith(".webmanifest") -> "application/json"
                assetPath.endsWith(".svg") -> "image/svg+xml"
                assetPath.endsWith(".png") -> "image/png"
                assetPath.endsWith(".ico") -> "image/x-icon"
                assetPath.endsWith(".woff2") -> "font/woff2"
                else -> URLConnection.guessContentTypeFromName(assetPath) ?: "application/octet-stream"
            }
            WebResourceResponse(mime, "UTF-8", stream)
        } catch (_: Exception) {
            null
        }
    }

    private fun requestRuntimePermissionsIfNeeded() {
        val needed = mutableListOf<String>()
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
            != PackageManager.PERMISSION_GRANTED
        ) {
            needed.add(Manifest.permission.RECORD_AUDIO)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
            != PackageManager.PERMISSION_GRANTED
        ) {
            needed.add(Manifest.permission.POST_NOTIFICATIONS)
        }
        if (needed.isNotEmpty()) {
            permissionLauncher.launch(needed.toTypedArray())
        }
    }

    private fun dispatchJs(script: String) {
        runOnUiThread {
            webView.evaluateJavascript(script, null)
        }
    }

    private fun launchSystemSpeechDialog(fallbackErrorMessage: String) {
        runOnUiThread {
            try {
                val dialogIntent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                    putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                    putExtra(RecognizerIntent.EXTRA_LANGUAGE, "zh-CN")
                    putExtra(RecognizerIntent.EXTRA_PROMPT, "请说出闹钟、日程或便签内容")
                }
                speechIntentLauncher.launch(dialogIntent)
            } catch (_: ActivityNotFoundException) {
                val quoted = JSONObject.quote(fallbackErrorMessage)
                dispatchJs("window.__onNativeSpeechError && window.__onNativeSpeechError($quoted);")
            } catch (_: Exception) {
                val quoted = JSONObject.quote(fallbackErrorMessage)
                dispatchJs("window.__onNativeSpeechError && window.__onNativeSpeechError($quoted);")
            }
        }
    }

    private fun mapSpeechErrorToChinese(error: Int): String {
        return when (error) {
            SpeechRecognizer.ERROR_AUDIO -> "麦克风音频采集异常，请检查是否被其他应用占用"
            SpeechRecognizer.ERROR_NETWORK,
            SpeechRecognizer.ERROR_NETWORK_TIMEOUT -> "系统语音引擎需要联网，请检查网络或点击输入框使用输入法键盘语音"
            SpeechRecognizer.ERROR_NO_MATCH -> "未听清语音内容，请靠近麦克风重试"
            SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> "未检测到说话声音，请点击重试"
            SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "缺少麦克风权限，请在系统设置中允许录音"
            SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> "系统语音服务正忙，请稍后再试"
            SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED,
            SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE -> "当前手机系统语音服务不支持中文离线包，请点击输入框使用输入法键盘麦克风语音输入"
            else -> "系统语音服务暂不可用（代码 $error），请点击下方输入框使用键盘语音或直接输入文字"
        }
    }

    private fun startOnDeviceSpeechRecognizer(retryWithDefaultLocale: Boolean = false): Boolean {
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
            != PackageManager.PERMISSION_GRANTED
        ) {
            pendingSpeechAfterPermission = true
            runOnUiThread {
                permissionLauncher.launch(arrayOf(Manifest.permission.RECORD_AUDIO))
            }
            return true
        }

        // Stage 0 (Primary): Built-in or permanently downloaded 100% Offline Chinese Sherpa-ONNX Engine
        if (!retryWithDefaultLocale && offlineAsrEngine.hasReadyModel()) {
            offlineAsrEngine.startListening(
                onPartial = { partial ->
                    val quoted = JSONObject.quote(partial)
                    dispatchJs("window.__onNativeSpeechPartial && window.__onNativeSpeechPartial($quoted);")
                },
                onRms = { level ->
                    dispatchJs("window.__onNativeSpeechRms && window.__onNativeSpeechRms($level);")
                },
                onFinal = { text ->
                    val quoted = JSONObject.quote(text)
                    dispatchJs("window.__onNativeSpeechResult && window.__onNativeSpeechResult($quoted);")
                },
                onError = { errMsg ->
                    val quoted = JSONObject.quote(errMsg)
                    dispatchJs("window.__onNativeSpeechError && window.__onNativeSpeechError($quoted);")
                },
            )
            return true
        }

        if (!SpeechRecognizer.isRecognitionAvailable(this)) {
            launchSystemSpeechDialog("当前手机未内置系统语音服务，请点击下方输入框并使用输入法键盘麦克风语音输入")
            return true
        }

        runOnUiThread {
            try {
                speechRecognizer?.destroy()
            } catch (_: Exception) {
                // ignore
            }
            var lastPartialText = ""
            var resultDelivered = false

            speechRecognizer = SpeechRecognizer.createSpeechRecognizer(this).apply {
                setRecognitionListener(object : RecognitionListener {
                    override fun onReadyForSpeech(params: Bundle?) {}
                    override fun onBeginningOfSpeech() {}
                    override fun onRmsChanged(rmsdB: Float) {}
                    override fun onBufferReceived(buffer: ByteArray?) {}
                    override fun onEndOfSpeech() {}

                    override fun onError(error: Int) {
                        if (resultDelivered) return

                        // Preserve partial text if user already spoke before silence timeout
                        if (lastPartialText.isNotEmpty() && (
                                error == SpeechRecognizer.ERROR_NO_MATCH ||
                                error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT ||
                                error == SpeechRecognizer.ERROR_CLIENT
                            )
                        ) {
                            resultDelivered = true
                            val quoted = JSONObject.quote(lastPartialText)
                            dispatchJs("window.__onNativeSpeechResult && window.__onNativeSpeechResult($quoted);")
                            return
                        }

                        // Stage 2: Retry once using the phone's default system locale without explicit EXTRA_LANGUAGE
                        val isLocaleOrEngineMismatch =
                            error == SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED ||
                            error == SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE ||
                            error == SpeechRecognizer.ERROR_CLIENT ||
                            error == SpeechRecognizer.ERROR_RECOGNIZER_BUSY

                        if (!retryWithDefaultLocale && isLocaleOrEngineMismatch) {
                            startOnDeviceSpeechRecognizer(retryWithDefaultLocale = true)
                            return
                        }

                        // Stage 3: Fall back to Android's system voice dialog (works on Xiaomi/OPPO/vivo/Honor/Huawei/Google)
                        val shouldTrySystemDialog =
                            error == SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED ||
                            error == SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE ||
                            error == SpeechRecognizer.ERROR_CANNOT_CHECK_SUPPORT ||
                            error == SpeechRecognizer.ERROR_CLIENT ||
                            error == SpeechRecognizer.ERROR_SERVER

                        if (shouldTrySystemDialog) {
                            launchSystemSpeechDialog(mapSpeechErrorToChinese(error))
                            return
                        }

                        val msg = JSONObject.quote(mapSpeechErrorToChinese(error))
                        dispatchJs("window.__onNativeSpeechError && window.__onNativeSpeechError($msg);")
                    }

                    override fun onResults(results: Bundle?) {
                        if (resultDelivered) return
                        resultDelivered = true
                        val text = results
                            ?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                            ?.firstOrNull()
                            ?.trim()
                            .orEmpty()
                            .ifEmpty { lastPartialText }
                        val quoted = JSONObject.quote(text)
                        dispatchJs("window.__onNativeSpeechResult && window.__onNativeSpeechResult($quoted);")
                    }

                    override fun onPartialResults(partialResults: Bundle?) {
                        val partial = partialResults
                            ?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                            ?.firstOrNull()
                            ?.trim()
                            .orEmpty()
                        if (partial.isNotEmpty()) {
                            lastPartialText = partial
                            val quoted = JSONObject.quote(partial)
                            dispatchJs("window.__onNativeSpeechPartial && window.__onNativeSpeechPartial($quoted);")
                        }
                    }

                    override fun onEvent(eventType: Int, params: Bundle?) {}
                })

                val recognizerIntent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                    putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                    putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, packageName)
                    putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
                    putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 3)
                    if (!retryWithDefaultLocale) {
                        putExtra(RecognizerIntent.EXTRA_LANGUAGE, "zh-CN")
                        putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, "zh-CN")
                    }
                }
                startListening(recognizerIntent)
            }
        }
        return true
    }

    inner class OrbNativeBridge {
        @JavascriptInterface
        fun isNativeApk(): Boolean = true

        @JavascriptInterface
        fun getAppVersion(): String = "1.1.0"

        @JavascriptInterface
        fun scheduleExactAlarm(
            id: String,
            title: String,
            triggerAtMillis: Long,
            targetTimeLabel: String,
            leadMinutes: Int
        ): Boolean {
            return try {
                val alarmManager = getSystemService(Context.ALARM_SERVICE) as AlarmManager
                val alarmIntent = Intent(this@MainActivity, AlarmReceiver::class.java).apply {
                    putExtra(AlarmReceiver.EXTRA_ALARM_ID, id)
                    putExtra(AlarmReceiver.EXTRA_TITLE, title)
                    putExtra(AlarmReceiver.EXTRA_TARGET_TIME, targetTimeLabel)
                    putExtra(AlarmReceiver.EXTRA_LEAD_MINUTES, leadMinutes)
                }
                val requestCode = id.hashCode()
                val pending = PendingIntent.getBroadcast(
                    this@MainActivity,
                    requestCode,
                    alarmIntent,
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                )
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && !alarmManager.canScheduleExactAlarms()) {
                    alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMillis, pending)
                } else {
                    alarmManager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMillis, pending)
                }
                true
            } catch (_: Exception) {
                false
            }
        }

        @JavascriptInterface
        fun cancelExactAlarm(id: String) {
            try {
                val alarmManager = getSystemService(Context.ALARM_SERVICE) as AlarmManager
                val alarmIntent = Intent(this@MainActivity, AlarmReceiver::class.java)
                val pending = PendingIntent.getBroadcast(
                    this@MainActivity,
                    id.hashCode(),
                    alarmIntent,
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                )
                alarmManager.cancel(pending)
            } catch (_: Exception) {
                // ignore
            }
        }

        @JavascriptInterface
        fun hasOverlayPermission(): Boolean {
            return Settings.canDrawOverlays(this@MainActivity)
        }

        @JavascriptInterface
        fun requestOverlayPermission() {
            runOnUiThread {
                val intent = Intent(
                    Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                    Uri.parse("package:$packageName")
                )
                startActivity(intent)
            }
        }

        @JavascriptInterface
        fun startFloatingOrbService(): Boolean {
            if (!Settings.canDrawOverlays(this@MainActivity)) return false
            val serviceIntent = Intent(this@MainActivity, FloatingOrbService::class.java)
            ContextCompat.startForegroundService(this@MainActivity, serviceIntent)
            return true
        }

        @JavascriptInterface
        fun stopFloatingOrbService() {
            stopService(Intent(this@MainActivity, FloatingOrbService::class.java))
        }

        @JavascriptInterface
        fun hasOfflineAsrModel(): Boolean {
            return offlineAsrEngine.hasReadyModel()
        }

        @JavascriptInterface
        fun getOfflineAsrStatus(): String {
            val json = JSONObject().apply {
                put("source", offlineAsrEngine.getModelSource())
                put("ready", offlineAsrEngine.hasReadyModel())
                put("downloading", offlineModelDownloader.isCurrentlyDownloading())
                put("sizeMb", offlineAsrEngine.getDownloadedModelSizeBytes() / (1024.0 * 1024.0))
            }
            return json.toString()
        }

        @JavascriptInterface
        fun downloadOfflineAsrModel(): Boolean {
            if (offlineAsrEngine.hasReadyModel()) {
                dispatchJs("window.__onOfflineModelComplete && window.__onOfflineModelComplete();")
                return true
            }
            return offlineModelDownloader.startDownload(
                onProgress = { percent, downloadedMb, totalMb, stage ->
                    val quotedStage = JSONObject.quote(stage)
                    dispatchJs(
                        "window.__onOfflineModelProgress && window.__onOfflineModelProgress($percent, $downloadedMb, $totalMb, $quotedStage);"
                    )
                },
                onComplete = {
                    offlineAsrEngine.reloadAfterModelChange()
                    dispatchJs("window.__onOfflineModelComplete && window.__onOfflineModelComplete();")
                },
                onError = { errMsg ->
                    val quoted = JSONObject.quote(errMsg)
                    dispatchJs("window.__onOfflineModelError && window.__onOfflineModelError($quoted);")
                },
            )
        }

        @JavascriptInterface
        fun cancelOfflineAsrDownload() {
            offlineModelDownloader.cancel()
        }

        @JavascriptInterface
        fun deleteOfflineAsrModel(): Boolean {
            return offlineAsrEngine.deleteDownloadedModel()
        }

        @JavascriptInterface
        fun startNativeSpeech(): Boolean {
            return startOnDeviceSpeechRecognizer()
        }

        @JavascriptInterface
        fun stopNativeSpeech() {
            offlineAsrEngine.stopListening()
            runOnUiThread {
                speechRecognizer?.stopListening()
            }
        }

        @JavascriptInterface
        fun cancelNativeSpeech() {
            offlineAsrEngine.cancelListening()
            runOnUiThread {
                speechRecognizer?.cancel()
            }
        }

        @JavascriptInterface
        fun vibratePattern(durationMs: Long) {
            try {
                val ms = durationMs.coerceIn(10L, 1000L)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    val vm = getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as VibratorManager
                    vm.defaultVibrator.vibrate(VibrationEffect.createOneShot(ms, VibrationEffect.DEFAULT_AMPLITUDE))
                } else {
                    @Suppress("DEPRECATION")
                    val v = getSystemService(Context.VIBRATOR_SERVICE) as Vibrator
                    v.vibrate(VibrationEffect.createOneShot(ms, VibrationEffect.DEFAULT_AMPLITUDE))
                }
            } catch (_: Exception) {
                // ignore
            }
        }
    }

    companion object {
        const val EXTRA_TRIGGER_VOICE = "extra_trigger_voice"
    }
}
