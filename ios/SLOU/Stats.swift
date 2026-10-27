import SwiftUI

// Her streak and numbers on Inicio (/me/stats): weeks in a row with a class,
// this week's days, and a few facts from her classes at SLOU.

struct MyStats: Decodable {
    struct Day: Decodable { let date: String; let attended: Bool; let booked: Bool }
    struct Month: Decodable { let month: String; let classes: Int }
    let total: Int
    let days: Int
    let thisMonth: Int
    let last30: Int
    let streakWeeks: Int
    let bestStreakWeeks: Int
    let attendedThisWeek: Bool
    let week: [Day]
    let months: [Month]
    let favoriteWeekday: Int?
    let favoriteHour: Int?
    let firstClass: String?
    let nextMilestone: Int?
}

struct StreakCard: View {
    let stats: MyStats
    private static let letters = ["L", "M", "M", "J", "V", "S", "D"]

    private var title: String {
        switch stats.streakWeeks {
        case 0: return "Empieza tu racha"
        case 1: return "1 semana seguida"
        default: return "\(stats.streakWeeks) semanas seguidas"
        }
    }
    private var subtitle: String {
        if stats.streakWeeks > 0 && !stats.attendedThisWeek { return "Ven esta semana para no perderla." }
        if stats.streakWeeks == 0 { return "Toma una clase esta semana y empieza a sumar." }
        if stats.bestStreakWeeks > stats.streakWeeks { return "Tu mejor racha: \(stats.bestStreakWeeks) semanas." }
        return "¡Es tu mejor racha!"
    }

    var body: some View {
        Panel {
            HStack(alignment: .center, spacing: 12) {
                Image(systemName: "flame.fill").font(.system(size: 30))
                    .foregroundStyle(stats.streakWeeks > 0 ? Color(hex: 0xD2703F) : Color.muted.opacity(0.5))
                VStack(alignment: .leading, spacing: 2) {
                    Text(title).font(.title3.weight(.bold)).foregroundStyle(Color.ink)
                    Text(subtitle).font(.subheadline).foregroundStyle(Color.bodyText)
                }
            }
            HStack(spacing: 0) {
                ForEach(Array(stats.week.enumerated()), id: \.offset) { i, d in
                    let today = d.date == AgendaView.iso(.now)
                    VStack(spacing: 6) {
                        Text(Self.letters[i]).font(.system(size: 11, weight: .semibold, design: .monospaced)).foregroundStyle(today ? Color.ink : Color.muted)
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
            Text(value).font(.system(size: 28, weight: .bold, design: .rounded)).foregroundStyle(Color.ink)
            Text(label).font(.caption).foregroundStyle(Color.bodyText).lineLimit(2, reservesSpace: true)
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.surface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).stroke(Color.ink.opacity(0.08)))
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
                    Text(Fmt.monthShort(m.month)).font(.system(size: 10, weight: .medium, design: .monospaced)).foregroundStyle(Color.muted)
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
