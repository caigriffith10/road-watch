import Capacitor
import ActivityKit

// JS: Capacitor.registerPlugin('LiveActivity').start({ title, detail, tier, kind, speedMph })
//     .update({ ...same, alert: true, alertTitle, alertBody }) and .end()
// Starting needs the app in the foreground (an iOS rule). Updating works from the background
// while background location keeps the app alive.
@objc(LiveActivityPlugin)
public class LiveActivityPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "LiveActivityPlugin"
    public let jsName = "LiveActivity"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "update", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "end", returnType: CAPPluginReturnPromise),
    ]

    @available(iOS 16.2, *)
    private func state(_ call: CAPPluginCall) -> RoadWatchAttributes.ContentState {
        RoadWatchAttributes.ContentState(
            title: call.getString("title") ?? "Road Watch",
            detail: call.getString("detail") ?? "",
            tier: call.getInt("tier") ?? 0,
            kind: call.getString("kind") ?? "clear",
            speedMph: call.getInt("speedMph") ?? 0)
    }

    @objc func start(_ call: CAPPluginCall) {
        guard #available(iOS 16.2, *) else { return call.reject("Needs iOS 16.2+") }
        guard ActivityAuthorizationInfo().areActivitiesEnabled else {
            return call.reject("Live Activities are turned off in iOS Settings")
        }
        let s = state(call)
        if let existing = Activity<RoadWatchAttributes>.activities.first {
            Task {
                await existing.update(ActivityContent(state: s, staleDate: nil))
                call.resolve()
            }
            return
        }
        do {
            _ = try Activity.request(attributes: RoadWatchAttributes(name: "Road Watch"),
                                     content: ActivityContent(state: s, staleDate: nil),
                                     pushType: nil)
            call.resolve()
        } catch {
            call.reject("Could not start: \(error.localizedDescription)")
        }
    }

    @objc func update(_ call: CAPPluginCall) {
        guard #available(iOS 16.2, *) else { return call.reject("Needs iOS 16.2+") }
        guard let activity = Activity<RoadWatchAttributes>.activities.first else {
            return call.reject("not running")
        }
        let content = ActivityContent(state: state(call), staleDate: nil)
        Task {
            if call.getBool("alert") ?? false {
                // An alert expands the Dynamic Island / lights the Lock Screen and plays the alert sound.
                let cfg = AlertConfiguration(
                    title: LocalizedStringResource(stringLiteral: call.getString("alertTitle") ?? "Road Watch"),
                    body: LocalizedStringResource(stringLiteral: call.getString("alertBody") ?? ""),
                    sound: .default)
                await activity.update(content, alertConfiguration: cfg)
            } else {
                await activity.update(content)
            }
            call.resolve()
        }
    }

    @objc func end(_ call: CAPPluginCall) {
        guard #available(iOS 16.2, *) else { return call.resolve() }
        Task {
            for a in Activity<RoadWatchAttributes>.activities {
                await a.end(nil, dismissalPolicy: .immediate)
            }
            call.resolve()
        }
    }
}
