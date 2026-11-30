import ActivityKit
import SwiftUI
import WidgetKit

@main
struct RoadWatchWidgetBundle: WidgetBundle {
    var body: some Widget { RoadWatchLiveActivity() }
}

private func alertTint(_ kind: String, _ tier: Int) -> Color {
    if kind == "radaroff" { return .gray }
    if tier == 0 { return Color(red: 0.25, green: 0.73, blue: 0.31) }   // all clear green
    switch kind {
    case "camera": return Color(red: 0.94, green: 0.71, blue: 0.16)
    case "military": return Color(red: 0.66, green: 0.33, blue: 0.97)
    case "hotspot": return Color(red: 1.0, green: 0.18, blue: 0.70)
    case "crash": return Color(red: 1.0, green: 0.23, blue: 0.19)
    case "closure": return Color(red: 1.0, green: 0.58, blue: 0.0)
    case "police": return Color(red: 0.31, green: 0.55, blue: 1.0)
    case "fire": return Color(red: 0.73, green: 0.11, blue: 0.11)
    case "hospital": return Color(red: 0.08, green: 0.72, blue: 0.65)
    case "courthouse": return Color(red: 0.83, green: 0.64, blue: 0.45)
    default: return .gray
    }
}

// OK button (iOS 17+): dismisses the current alert from the Lock Screen / Dynamic Island.
private struct OKButton: View {
    var body: some View {
        if #available(iOS 17.0, *) {
            // Fixed-size capsule: a bordered-prominent button gets squeezed into a vertical "O/K" circle when the
            // title / detail text is long (military bases), so size it explicitly and forbid wrapping.
            Button(intent: DismissAlertIntent()) {
                Text("OK")
                    .font(.subheadline.bold())
                    .lineLimit(1)
                    .fixedSize()
                    .foregroundColor(.black)
                    .padding(.horizontal, 14).padding(.vertical, 6)
                    .background(Capsule().fill(Color.white))
            }
            .buttonStyle(.plain)
            .fixedSize()
            .layoutPriority(2)
        }
    }
}

private func symbol(_ kind: String) -> String {
    switch kind {
    case "camera": return "camera.fill"
    case "military": return "shield.lefthalf.filled"
    case "hotspot": return "eye.fill"
    case "crash": return "exclamationmark.triangle.fill"
    case "closure": return "nosign"
    case "police": return "light.beacon.max.fill"
    case "fire": return "flame.fill"
    case "hospital": return "cross.fill"
    case "courthouse": return "building.columns.fill"
    case "radar": return "dot.radiowaves.left.and.right"
    case "radaroff": return "power"
    default: return "location.north.fill"
    }
}

// Compact Dynamic Island (collapsed pill): a lone "!" floats far from the icon and looks like an error.
// Show the distance instead ("0.3mi", pulled from the detail line), falling back to "!" only if there isn't one.
private func compactDistance(_ detail: String) -> String? {
    guard let last = detail.split(separator: "·").last?.trimmingCharacters(in: .whitespaces),
          last.first?.isNumber == true else { return nil }
    return last.replacingOccurrences(of: " ", with: "")
}

private func showsSpeed(_ kind: String) -> Bool { kind != "radar" && kind != "radaroff" }

// Lock Screen / banner (iOS), plus the Apple Watch Smart Stack and CarPlay (iOS 18 "small" family).
// Those two used to fall back to the compact Dynamic Island pill: just an icon and a distance.
// The small family gets the full alert: icon, alert name, road / distance detail and speed.
// Watch and CarPlay don't allow buttons, so the OK button only appears on the phone.
private struct RoadWatchLockView: View {
    let state: RoadWatchAttributes.ContentState

    var body: some View {
        FamilyPicker(content: self)
    }

    private struct FamilyPicker: View {
        let content: RoadWatchLockView
        @Environment(\.activityFamily) private var family
        var body: some View {
            if family == .small { content.small } else { content.full }
        }
    }

    fileprivate var small: some View {
        Group {
            if state.smallOn == false {
                Text("Road Watch").font(.caption).foregroundColor(.white.opacity(0.5))
                    .padding(.horizontal, 16).padding(.vertical, 4)
                    .activityBackgroundTint(Color.black.opacity(0.85))
            } else { smallFull }
        }
    }

