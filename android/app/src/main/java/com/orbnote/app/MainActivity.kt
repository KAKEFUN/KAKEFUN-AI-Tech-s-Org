package com.orbnote.app

import android.Manifest
import android.annotation.SuppressLint
import android.app.AlarmManager
import android.app.PendingIntent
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
import java.io.ByteArrayInputStream
import java.net.URLConnection
import java.util.Locale

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private var speechRecognizer: SpeechRecognizer? = null

    private val permissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { /* Permissions checked lazily when features are invoked */ }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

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
                    intent.removeExtra(EXTRA_TRIGGER_VOICE)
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

    private fun startOnDeviceSpeechRecognizer(): Boolean {
        if (!SpeechRecognizer.isRecognitionAvailable(this)) {
            dispatchJs("window.__onNativeSpeechError && window.__onNativeSpeechError('系统未安装语音识别服务，请直接输入文字');")
            return false
        }
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
            != PackageManager.PERMISSION_GRANTED
        ) {
            requestRuntimePermissionsIfNeeded()
            dispatchJs("window.__onNativeSpeechError && window.__onNativeSpeechError('请先授予麦克风权限');")
            return false
        }

        runOnUiThread {
            speechRecognizer?.destroy()
            speechRecognizer = SpeechRecognizer.createSpeechRecognizer(this).apply {
                setRecognitionListener(object : RecognitionListener {
                    override fun onReadyForSpeech(params: Bundle?) {}
                    override fun onBeginningOfSpeech() {}
                    override fun onRmsChanged(rmsdB: Float) {}
                    override fun onBufferReceived(buffer: ByteArray?) {}
                    override fun onEndOfSpeech() {}

                    override fun onError(error: Int) {
                        val msg = JSONObject.quote("语音识别暂未捕获到内容（代码 $error），请重试或直接输入文字")
                        dispatchJs("window.__onNativeSpeechError && window.__onNativeSpeechError($msg);")
                    }

                    override fun onResults(results: Bundle?) {
                        val text = results
                            ?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                            ?.firstOrNull()
                            .orEmpty()
                        val quoted = JSONObject.quote(text)
                        dispatchJs("window.__onNativeSpeechResult && window.__onNativeSpeechResult($quoted);")
                    }

                    override fun onPartialResults(partialResults: Bundle?) {
                        val partial = partialResults
                            ?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                            ?.firstOrNull()
                            .orEmpty()
                        if (partial.isNotEmpty()) {
                            val quoted = JSONObject.quote(partial)
                            dispatchJs("window.__onNativeSpeechPartial && window.__onNativeSpeechPartial($quoted);")
                        }
                    }

                    override fun onEvent(eventType: Int, params: Bundle?) {}
                })

                val recognizerIntent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                    putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                    putExtra(RecognizerIntent.EXTRA_LANGUAGE, Locale.CHINA.toLanguageTag())
                    putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
                    putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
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
        fun getAppVersion(): String = "1.0.0"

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
        fun startNativeSpeech(): Boolean {
            return startOnDeviceSpeechRecognizer()
        }

        @JavascriptInterface
        fun stopNativeSpeech() {
            runOnUiThread {
                speechRecognizer?.stopListening()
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
