import UIKit
import WebKit
import Capacitor
import AppIntents

// Shortcuts / NFC-tag action: "Toggle Road Watch Radar" (also On / Off).
// The intent stores a pending command and opens the app; RadarCommand.flush() hands it to the web view,
// retrying until the page has loaded (cold launch). The JS side decides on/off from the radar's current state.

// One shared web view / Capacitor bridge for the whole process. The Shortcuts action runs while the app has no window
// (iOS launches it in the background), so the bridge is created on demand and the scene adopts it if you open the app later.
enum RadarHost {
    static var vc: CAPBridgeViewController?
    @discardableResult static func ensure() -> CAPBridgeViewController {
        if let v = vc { return v }
        let v = MainViewController()
        vc = v
        _ = v.view   // loads the web view and starts the page, no window needed
        return v
    }
}

enum RadarCommand {
    static let key = "rw_pending_radar"
    static let notification = Notification.Name("rw.radarCommand")

    static func send(_ cmd: String) {
        UserDefaults.standard.set(cmd, forKey: key)   // already resolved to "on" / "off" by the intent
        RadarHost.ensure()
        flush()
    }

    /// Listens for commands posted by the Live Activity OK button (a different target, so it can only post a notification).
    static func observe() {
        NotificationCenter.default.addObserver(forName: notification, object: nil, queue: .main) { _ in
            RadarHost.ensure(); flush()
        }
    }

    private static var webView: WKWebView? {
        if let wv = RadarHost.vc?.bridge?.webView { return wv }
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
        let js = "(window.rwRadarCommand && window.rwRadarCommand('\(cmd)')) || ''"
        if let wv = webView {
            wv.evaluateJavaScript(js) { result, _ in
                if let state = result as? String, state == "on" || state == "off" {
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
    static var openAppWhenRun: Bool = false   // runs in the background: the radar flips without the app coming up

    @Parameter(title: "Action", default: .toggle)
    var action: RadarAction

    @MainActor
    func perform() async throws -> some IntentResult {
        // Resolve toggle -> on/off here so the Live Activity and the web view always agree.
        let newOn: Bool
        switch action { case .on: newOn = true; case .off: newOn = false; case .toggle: newOn = !RadarLive.on }
        // Live Activity first, directly inside perform(): that's the moment iOS allows starting one with the app closed.
        if #available(iOS 16.2, *) { await RadarLive.show(on: newOn) }
        RadarCommand.send(newOn ? "on" : "off")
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
