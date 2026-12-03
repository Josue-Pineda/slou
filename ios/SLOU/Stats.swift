import SwiftUI

// Her streak, weekly goal, milestones, onboarding progress and numbers on Inicio (/me/stats).

struct MyStats: Decodable {
    struct Day: Decodable { let date: String; let attended: Bool; let booked: Bool }
    struct Month: Decodable { let month: String; let classes: Int }
    struct WelcomeStage: Decodable { let done: Int; let target: Int }
    let total: Int
    let days: Int
    let thisMonth: Int
    let last30: Int
    let streakWeeks: Int
    let bestStreakWeeks: Int
    let attendedThisWeek: Bool
    let week: [Day]
    let monthDays: [Day]?
    let months: [Month]
    let favoriteWeekday: Int?
    let favoriteHour: Int?
    let firstClass: String?
    let nextMilestone: Int?
    let reachedMilestone: Int?
    let classesToNextMilestone: Int?
    let justHitMilestone: Int?
    let weeklyGoal: Int?
    let thisWeekCount: Int?
    let welcomeStage: WelcomeStage?
    let returnedAfterBreak: Bool?
    let notifyNudges: Bool?
}

struct WelcomeGuideCard: View {
    let stage: MyStats.WelcomeStage
    let onBook: () -> Void
    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Label("Primeras \(stage.target) clases en SLOU", systemImage: "sparkles")
                    .font(.headline).foregroundStyle(Color.ink)
                Spacer()
                Text("\(stage.done) de \(stage.target)")
                    .font(.caption.weight(.semibold)).foregroundStyle(Color.ok)
            }
            HStack(spacing: 8) {
                ForEach(0..<stage.target, id: \.self) { i in
                    Capsule()
                        .fill(i < stage.done ? Color.ok : Color.passMid)
                        .frame(height: 8)
                }
            }
            Text("Trae calcetines antiderrapantes y llega 10 minutos antes para ajustar tu Reformer con calma.")
                .font(.subheadline).foregroundStyle(Color.bodyText)
            Button("Agendar mi siguiente clase", action: onBook)
                .font(.subheadline.weight(.semibold)).foregroundStyle(Color.ink)
        }
        .padding(18)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.surface, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
    }
}

struct MilestoneProgressCard: View {
    let stats: MyStats
    let onBook: () -> Void
    let onShare: (Int) -> Void

    var body: some View {
        let prev = stats.reachedMilestone ?? 0
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Label("\(stats.total) \(stats.total == 1 ? "clase completada" : "clases completadas")", systemImage: "trophy")
                    .font(.headline).foregroundStyle(Color.ink)
                Spacer()
                if let reached = stats.reachedMilestone {
                    Button { onShare(reached) } label: {
                        Label("Compartir", systemImage: "square.and.arrow.up").font(.subheadline.weight(.semibold))
                    }.foregroundStyle(Color.ink)
                }
            }
            if let next = stats.nextMilestone {
                let span = Double(max(next - prev, 1))
                let done = Double(max(0, min(stats.total - prev, next - prev)))
                ProgressView(value: done, total: span).tint(Color.ink)
                let remaining = stats.classesToNextMilestone ?? (next - stats.total)
                Text(remaining == 1
                     ? "\(stats.total) de \(next) clases · ¡Solo 1 clase para tu hito de \(next)!"
                     : "\(stats.total) de \(next) clases · Faltan \(remaining) para tu hito de \(next)")
                    .font(.subheadline).foregroundStyle(Color.bodyText)
                if remaining <= 3 {
                    Button("Reservar mi siguiente clase", action: onBook)
                        .font(.subheadline.weight(.semibold)).foregroundStyle(Color.ink)
                }
            }
        }
        .padding(18)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.surface, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
    }
}

/// Vertical 9:16 milestone card rendered to a PNG for Instagram Stories and WhatsApp.
struct MilestoneStoryCard: View {
    let milestone: Int
    let clientName: String

    var body: some View {
        ZStack {
            Color.page
            VStack(spacing: 18) {
                Capsule().fill(Color.brand).frame(width: 56, height: 5)
                Text("SLOU STUDIO · REFORMER PILATES")
                    .font(.caption.weight(.bold)).foregroundStyle(Color.muted)
                Spacer(minLength: 12)
                Text("\(milestone)")
                    .font(.system(size: 112, weight: .bold)).monospacedDigit().foregroundStyle(Color.ink)
                Text(milestone == 1 ? "PRIMERA CLASE" : "CLASES EN SLOU")
                    .font(.title3.weight(.bold)).foregroundStyle(Color.ink)
                Text("Constancia en el Reformer")
                    .font(.subheadline.weight(.semibold)).foregroundStyle(Color.ink)
                    .padding(.horizontal, 18).padding(.vertical, 8)
                    .background(Color.practice, in: Capsule())
                Spacer(minLength: 12)
                if !clientName.isEmpty {
                    Text(clientName).font(.headline).foregroundStyle(Color.muted)
                }
                Text("sloustudio.com.mx").font(.caption).foregroundStyle(Color.muted)
            }
            .padding(32)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Color.surface, in: RoundedRectangle(cornerRadius: 28, style: .continuous))
            .padding(24)
        }
        .frame(width: 360, height: 640)
    }
}

