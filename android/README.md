# 灵动纪 OrbNote — Android APK 原生工程

本目录包含可直接打包为 Android APK 的原生 Kotlin + Gradle 工程，所有核心功能（中文离线语音意图解析、IndexedDB 本地数据存储、可调提前量闹钟、日程表、桌面便签/条目、系统级全局悬浮灵动球与系统精准闹钟）均在手机端本地运行，不依赖任何后端服务器。

## 内置原生能力
- **离线 WebViewAssetLoader**：将 `app/src/main/assets/www/` 离线静态包挂载在 `https://appassets.androidplatform.net/`，支持离线运行、IndexedDB 持久化与现代 CSS 动画。
- **系统级全局悬浮灵动球（`FloatingOrbService`）**：可在安卓任意桌面/应用上方吸附停靠，点击直接唤起语音速记。
- **内置中文离线语音包（`OfflineChineseAsrEngine` / Sherpa-ONNX）**：APK 内直接打包量化版中英双语流式 Zipformer 模型（`assets/asr-zh/`），无需谷歌服务、无需厂商语音引擎、完全断网可用，说话时实时流式出字。
- **系统精准闹钟（`AlarmManager` + `AlarmReceiver`）**：应用退至后台或锁屏后仍可准时响铃震动。

## 打包 APK 的两种方式

### 方式一：GitHub Actions 云端自动出包（推荐，免装 Android Studio）
1. 将本项目推送到 GitHub 仓库（可直接使用 AI Studio 的 GitHub 同步功能）。
2. 打开仓库的 **Actions** -> **Build Android APK**，工作流会自动下载 `sherpa-onnx` 引擎与量化中文离线语音模型并一并打包。
3. 在 Artifacts 中直接下载 **`OrbNote-Android-APK`**（即 `app-debug.apk`）传到手机安装即可。

### 方式二：本地 Android Studio 构建
1. 在项目根目录执行：
   ```bash
   npm install
   npm run build:apk-assets
   bash scripts/fetch-offline-asr.sh
   ```
2. 用 Android Studio 打开本 `android/` 目录，等待 Gradle Sync 完成。
3. 点击菜单 **Build -> Build Bundle(s) / APK(s) -> Build APK(s)**，生成的 APK 位于：
   `android/app/build/outputs/apk/debug/app-debug.apk`
