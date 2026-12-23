import SwiftUI
import WebKit
import UserNotifications
import UIKit

struct ContentView: UIViewRepresentable {
    func makeCoordinator() -> Coordinator {
        Coordinator()
    }

    func makeUIView(context: Context) -> WKWebView {
        let contentController = WKUserContentController()
        contentController.add(context.coordinator, name: "OrbIOSBridge")

        let flagScript = WKUserScript(
            source: "window.__isOrbNativeIOS = true;",
            injectionTime: .atDocumentStart,
            forMainFrameOnly: true
        )
        contentController.addUserScript(flagScript)

        let config = WKWebViewConfiguration()
        config.userContentController = contentController
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.setURLSchemeHandler(LocalBundleSchemeHandler(), forURLScheme: "orbnote")

        let webView = WKWebView(frame: .zero, configuration: config)
        webView.scrollView.bounces = false
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.isOpaque = false
        webView.backgroundColor = .clear

        if let url = URL(string: "orbnote://localhost/index.html") {
            webView.load(URLRequest(url: url))
        }
        return webView
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {}

    final class Coordinator: NSObject, WKScriptMessageHandler {
        func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
            guard message.name == "OrbIOSBridge",
                  let body = message.body as? [String: Any],
                  let action = body["action"] as? String else {
                return
            }

            switch action {
            case "scheduleAlarm":
                guard let id = body["id"] as? String,
                      let title = body["title"] as? String,
                      let triggerAtMillis = body["triggerAtMillis"] as? Double else {
                    return
                }
                let targetTimeLabel = body["targetTimeLabel"] as? String ?? ""
                let leadMinutes = body["leadMinutes"] as? Int ?? 0
                scheduleLocalAlarm(id: id, title: title, triggerAtMillis: triggerAtMillis, targetTimeLabel: targetTimeLabel, leadMinutes: leadMinutes)

            case "cancelAlarm":
                if let id = body["id"] as? String {
                    UNUserNotificationCenter.current().removePendingNotificationRequests(withIdentifiers: [id])
                }

            case "haptic":
                let style = body["style"] as? String ?? "light"
                DispatchQueue.main.async {
                    let feedback: UIImpactFeedbackGenerator.FeedbackStyle
                    switch style {
                    case "heavy": feedback = .heavy
                    case "medium": feedback = .medium
                    default: feedback = .light
                    }
                    UIImpactFeedbackGenerator(style: feedback).impactOccurred()
                }

            case "requestNotificationPermission":
                UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { _, _ in }

            default:
                break
            }
        }

        private func scheduleLocalAlarm(id: String, title: String, triggerAtMillis: Double, targetTimeLabel: String, leadMinutes: Int) {
            let center = UNUserNotificationCenter.current()
            center.removePendingNotificationRequests(withIdentifiers: [id])

            let triggerDate = Date(timeIntervalSince1970: triggerAtMillis / 1000.0)
            let interval = triggerDate.timeIntervalSinceNow
            guard interval > 1 else { return }

            let content = UNMutableNotificationContent()
            content.title = "灵动纪闹钟：\(title)"
            if leadMinutes > 0 {
                content.body = "原定 \(targetTimeLabel) · 提前 \(leadMinutes) 分钟提醒"
            } else {
                content.body = "提醒时间已到：\(targetTimeLabel)"
            }
            content.sound = .default

            let trigger = UNTimeIntervalNotificationTrigger(timeInterval: interval, repeats: false)
            let request = UNNotificationRequest(identifier: id, content: content, trigger: trigger)
            center.add(request, withCompletionHandler: nil)
        }
    }
}

final class LocalBundleSchemeHandler: NSObject, WKURLSchemeHandler {
    func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
        guard let url = urlSchemeTask.request.url else {
            urlSchemeTask.didFailWithError(URLError(.badURL))
            return
        }

        var path = url.path
        if path.isEmpty || path == "/" {
            path = "/index.html"
        }

        let relativePath = path.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        guard let wwwRoot = Bundle.main.resourceURL?.appendingPathComponent("www") else {
            urlSchemeTask.didFailWithError(URLError(.fileDoesNotExist))
            return
        }

        var fileURL = wwwRoot.appendingPathComponent(relativePath)
        if !FileManager.default.fileExists(atPath: fileURL.path) {
            // SPA fallback to index.html for client-side routes
            fileURL = wwwRoot.appendingPathComponent("index.html")
        }

        guard let data = try? Data(contentsOf: fileURL) else {
            urlSchemeTask.didFailWithError(URLError(.fileDoesNotExist))
            return
        }

        let mimeType = Self.mimeType(for: fileURL.pathExtension)
        let response = URLResponse(
            url: url,
            mimeType: mimeType,
            expectedContentLength: data.count,
            textEncodingName: mimeType.hasPrefix("text/") || mimeType == "application/javascript" ? "utf-8" : nil
        )
        urlSchemeTask.didReceive(response)
        urlSchemeTask.didReceive(data)
        urlSchemeTask.didFinish()
    }

    func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {}

    private static func mimeType(for ext: String) -> String {
        switch ext.lowercased() {
        case "html": return "text/html"
        case "js", "mjs": return "application/javascript"
        case "css": return "text/css"
        case "json", "webmanifest": return "application/json"
        case "svg": return "image/svg+xml"
        case "png": return "image/png"
        case "jpg", "jpeg": return "image/jpeg"
        case "ico": return "image/x-icon"
        case "woff": return "font/woff"
        case "woff2": return "font/woff2"
        default: return "application/octet-stream"
        }
    }
}
