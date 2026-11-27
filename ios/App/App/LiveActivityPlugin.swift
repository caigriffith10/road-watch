import Capacitor
import ActivityKit
import UserNotifications
import UIKit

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
        RadarLive.alertActive = (call.getInt("tier") ?? 0) > 0
        return RoadWatchAttributes.ContentState(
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
                RadarLive.watch(existing)
                await existing.update(ActivityContent(state: s, staleDate: nil))
                call.resolve()
            }
            return
        }
        do {
            let a = try Activity.request(attributes: RoadWatchAttributes(name: "Road Watch"),
                                         content: ActivityContent(state: s, staleDate: nil),
                                         pushType: nil)
            RadarLive.watch(a)
            call.resolve()
        } catch {
            call.reject("Could not start: \(error.localizedDescription)")
        }
    }

    @objc func update(_ call: CAPPluginCall) {
        guard #available(iOS 16.2, *) else { return call.reject("Needs iOS 16.2+") }
        guard let activity = Activity<RoadWatchAttributes>.activities.first else {
            return start(call)   // swiped away or never started: bring it back (iOS only allows that while the app is in the foreground)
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
            RadarLive.endingByUs = true
            for a in Activity<RoadWatchAttributes>.activities {
                await a.end(nil, dismissalPolicy: .immediate)
            }
            RadarLive.endingByUs = false
            call.resolve()
        }
    }
}

/// Shared Live Activity helpers: radar on/off confirmation (works with the app closed) and "swipe away = dismiss the warning".
enum RadarLive {
    static var alertActive = false
    static var endingByUs = false
    private static var watched = Set<String>()

    /// Local notification + short Live Activity saying "Radar ON" / "Radar OFF".
    static func announce(on: Bool) {
        let bg = UIApplication.shared.beginBackgroundTask(withName: "rw.announce")
        let c = UNMutableNotificationContent()
        c.title = on ? "Radar ON" : "Radar OFF"
        c.body = on ? "Road Watch is watching for cameras, bases and closures." : "Road Watch has stopped watching."
        c.sound = .default
        c.interruptionLevel = .timeSensitive
        UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: "rw.radar.state", content: c, trigger: nil))
        guard #available(iOS 16.2, *) else { UIApplication.shared.endBackgroundTask(bg); return }
        Task {
            await showActivity(on)
            await MainActor.run { UIApplication.shared.endBackgroundTask(bg) }
        }
    }

    @available(iOS 16.2, *)
    private static func showActivity(_ on: Bool) async {
        guard ActivityAuthorizationInfo().areActivitiesEnabled else { return }
        let st = RoadWatchAttributes.ContentState(title: on ? "Radar ON" : "Radar OFF",
                                                  detail: on ? "Standing by until you drive" : "Not watching",
                                                  tier: 0, kind: "clear", speedMph: 0)
        let content = ActivityContent(state: st, staleDate: nil)
        if on {
            if let a = Activity<RoadWatchAttributes>.activities.first { await a.update(content); watch(a) }
            else if let a = try? Activity.request(attributes: RoadWatchAttributes(name: "Road Watch"), content: content, pushType: nil) { watch(a) }
        } else {
            try? await Task.sleep(nanoseconds: 800_000_000)   // let the web view's own end() finish first
            endingByUs = true
            for a in Activity<RoadWatchAttributes>.activities { await a.end(nil, dismissalPolicy: .immediate) }
            if let a = try? Activity.request(attributes: RoadWatchAttributes(name: "Road Watch"), content: content, pushType: nil) {
                try? await Task.sleep(nanoseconds: 5_000_000_000)
                await a.end(content, dismissalPolicy: .immediate)
            }
            endingByUs = false
        }
    }

    /// Swiping the Live Activity away while a warning is up dismisses that warning too.
    @available(iOS 16.2, *)
    static func watch(_ activity: Activity<RoadWatchAttributes>) {
        guard watched.insert(activity.id).inserted else { return }
        Task {
            for await s in activity.activityStateUpdates {
                if s == .dismissed || s == .ended {
                    if !endingByUs && alertActive {
                        alertActive = false
                        await MainActor.run {
                            UserDefaults.standard.set("dismiss", forKey: RadarCommand.key)
                            RadarCommand.flush()
                        }
                    }
                    watched.remove(activity.id)
                    break
                }
            }
        }
    }
}
