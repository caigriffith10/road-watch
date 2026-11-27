import AppIntents
import Foundation

// "OK" button on the Live Activity / Dynamic Island. Compiled into both the app and the widget extension;
// iOS runs perform() inside the app process, which hands "dismiss" to the web view (same path as the Shortcuts action,
// see RadarIntents.swift: same UserDefaults key and notification name).
@available(iOS 17.0, *)
struct DismissAlertIntent: LiveActivityIntent {
    static var title: LocalizedStringResource = "Dismiss alert"
    static var openAppWhenRun: Bool = false

    init() {}

    func perform() async throws -> some IntentResult {
        UserDefaults.standard.set("dismiss", forKey: "rw_pending_radar")
        NotificationCenter.default.post(name: Notification.Name("rw.radarCommand"), object: nil)
        return .result()
    }
}