struct MilestoneCelebrationSheet: View {
    @Environment(\.dismiss) private var dismiss
    let milestone: Int
    let clientName: String

    @MainActor
    private func renderedImage() -> Image {
        let renderer = ImageRenderer(content: MilestoneStoryCard(milestone: milestone, clientName: clientName))
        renderer.scale = 3
        if let uiImage = renderer.uiImage {
            return Image(uiImage: uiImage)
        }
        return Image(systemName: "trophy")
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 18) {
                    Text(milestone == 1 ? "¡Tu primera clase en SLOU!" : "¡\(milestone) clases en SLOU!")
                        .font(.title2.weight(.bold)).foregroundStyle(Color.ink)
                    MilestoneStoryCard(milestone: milestone, clientName: clientName)
                        .scaleEffect(0.68)
                        .frame(width: 245, height: 435)
                        .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
                    Text("Comparte tu logro en Instagram Stories o WhatsApp.")
                        .font(.subheadline).foregroundStyle(Color.bodyText).multilineTextAlignment(.center)
                    ShareLink(
                        item: renderedImage(),
                        preview: SharePreview(
                            milestone == 1 ? "Mi primera clase en SLOU" : "\(milestone) clases en SLOU",
                            image: renderedImage()
                        )
                    ) {
                        Label("Compartir logro", systemImage: "square.and.arrow.up")
                            .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(PrimaryButtonStyle())
                }
                .padding(20)
            }
            .background(Color.page)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cerrar") { dismiss() } } }
        }
    }
}

struct StreakCard: View {
    let stats: MyStats
    var onChangeGoal: ((Int) -> Void)? = nil
    private static let letters = ["L", "M", "M", "J", "V", "S", "D"]

    private var title: String {
        if stats.returnedAfterBreak == true { return "Qué gusto tenerte de vuelta" }
        switch stats.streakWeeks {
        case 0: return "Tu semana en SLOU"
        case 1: return "1 semana seguida"
        default: return "\(stats.streakWeeks) semanas seguidas"
        }
    }
    private var subtitle: String {
        if stats.returnedAfterBreak == true { return "Cada clase suma. Retomas tu ritmo esta semana." }
        if stats.streakWeeks > 0 && !stats.attendedThisWeek { return "Ven esta semana para mantener tu ritmo." }
        if stats.streakWeeks == 0 { return "Toma una clase esta semana y empieza a sumar." }
        if stats.bestStreakWeeks > stats.streakWeeks { return "Tu mejor racha: \(stats.bestStreakWeeks) semanas." }
        return "¡Es tu mejor racha!"
    }

    var body: some View {
        let goal = stats.weeklyGoal ?? 2
        let count = stats.thisWeekCount ?? 0
        Panel {
            HStack(alignment: .center, spacing: 12) {
                Image(systemName: "flame.fill").font(.system(size: 30))
                    .foregroundStyle(stats.streakWeeks > 0 || stats.returnedAfterBreak == true ? Color(hex: 0xD2703F) : Color.muted.opacity(0.5))
                VStack(alignment: .leading, spacing: 2) {
                    Text(title).font(.title3.weight(.bold)).foregroundStyle(Color.ink)
                    Text(subtitle).font(.subheadline).foregroundStyle(Color.bodyText)
                }
            }
            HStack(spacing: 0) {
                ForEach(Array(stats.week.enumerated()), id: \.offset) { i, d in
                    let today = d.date == AgendaView.iso(.now)
                    VStack(spacing: 6) {
                        Text(Self.letters[i]).font(.system(size: 12, weight: .semibold)).foregroundStyle(today ? Color.ink : Color.muted)
                        ZStack {
                            Circle().fill(d.attended ? Color.brand : Color.passMid)
                            if d.booked && !d.attended { Circle().stroke(Color.ink, style: StrokeStyle(lineWidth: 1.5, dash: [3, 3])) }
                            if today { Circle().stroke(Color.ink, lineWidth: 2) }
                            if d.attended { Image(systemName: "checkmark").font(.system(size: 12, weight: .bold)).foregroundStyle(Color.ink) }
                        }
                        .frame(width: 32, height: 32)
                    }
                    .frame(maxWidth: .infinity)
                    .accessibilityElement()
                    .accessibilityLabel("\(Fmt.long(d.date)): \(d.attended ? "viniste" : d.booked ? "tienes clase" : "sin clase")")
                }
            }
            if let onChangeGoal {
                VStack(alignment: .leading, spacing: 6) {
                    Text("Meta semanal: \(count) de \(goal) \(goal == 1 ? "clase" : "clases")")
                        .font(.caption).foregroundStyle(Color.muted)
                    HStack(spacing: 6) {
                        ForEach(1...5, id: \.self) { n in
                            Button("\(n)/sem") { onChangeGoal(n) }
                                .font(.caption.weight(.semibold))
                                .padding(.horizontal, 10).padding(.vertical, 6)
                                .background(goal == n ? Color.ink : Color.passMid, in: Capsule())
                                .foregroundStyle(goal == n ? Color.surface : Color.ink)
                                .buttonStyle(.plain)
                        }
                    }
                }
            }
        }
    }
}

