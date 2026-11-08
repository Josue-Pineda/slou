import SwiftUI

/// Occupancy (booked places vs capacity) and attendance (who actually came) of
/// the studio's classes. Rules and figures come from /admin/stats/reservations;
/// this screen only lays them out, as the web's Estadísticas → Reservas.
struct ReservationStats: Decodable {
    struct Row: Decodable, Identifiable {
        let label: String
        let key: Key
        let classes: Int
        let reservations: Int
        let avgReservations: Double
        let occupancy: Double?
        let attended: Int
        let avgAttended: Double
        let attendance: Double?
        let attendedOccupancy: Double?
        let noShow: Int
        let pending: Int
        let cancelled: Int
        let cancelRate: Double?
        let avgCounted: Double?
        var id: String { key.text }
    }
    /// The server keys weekdays by number and everything else by text.
    enum Key: Decodable {
        case number(Int), text(String)
        init(from decoder: Decoder) throws {
            let c = try decoder.singleValueContainer()
            if let n = try? c.decode(Int.self) { self = .number(n) } else { self = .text(try c.decode(String.self)) }
        }
        var text: String { switch self { case .number(let n): return String(n); case .text(let s): return s } }
    }
    struct Summary: Decodable {
        let classes: Int
        let reservations: Int
        let avgReservations: Double
        let occupancy: Double?
        let attended: Int
        let avgAttended: Double
        let attendance: Double?
        let attendedOccupancy: Double?
        let noShow: Int
        let pending: Int
        let cancelled: Int
        let cancelRate: Double?
        let cancelledClasses: Int
    }
    struct Platform: Decodable, Identifiable {
        let label: String
        let reservations: Int
        let attended: Int
        let noShow: Int
        let cancelled: Int
        let attendance: Double?
        var id: String { label }
    }
    struct OneClass: Decodable, Identifiable {
        let date: String
        let time: String
        let teacher: String
        let reservations: Int
        let attended: Int
        let noShow: Int
        let cancelled: Int
        let counted: Int?
        var id: String { date + time }
    }
    let from: String
    let to: String
    let since: String
    let beds: Int
    let limited: Bool
    let summary: Summary
    let byWeek: [Row]
    let byWeekday: [Row]
    let byHour: [Row]
    let byTeacher: [Row]
    let byType: [Row]
    let byPlatform: [Platform]
    let classes: [OneClass]
}

