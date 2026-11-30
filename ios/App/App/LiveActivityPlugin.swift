import Capacitor
import ActivityKit
import UserNotifications
import UIKit
import CoreLocation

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
        CAPPluginMethod(name: "radarState", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
    ]

    @available(iOS 16.2, *)
    private func state(_ call: CAPPluginCall) -> RoadWatchAttributes.ContentState {
        RadarLive.alertActive = (call.getInt("tier") ?? 0) > 0
        return RoadWatchAttributes.ContentState(
            title: call.getString("title") ?? "Road Watch",
            detail: call.getString("detail") ?? "",
            tier: call.getInt("tier") ?? 0,
            kind: call.getString("kind") ?? "clear",
            speedMph: call.getInt("speedMph") ?? 0,
            index: call.getInt("index"),
            total: call.getInt("total"),
            next: call.getString("next"),
            smallOn: call.getBool("smallOn"),
            watchOK: call.getBool("watchOK"))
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

    /// Diagnostics for the in-app "Test Live Activity" button.
    @objc func status(_ call: CAPPluginCall) {
        var enabled = false, count = 0
        if #available(iOS 16.2, *) {
            enabled = ActivityAuthorizationInfo().areActivitiesEnabled
            count = Activity<RoadWatchAttributes>.activities.count
        }
        let plugins = Bundle.main.builtInPlugInsPath.flatMap { try? FileManager.default.contentsOfDirectory(atPath: $0) } ?? []
        call.resolve(["enabled": enabled, "count": count, "widget": plugins.contains { $0.contains("RoadWatchWidget") }])
    }

    @objc func radarState(_ call: CAPPluginCall) {
        RadarLive.on = call.getBool("on") ?? true
        if RadarLive.on { AppWake.mgr.startMonitoringSignificantLocationChanges() } else { AppWake.mgr.stopMonitoringSignificantLocationChanges() }
        call.resolve()
    }

    @objc func end(_ call: CAPPluginCall) {
        guard #available(iOS 16.2, *) else { return call.resolve() }
        let final: RoadWatchAttributes.ContentState? = call.getString("title") == nil ? nil : state(call)
        Task {
            await RadarLive.endAll(final: final)
            call.resolve()
        }
    }
}

/// Shared Live Activity helpers: the "Radar ON" / "Radar OFF" activity (started from the NFC / Shortcuts intent, app closed)
/// and "swipe away = dismiss the warning".
/// iOS only lets an app start a Live Activity when the user triggered it (app open, or an App Intent like the NFC tap).
/// So the intent starts it right inside perform(), before anything else. Starting one from a plain background
/// task (e.g. an alert while you drive) needs an APNs push-to-start, which needs a paid Apple developer account.
enum RadarLive {
    static var alertActive = false
    static var endingByUs = false
    private static var watched = Set<String>()
    private static let onKey = "rw_radar_on"

    /// Last known radar state (JS keeps it current). Radar defaults to on in the native app.
    static var on: Bool {
        get { UserDefaults.standard.object(forKey: onKey) as? Bool ?? true }
        set { UserDefaults.standard.set(newValue, forKey: onKey) }
    }

    @available(iOS 16.2, *)
    private static func radarState(_ on: Bool) -> RoadWatchAttributes.ContentState {
        RoadWatchAttributes.ContentState(title: on ? "Radar ON" : "Radar OFF",
                                         detail: on ? "Standing by until you drive" : "Not watching",
                                         tier: 0, kind: on ? "radar" : "radaroff", speedMph: 0)
    }

    /// Shows the ON / OFF Live Activity with the alert sound + vibration (like Duolingo's streak activity).
    /// Must be called directly from the intent's perform().
    @available(iOS 16.2, *)
    static func show(on newOn: Bool) async {
        on = newOn
        guard ActivityAuthorizationInfo().areActivitiesEnabled else { return }
        let content = ActivityContent(state: radarState(newOn), staleDate: nil)
        let alert = AlertConfiguration(
            title: LocalizedStringResource(stringLiteral: newOn ? "Radar ON" : "Radar OFF"),
            body: LocalizedStringResource(stringLiteral: newOn ? "Road Watch is watching the road." : "Road Watch stopped watching."),
            sound: .default)   // an alert update is what makes the phone chime + vibrate and expands the Dynamic Island
        var activity = Activity<RoadWatchAttributes>.activities.first
        if activity == nil {
            activity = try? Activity.request(attributes: RoadWatchAttributes(name: "Road Watch"), content: content, pushType: nil)
        }
        guard let a = activity else { return }
        watch(a)
        await a.update(content, alertConfiguration: alert)
        if !newOn {
            endingByUs = true
            await a.end(content, dismissalPolicy: .after(Date().addingTimeInterval(6)))
            endingByUs = false
        }
    }

    /// Ends every activity. With `final`, the last frame stays up for a few seconds (e.g. "Radar OFF").
    @available(iOS 16.2, *)
    static func endAll(final: RoadWatchAttributes.ContentState?) async {
        endingByUs = true
        for a in Activity<RoadWatchAttributes>.activities {
            if let f = final { await a.end(ActivityContent(state: f, staleDate: nil), dismissalPolicy: .after(Date().addingTimeInterval(6))) }
            else { await a.end(nil, dismissalPolicy: .immediate) }
        }
        endingByUs = false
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

enum AppWake { static let mgr = CLLocationManager() }