    fileprivate var smallFull: some View {
        // Compact two-line layout so it fits the short CarPlay / Watch banner without clipping.
        HStack(alignment: .center, spacing: 8) {
            Image(systemName: symbol(state.kind))
                .font(.subheadline)
                .foregroundColor(alertTint(state.kind, state.tier))
            VStack(alignment: .leading, spacing: 0) {
                HStack(spacing: 4) {
                    Text(state.title).font(.subheadline.bold()).foregroundColor(.white)
                        .lineLimit(1).minimumScaleFactor(0.5)
                    if let total = state.total, total > 1 {
                        Text("(state.index ?? 1)/(total)")
                            .font(.system(size: 9, weight: .bold).monospacedDigit())
                            .foregroundColor(.white.opacity(0.9))
                            .padding(.horizontal, 4)
                            .background(Capsule().fill(Color.white.opacity(0.2)))
                            .fixedSize()
                    }
                }
                if !state.detail.isEmpty {
                    Text(state.detail).font(.caption2).foregroundColor(.white.opacity(0.75))
                        .lineLimit(1).minimumScaleFactor(0.5)
                }
            }
            Spacer(minLength: 0)
            if showsSpeed(state.kind) {
                Text("(state.speedMph)").font(.footnote.bold().monospacedDigit()).foregroundColor(.white)
                    .lineLimit(1).minimumScaleFactor(0.6)
            }
        }
        .padding(.leading, 18).padding(.trailing, 14)
        .padding(.vertical, 2)
        .activityBackgroundTint(Color.black.opacity(0.85))
        .activitySystemActionForegroundColor(.white)
    }

    fileprivate var full: some View {
        HStack(spacing: 12) {
            Image(systemName: symbol(state.kind))
                .font(.title2)
                .frame(width: 30)
                .foregroundColor(alertTint(state.kind, state.tier))
            VStack(alignment: .leading, spacing: 2) {
                Text(state.title).font(.headline).foregroundColor(.white)
                    .lineLimit(2).minimumScaleFactor(0.7)
                if !state.detail.isEmpty {
                    Text(state.detail).font(.footnote).foregroundColor(.white.opacity(0.7))
                        .lineLimit(1).minimumScaleFactor(0.7)
                }
            }
            .layoutPriority(1)
            Spacer(minLength: 4)
            if state.tier > 0 { OKButton() }
            if showsSpeed(state.kind) {
                VStack(spacing: 0) {
                    Text("\(state.speedMph)").font(.title3.bold().monospacedDigit()).foregroundColor(.white)
                        .lineLimit(1).minimumScaleFactor(0.6)
                    Text("MPH").font(.caption2).foregroundColor(.white.opacity(0.6))
                }
                .frame(minWidth: 38)
            }
        }
        .padding(.horizontal, 20)
        .padding(.vertical, 16)
        .activityBackgroundTint(Color.black.opacity(0.85))
        .activitySystemActionForegroundColor(.white)
    }
}

struct RoadWatchLiveActivity: Widget {
    // Widget extension targets iOS 18+: also show on Apple Watch + CarPlay (small layout).
    var body: some WidgetConfiguration { roadWatchConfig().supplementalActivityFamilies([.small]) }
}

private func roadWatchConfig() -> some WidgetConfiguration {
        ActivityConfiguration(for: RoadWatchAttributes.self) { context in
            RoadWatchLockView(state: context.state)
        } dynamicIsland: { context in
            DynamicIsland {
                // Leading / trailing flank the sensor housing at the top; the .center region sat far below it.
                DynamicIslandExpandedRegion(.leading) {
                    HStack(spacing: 8) {
                        Image(systemName: symbol(context.state.kind)).font(.title3)
                            .foregroundColor(alertTint(context.state.kind, context.state.tier))
                        VStack(alignment: .leading, spacing: 0) {
                            Text(context.state.title).font(.subheadline.bold()).foregroundColor(.white)
                                .lineLimit(1).minimumScaleFactor(0.6)
                            if !context.state.detail.isEmpty {
                                Text(context.state.detail).font(.caption2).foregroundColor(.white.opacity(0.7))
                                    .lineLimit(1).minimumScaleFactor(0.6)
                            }
                        }
                    }
                }
                DynamicIslandExpandedRegion(.trailing) {
                    HStack(spacing: 6) {
                        if context.state.tier > 0 { OKButton() }
                        if showsSpeed(context.state.kind) {
                            Text("(context.state.speedMph)").font(.subheadline.bold().monospacedDigit()).foregroundColor(.white)
                                .lineLimit(1).minimumScaleFactor(0.6)
                        }
                    }
                }
            } compactLeading: {
                Image(systemName: symbol(context.state.kind))
                    .foregroundColor(alertTint(context.state.kind, context.state.tier))
            } compactTrailing: {
                Text(context.state.tier > 0 ? (compactDistance(context.state.detail) ?? "!") : showsSpeed(context.state.kind) ? "\(context.state.speedMph)" : (context.state.kind == "radar" ? "ON" : "OFF"))
                    .font(.caption.bold().monospacedDigit())
                    .lineLimit(1).minimumScaleFactor(0.6)
                    .foregroundColor(alertTint(context.state.kind, context.state.tier))
            } minimal: {
                Image(systemName: symbol(context.state.kind))
                    .foregroundColor(alertTint(context.state.kind, context.state.tier))
            }
            .keylineTint(alertTint(context.state.kind, context.state.tier))
        }
}