struct ClassAnalysisView: View {
    enum Group: String, CaseIterable, Identifiable {
        case week, weekday, hour, teacher, type
        var id: String { rawValue }
        var title: String {
            switch self { case .week: "Semana"; case .weekday: "Día"; case .hour: "Horario"; case .teacher: "Maestra"; case .type: "Tipo de clase" }
        }
    }
    @State private var days = 30
    @State private var group: Group = .weekday
    @State private var data: ReservationStats?
    @State private var error: String?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                PillSwitch(selection: $days, options: [(7, "7 días"), (30, "30 días"), (90, "90 días")])
                if let d = data {
                    if d.summary.classes == 0 {
                        Text("Aún no hay clases con reservas en este periodo.").foregroundStyle(Color.muted)
                    } else {
                        content(d)
                    }
                } else if error == nil {
                    SkeletonList(rows: 4).padding(.horizontal, -16)
                }
                if let error { Text(error).foregroundStyle(Color.danger) }
            }
            .padding(.horizontal, 16).padding(.bottom, 24)
        }
        .background(Color.page)
        .navigationTitle("Reservas y asistencia")
        .navigationBarTitleDisplayMode(.inline)
        .refreshable { await load() }
        .task(id: days) { await load() }
    }

    @ViewBuilder private func content(_ d: ReservationStats) -> some View {
        let s = d.summary
        Text("Clases del \(Self.day(d.from)) al \(Self.day(d.to)) que ya empezaron\(d.limited ? " (reservas completas desde el \(Self.day(d.since)))" : ""). Cupo de \(d.beds) por clase; SLOU y Fitune, con plataformas y cortesías.")
            .font(.caption).foregroundStyle(Color.muted)
        HStack(spacing: 12) {
            MetricTile(label: "Ocupación", value: Self.pct(s.occupancy), note: String(format: "%.1f reservas por clase de %d", s.avgReservations, d.beds), dark: true)
            MetricTile(label: "Asistencia", value: Self.pct(s.attendance), note: String(format: "%.1f llegaron por clase", s.avgAttended), index: 1)
        }
        HStack(spacing: 12) {
            MetricTile(label: "No llegaron", value: "\(s.noShow)", note: "de \(s.reservations) reservas" + (s.pending > 0 ? " · \(s.pending) sin marcar" : ""), index: 2)
            MetricTile(label: "Cancelaciones", value: "\(s.cancelled)", note: "\(Self.pct(s.cancelRate)) de lo reservado", index: 3)
        }

        SectionTitle("Reservar contra asistir")
        Picker("Agrupar por", selection: $group) {
            ForEach(Group.allCases) { Text($0.title).tag($0) }
        }
        .pickerStyle(.menu).tint(Color.ink)
        HStack(spacing: 14) {
            legend(Color.brand, "Reservas")
            legend(Color.ink, "Llegaron")
            Text("del cupo de \(d.beds)").font(.caption).foregroundStyle(Color.muted)
        }
        VStack(spacing: 0) {
            ForEach(rows(d)) { r in
                pairRow(r)
                if r.id != rows(d).last?.id { Divider().padding(.leading, 16) }
            }
        }
        .background(Color.surface, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
        Text("Asistencia = llegaron ÷ (llegaron + no llegaron). Las reservas sin marcar no entran al porcentaje. El conteo de Clases es otro registro y se muestra aparte.")
            .font(.caption).foregroundStyle(Color.muted)

        SectionTitle("Por plataforma")
        VStack(spacing: 0) {
            ForEach(d.byPlatform) { p in
                HStack {
                    Text(p.label).font(.subheadline.weight(.medium))
                    Spacer()
                    Text("\(p.attended) de \(p.reservations) llegaron · \(Self.pct(p.attendance))").font(.subheadline).monospacedDigit()
                }
                .padding(.horizontal, 16).padding(.vertical, 12)
                .accessibilityElement(children: .combine)
            }
        }
        .background(Color.surface, in: RoundedRectangle(cornerRadius: 20, style: .continuous))

        SectionTitle("Clases recientes")
        VStack(alignment: .leading, spacing: 0) {
            ForEach(d.classes.prefix(10)) { c in
                VStack(alignment: .leading, spacing: 2) {
                    Text("\(Self.day(c.date, weekday: true)) · \(Self.clock(c.time))").font(.subheadline.weight(.semibold))
                    Text("\(c.reservations) de \(d.beds) reservadas, \(c.attended) llegaron" + (c.noShow > 0 ? " · \(c.noShow) no llegaron" : "") + (c.cancelled > 0 ? " · \(c.cancelled) cancelaron" : ""))
                        .font(.subheadline)
                    Text(c.teacher + (c.counted.map { " · conteo \($0)" } ?? "")).font(.caption).foregroundStyle(Color.muted)
                }
                .padding(.horizontal, 16).padding(.vertical, 10)
                .accessibilityElement(children: .combine)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.surface, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
    }

    private func rows(_ d: ReservationStats) -> [ReservationStats.Row] {
        switch group { case .week: d.byWeek; case .weekday: d.byWeekday; case .hour: d.byHour; case .teacher: d.byTeacher; case .type: d.byType }
    }

    private func label(_ r: ReservationStats.Row) -> String {
        switch group {
        case .week: "Semana del \(Self.day(r.key.text))"
        case .hour: Self.clock(r.label)
        default: r.label
        }
    }

    private func pairRow(_ r: ReservationStats.Row) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .firstTextBaseline) {
                Text(label(r)).font(.subheadline.weight(.semibold))
                Text(r.classes == 1 ? "1 clase" : "\(r.classes) clases").font(.caption).foregroundStyle(Color.muted)
                Spacer()
                Text("Asistencia \(Self.pct(r.attendance))").font(.caption.weight(.semibold)).monospacedDigit()
            }
            bar(r.occupancy, Color.brand, "Reservas \(Self.pct(r.occupancy))")
            bar(r.attendedOccupancy, Color.ink, "Llegaron \(Self.pct(r.attendedOccupancy))")
            Text(String(format: "%.1f reservas y %.1f llegaron por clase", r.avgReservations, r.avgAttended)
                 + " · \(r.noShow) no llegaron · \(r.cancelled) cancelaron"
                 + (r.avgCounted.map { String(format: " · conteo %.1f", $0) } ?? ""))
                .font(.caption).foregroundStyle(Color.muted)
        }
        .padding(.horizontal, 16).padding(.vertical, 12)
        .accessibilityElement(children: .combine)
    }

    private func bar(_ value: Double?, _ color: Color, _ text: String) -> some View {
        HStack(spacing: 8) {
            GeometryReader { g in
                ZStack(alignment: .leading) {
                    Capsule().fill(Color.passMid)
                    Capsule().fill(color).frame(width: g.size.width * min(1, (value ?? 0) / 100))
                }
            }
            .frame(height: 9)
            Text(text).font(.caption).monospacedDigit().frame(minWidth: 96, alignment: .trailing)
        }
    }

    private func legend(_ color: Color, _ text: String) -> some View {
        HStack(spacing: 5) {
            RoundedRectangle(cornerRadius: 3).fill(color).frame(width: 10, height: 10)
            Text(text).font(.caption)
        }
    }

    private func load() async {
        do {
            data = try await API.shared.get("/admin/stats/reservations?days=\(days)", as: ReservationStats.self)
            error = nil
        } catch {
            self.error = error.localizedDescription
        }
    }

    static func pct(_ v: Double?) -> String { v.map { "\(Int($0.rounded())) %" } ?? "—" }
    static func clock(_ t: String) -> String {
        let parts = t.split(separator: ":").compactMap { Int($0) }
        guard parts.count == 2 else { return t }
        let h = parts[0] % 12 == 0 ? 12 : parts[0] % 12
        return String(format: "%d:%02d %@", h, parts[1], parts[0] < 12 ? "am" : "pm")
    }
    static func day(_ d: String, weekday: Bool = false) -> String {
        let f = DateFormatter()
        f.locale = Locale(identifier: "es_MX")
        f.dateFormat = "yyyy-MM-dd"
        guard let date = f.date(from: d) else { return d }
        f.dateFormat = weekday ? "EEE d MMM" : "d MMM"
        return f.string(from: date)
    }
}
