# 灵动纪 OrbNote — Android APK 原生工程

本目录包含可直接打包为 Android APK 的原生 Kotlin + Gradle 工程，所有核心功能（中文离线语音意图解析、IndexedDB 本地数据存储、可调提前量闹钟、日程表、桌面便签/条目、系统级全局悬浮灵动球与系统精准闹钟）均在手机端本地运行，不依赖任何后端服务器。

## 内置原生能力
- **离线 WebViewAssetLoader**：将 `app/src/main/assets/www/` 离线静态包挂载在 `https://appassets.androidplatform.net/`，支持离线运行、IndexedDB 持久化与现代 CSS 动画。
- **系统级全局悬浮灵动球（`FloatingOrbService`）**：可在安卓任意桌面/应用上方吸附停靠，点击直接唤起语音速记。
- **双版本离线中文语音引擎（`OfflineChineseAsrEngine` / Sherpa-ONNX）**：
  - **完整内置版 (`bundled` / `OrbNote-Android-APK-Full`)**：APK 内直接打包量化版中英双语流式 Zipformer 模型（`src/bundled/assets/asr-zh/`），开箱即断网可用。
  - **轻量按需下载版 (`lite` / `OrbNote-Android-APK-Lite`)**：安装包保持轻量（约 15～20MB），应用内提供「下载中文离线语音包」一键下载（优先国内高速镜像 `hf-mirror.com`，自动回退 `huggingface.co`），下载一次后永久离线使用，且独立包名 `com.orbnote.app.lite` 可与完整版同机共存。
- **系统精准闹钟（`AlarmManager` + `AlarmReceiver`）**：应用退至后台或锁屏后仍可准时响铃震动。

## 打包 APK 的两种方式

### 方式一：GitHub Actions 云端自动双版本出包（推荐）
1. 将本项目推送到 GitHub 仓库（可直接使用 AI Studio 的 GitHub 同步功能）。
2. 打开仓库的 **Actions** -> **Build Android APK**，工作流会自动拉取 `sherpa-onnx` 与量化中文离线模型，并同时编译两个 APK。
3. 在 Artifacts 中按需下载：
   - **`OrbNote-Android-APK-Full`**：完整内置离线语音版（安装即断网可用）
   - **`OrbNote-Android-APK-Lite`**：轻量版（App 内一键下载中文离线语音包，下载一次永久离线）

### 方式二：本地 Android Studio / Gradle 构建
1. 在项目根目录执行：
   ```bash
   npm install
   npm run build:apk-assets
   bash scripts/fetch-offline-asr.sh
   ```
2. 执行 `gradle -p android assembleBundledDebug assembleLiteDebug`（或在 Android Studio 中切换 Build Variant `bundledDebug` / `liteDebug`）。
3. 生成的两个 APK 分别位于：
   - `android/app/build/outputs/apk/bundled/debug/app-bundled-debug.apk`
   - `android/app/build/outputs/apk/lite/debug/app-lite-debug.apk`