struct StatsGrid: View {
    let stats: MyStats
    /// The API counts 1 = Monday … 7 = Sunday.
    static func weekdayName(_ n: Int) -> String? { (1...7).contains(n) ? ["lunes", "martes", "miércoles", "jueves", "viernes", "sábados", "domingos"][n - 1] : nil }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            LazyVGrid(columns: [GridItem(.flexible(), spacing: 12), GridItem(.flexible())], spacing: 12) {
                StatTile(value: "\(stats.total)", label: stats.total == 1 ? "clase en SLOU" : "clases en SLOU", icon: "figure.pilates")
                StatTile(value: "\(stats.thisMonth)", label: "este mes", icon: "calendar")
                StatTile(value: "\(stats.days)", label: stats.days == 1 ? "día que has venido" : "días que has venido", icon: "sun.max")
                if let next = stats.nextMilestone {
                    StatTile(value: "\(next - stats.total)", label: "para llegar a \(next) clases", icon: "trophy")
                } else {
                    StatTile(value: "\(stats.bestStreakWeeks)", label: "semanas de tu mejor racha", icon: "trophy")
                }
            }
            if stats.total > 0 {
                Panel {
                    TagText("Tus últimos meses")
                    MonthBars(months: stats.months)
                    let facts = [
                        stats.favoriteWeekday.flatMap(Self.weekdayName).map { "Vienes más los \($0)" },
                        stats.favoriteHour.map { "a las \($0 % 12 == 0 ? 12 : $0 % 12) \($0 < 12 ? "am" : "pm")" },
                    ].compactMap { $0 }.joined(separator: ", ")
                    if !facts.isEmpty { Text(facts + ".").font(.subheadline).foregroundStyle(Color.bodyText) }
                    if let first = stats.firstClass { Text("Con SLOU desde \(Fmt.monthYear(first)).").font(.subheadline).foregroundStyle(Color.muted) }
                }
            }
        }
    }
}

struct StatTile: View {
    let value: String
    let label: String
    let icon: String
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Image(systemName: icon).font(.subheadline).foregroundStyle(Color.brand)
            Text(value).font(.system(size: 28, weight: .semibold)).monospacedDigit().tracking(0).foregroundStyle(Color.ink)
            Text(label).font(.caption).foregroundStyle(Color.bodyText).lineLimit(2, reservesSpace: true)
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.surface, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
    }
}

struct MonthBars: View {
    let months: [MyStats.Month]
    var body: some View {
        let top = max(months.map(\.classes).max() ?? 1, 1)
        HStack(alignment: .bottom, spacing: 10) {
            ForEach(months, id: \.month) { m in
                VStack(spacing: 4) {
                    Text(m.classes > 0 ? "\(m.classes)" : "").font(.caption2.weight(.semibold)).foregroundStyle(Color.ink)
                    RoundedRectangle(cornerRadius: 5, style: .continuous)
                        .fill(m.month == months.last?.month ? Color.ink : Color.brand)
                        .frame(height: max(4, CGFloat(m.classes) / CGFloat(top) * 70))
                    Text(Fmt.monthShort(m.month)).font(.caption2.weight(.medium)).foregroundStyle(Color.muted)
                }
                .frame(maxWidth: .infinity)
            }
        }
        .frame(height: 104, alignment: .bottom)
        .accessibilityElement()
        .accessibilityLabel(months.map { "\(Fmt.monthShort($0.month)): \($0.classes)" }.joined(separator: ", "))
    }
}

extension Fmt {
    /// "2026-10" → "oct"
    static func monthShort(_ ym: String) -> String {
        day(ym + "-15").formatted(.dateTime.month(.abbreviated).locale(Locale(identifier: "es_MX"))).replacingOccurrences(of: ".", with: "")
    }
    /// "2025-10-03" → "octubre de 2025"
    static func monthYear(_ iso: String) -> String {
        day(iso).formatted(.dateTime.month(.wide).year().locale(Locale(identifier: "es_MX")))
    }
}
