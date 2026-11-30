import ActivityKit
import Foundation

// Shared by the app (which starts/updates the activity) and the widget extension (which draws it).
@available(iOS 16.1, *)
struct RoadWatchAttributes: ActivityAttributes {
    public struct ContentState: Codable, Hashable {
        var title: String      // "Speed camera ahead", "All clear", "Standing by"
        var detail: String     // road / distance line
        var tier: Int          // 0 clear, 1 heads-up, 2 warning, 3 critical
        var kind: String       // camera, military, hotspot, crash, closure, police, fire, hospital, courthouse, clear
        var speedMph: Int
        // Several alerts at once: the app rotates through them every few seconds.
        var index: Int? = nil  // 1-based position of the alert being shown
        var total: Int? = nil  // how many alerts are active
        var next: String? = nil // title of the next alert in the rotation
        var smallOn: Bool? = nil  // show the alert on Apple Watch / CarPlay (small family); nil = yes
        var watchOK: Bool? = nil  // show an OK button on Apple Watch / CarPlay (small family); nil = yes
    }
    var name: String
}
