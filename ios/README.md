# OrbNote iPhone / iOS Packaging Guide

Because compiling native iOS apps (`.ipa`) requires **macOS + Xcode**, this project provides **two** supported paths to run **灵动纪 OrbNote** on an iPhone:

## Option 1: Instant Web App / PWA (Recommended, zero build/signing required)
1. Deploy the Vite static build (`npm run build` → `dist/`) to any HTTPS host (Vercel, Cloudflare Pages, Netlify, GitHub Pages).
2. Open the HTTPS URL in **Safari on iPhone**.
3. Tap **Share → Add to Home Screen (添加到主屏幕)**.
4. Launch from the Home Screen for a full-screen, offline-capable, local-first app with IndexedDB persistence and safe-area notch/Dynamic Island support.

## Option 2: Native iOS App (`.ipa`) via GitHub Actions (`macos-latest`)
This folder mirrors `android/` with a lightweight SwiftUI + `WKWebView` wrapper (`orbnote://localhost/index.html`) and native bridge (`window.webkit.messageHandlers.OrbIOSBridge`) for:
- **Local Notifications (`UNUserNotificationCenter`)** for scheduled alarms even when the app is closed.
- **Native Haptics (`UIImpactFeedbackGenerator`)** replacing the unsupported `navigator.vibrate` API on iOS.
- **Offline Bundled Assets** copied into `ios/OrbNote/www/` via `npm run build:ios-assets`.

### Build steps
1. Push this repository to GitHub.
2. Open **Actions → Build iOS IPA** (defined in `.github/workflows/build-ios.yml`).
3. Download the `OrbNote-iOS-IPA-Unsigned` artifact (`OrbNote-unsigned.ipa`).
4. Sign and install onto your iPhone using:
   - **AltStore / Sideloadly** (free Apple ID, re-signs every 7 days), or
   - **Xcode** on a Mac (`ios/` → `xcodegen generate` → open `OrbNote.xcodeproj` → select your Team & device → Run).

> **Note:** On iOS, `setInterval` timers pause when the app is backgrounded; the native `UNUserNotificationCenter` bridge handles background alarm delivery. iOS does not allow third-party apps to draw a global floating orb overlay over other apps like Android does.
