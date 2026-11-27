import UIKit
import WebKit
import Capacitor
import AppIntents

// Shortcuts / NFC-tag action: "Toggle Road Watch Radar" (also On / Off).
// The intent stores a pending command and opens the app; RadarCommand.flush() hands it to the web view,
// retrying until the page has loaded (cold launch). The JS side decides on/off from the radar's current state.

enum RadarCommand {
    static let key = "rw_pending_radar"
    static let notification = Notification.Name("rw.radarCommand")

    static func send(_ cmd: String) {
        UserDefaults.standard.set(cmd, forKey: key)
        NotificationCenter.default.post(name: notification, object: nil)
    }

    private static var webView: WKWebView? {
        for scene in UIApplication.shared.connectedScenes {
            guard let ws = scene as? UIWindowScene else { continue }
            for w in ws.windows {
                if let vc = w.rootViewController as? CAPBridgeViewController, let wv = vc.bridge?.webView { return wv }
            }
        }
        return nil
    }

    /// Runs the pending command if any; retries for ~15 s while the page isn't ready.
    static func flush(attempt: Int = 0) {
        guard let cmd = UserDefaults.standard.string(forKey: key) else { return }
        let js = "(window.rwRadarCommand && window.rwRadarCommand('\(cmd)')) === true"
        if let wv = webView {
            wv.evaluateJavaScript(js) { result, _ in
                if (result as? Bool) == true {
                    UserDefaults.standard.removeObject(forKey: key)
                } else {
                    retry(attempt)
                }
            }
        } else {
            retry(attempt)
        }
    }

    private static func retry(_ attempt: Int) {
        guard attempt < 30 else { UserDefaults.standard.removeObject(forKey: key); return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { flush(attempt: attempt + 1) }
    }
}

@available(iOS 16.0, *)
enum RadarAction: String, AppEnum {
    case toggle, on, off
    static var typeDisplayRepresentation: TypeDisplayRepresentation = "Radar action"
    static var caseDisplayRepresentations: [RadarAction: DisplayRepresentation] = [
        .toggle: "Toggle", .on: "Turn on", .off: "Turn off",
    ]
}

@available(iOS 16.0, *)
struct ToggleRadarIntent: AppIntent {
    static var title: LocalizedStringResource = "Toggle Radar"
    static var description = IntentDescription("Turns the Road Watch radar on or off, based on its current state.")
    static var openAppWhenRun: Bool = true

    @Parameter(title: "Action", default: .toggle)
    var action: RadarAction

    @MainActor
    func perform() async throws -> some IntentResult {
        RadarCommand.send(action.rawValue)
        return .result()
    }
}

@available(iOS 16.0, *)
struct RoadWatchShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(intent: ToggleRadarIntent(),
                    phrases: ["Toggle radar in \(.applicationName)", "Switch \(.applicationName) radar"],
                    shortTitle: "Toggle Radar",
                    systemImageName: "dot.radiowaves.left.and.right")
    }
}
