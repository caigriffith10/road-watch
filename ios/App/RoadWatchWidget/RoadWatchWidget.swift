import ActivityKit
import SwiftUI
import WidgetKit

@main
struct RoadWatchWidgetBundle: WidgetBundle {
    var body: some Widget { RoadWatchLiveActivity() }
}

private func tint(_ kind: String, _ tier: Int) -> Color {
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
            Button(intent: DismissAlertIntent()) { Text("OK").font(.subheadline.bold()).padding(.horizontal, 14).padding(.vertical, 6) }
                .buttonStyle(.borderedProminent).tint(.white).foregroundColor(.black)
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
    default: return "location.north.fill"
    }
}

struct RoadWatchLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: RoadWatchAttributes.self) { context in
            // Lock Screen / banner presentation
            HStack(spacing: 12) {
                Image(systemName: symbol(context.state.kind))
                    .font(.title)
                    .foregroundColor(tint(context.state.kind, context.state.tier))
                VStack(alignment: .leading, spacing: 2) {
                    Text(context.state.title).font(.headline).foregroundColor(.white).lineLimit(2)
                    if !context.state.detail.isEmpty {
                        Text(context.state.detail).font(.subheadline).foregroundColor(.white.opacity(0.7)).lineLimit(1)
                    }
                }
                Spacer()
                if context.state.tier > 0 { OKButton() }
                VStack(spacing: 0) {
                    Text("\(context.state.speedMph)").font(.title.bold().monospacedDigit()).foregroundColor(.white)
                    Text("MPH").font(.caption2).foregroundColor(.white.opacity(0.6))
                }
            }
            .padding(14)
            .activityBackgroundTint(Color.black.opacity(0.85))
            .activitySystemActionForegroundColor(.white)
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    Image(systemName: symbol(context.state.kind))
                        .font(.title2)
                        .foregroundColor(tint(context.state.kind, context.state.tier))
                }
                DynamicIslandExpandedRegion(.trailing) {
                    Text("\(context.state.speedMph) mph").font(.headline.monospacedDigit())
                }
                DynamicIslandExpandedRegion(.center) {
                    Text(context.state.title).font(.headline).lineLimit(1)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    HStack {
                        if !context.state.detail.isEmpty {
                            Text(context.state.detail).font(.subheadline).foregroundColor(.secondary).lineLimit(1)
                        }
                        Spacer()
                        if context.state.tier > 0 { OKButton() }
                    }
                }
            } compactLeading: {
                Image(systemName: symbol(context.state.kind))
                    .foregroundColor(tint(context.state.kind, context.state.tier))
            } compactTrailing: {
                Text(context.state.tier > 0 ? "!" : "\(context.state.speedMph)")
                    .font(.caption.bold().monospacedDigit())
                    .foregroundColor(tint(context.state.kind, context.state.tier))
            } minimal: {
                Image(systemName: symbol(context.state.kind))
                    .foregroundColor(tint(context.state.kind, context.state.tier))
            }
            .keylineTint(tint(context.state.kind, context.state.tier))
        }
    }
}
