import SwiftUI

// Staff open attendance totals first; the reservation calendar remains one tap away.
struct AgendaView: View {
    @State private var view = "record"
    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                PillSwitch(selection: $view, options: [("record", "Registrar"), ("bookings", "Horario y reservas")]).padding(.horizontal, 16).padding(.bottom, 8)
                if view == "record" { AttendanceView() } else { BookingsAgendaView() }
            }
            .background(Color.page)
            .navigationTitle("Clases")
            .staffAccountMenu()
        }
    }
    static func iso(_ d: Date) -> String { BookingsAgendaView.iso(d) }
}

// The reservation calendar shows capacity and payment platforms for each class.
struct BookingsAgendaView: View {
    @State private var sync: FituneSync?
    @State private var agenda: Agenda?
    @State private var weekStart: String?
    @State private var day: String?
    @State private var error: String?

    private var days: [String] { guard let a = agenda else { return [] }; return (0..<7).map { PayDate.shift(a.from, days: $0) } }
    private var shownDay: String? { day ?? agenda.map { a in a.classes.contains { $0.date == a.today } ? a.today : (days.first ?? a.from) } }
    private var classes: [Agenda.Klass] { agenda?.classes.filter { $0.date == shownDay } ?? [] }

    var body: some View {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    HStack {
                        Text(agenda.map { Fmt.monthYear($0.from).firstUpper } ?? "Agenda").font(.headline)
                        Spacer()
                        Button { shiftWeek(-7) } label: { Image(systemName: "chevron.left").frame(width: 44, height: 44) }.accessibilityLabel("Semana anterior")
                        Button { weekStart = nil; day = nil } label: { Text("Hoy").font(.subheadline.weight(.semibold)).frame(minWidth: 44, minHeight: 44) }
                        Button { shiftWeek(7) } label: { Image(systemName: "chevron.right").frame(width: 44, height: 44) }.accessibilityLabel("Semana siguiente")
                    }
                    weekStrip
                    if let d = shownDay {
                        HStack {
                            Text(Fmt.long(d)).font(.title3.weight(.semibold)).foregroundStyle(Color.ink)
                            Spacer()
                            let n = classes.reduce(0) { $0 + $1.inBeds.count }
                            Text("\(n) reservas").font(.subheadline).foregroundStyle(Color.muted)
                        }
                    }
                    if let sync, let at = sync.at {
                        DisclosureGroup("Última importación de Fitune: \(at)") {
                            Text("\(sync.rows ?? 0) reservas leídas · \(sync.cancelled ?? 0) cancelaciones importadas").font(.caption)
                            ForEach(Array((sync.result?.issues ?? []).enumerated()), id: \.offset) { _, issue in Text(issue).font(.caption).foregroundStyle(Color.danger) }
                        }
                    }
                    PlatformLegend()
                    if agenda != nil && classes.isEmpty {
                        Panel { Text("No hay clases este día.").foregroundStyle(Color.muted) }
                    }
                    ForEach(classes) { k in
                        NavigationLink { RosterView(date: k.date, time: k.time) } label: { ClassCard(k: k, beds: agenda?.beds ?? 6) }
                            .buttonStyle(.plain)
                    }
                    if let error { Text(error).foregroundStyle(Color.danger) }
                }
                .padding(16)
            }
            .background(Color.page)
            .refreshable { await load() }
            .task(id: weekStart) { await load() }
            .onAppear { if agenda != nil { Task { await load() } } }
            .overlay(alignment: .top) { if agenda == nil && error == nil { SkeletonList(rows: 4).background(Color.page) } }
            .animation(Motion.rise, value: agenda == nil)
    }

    private var weekStrip: some View {
        HStack(spacing: 6) {
            ForEach(days, id: \.self) { d in
                let on = d == shownDay
                let count = agenda?.classes.filter { $0.date == d }.reduce(0) { $0 + $1.inBeds.count } ?? 0
                Button { day = d } label: {
                    VStack(spacing: 2) {
                        Text(Fmt.weekday(d)).font(.system(size: 12, weight: .semibold))
                        Text(Fmt.dayNumber(d)).font(.headline)
                        Text(count > 0 ? "\(count)" : "·").font(.system(size: 10, weight: .semibold)).opacity(count > 0 ? 1 : 0.4)
                    }
                    .frame(maxWidth: .infinity, minHeight: 56)
                    .foregroundStyle(on ? Color.surface : Color.ink)
                    .background(on ? Color.ink : d == agenda?.today ? Color.passMid : Color.surface, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                }
            }
        }
        .buttonStyle(.plain)
        .foregroundStyle(Color.ink)
    }

    private func load() async {
        let from = weekStart ?? ""
        let path = from.isEmpty ? "/staff/bookings/agenda?to=" + Self.iso(Date.now.addingTimeInterval(6 * 86_400)) : "/staff/bookings/agenda?from=\(from)&to=\(Self.iso(Fmt.day(from).addingTimeInterval(6 * 86_400)))"
        do { agenda = try await API.shared.get(path, as: Agenda.self); sync = try? await API.shared.get("/staff/fitune/live", as: FituneSync.self); error = nil }
        catch { self.error = error.localizedDescription }
    }

    private func shiftWeek(_ days: Int) {
        let base = Fmt.day(weekStart ?? agenda?.from ?? Self.iso(.now))
        weekStart = Self.iso(Calendar.current.date(byAdding: .day, value: days, to: base) ?? .now)
        day = nil
    }

    static func iso(_ d: Date) -> String {
        let f = DateFormatter(); f.dateFormat = "yyyy-MM-dd"; f.locale = Locale(identifier: "en_US_POSIX")
        return f.string(from: d)
    }
}

struct PlatformLegend: View {
    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 12) {
                ForEach(Platform.allCases, id: \.self) { p in
                    HStack(spacing: 5) {
                        Circle().fill(p.color).frame(width: 9, height: 9)
                        Text(p.short).font(.caption).foregroundStyle(Color.bodyText)
                    }
                }
            }
        }
    }
}

struct ClassCard: View {
    let k: Agenda.Klass
    let beds: Int

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .firstTextBaseline) {
                Text(Fmt.time(k.time)).font(.title3.weight(.semibold).monospacedDigit()).foregroundStyle(Color.ink)
                VStack(alignment: .leading, spacing: 1) {
                    Text(k.name).font(.headline).foregroundStyle(Color.ink)
                    Text("con \(k.teacher)").font(.caption).foregroundStyle(Color.muted)
                }
                Spacer()
                if let client = k.client { Text(client).font(.caption.weight(.semibold)).padding(.horizontal, 8).padding(.vertical, 3).background(Color.passMid, in: Capsule()) }
                Text("\(k.inBeds.count)/\(beds)").font(.subheadline.monospacedDigit().weight(.semibold))
                    .foregroundStyle(k.inBeds.count >= beds ? Color.danger : Color.ok)
            }
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 6), count: 3), spacing: 6) {
                ForEach(k.inBeds) { booking in BookingTile(booking: booking) }
            }
            if k.waitlist > 0 { Label("\(k.waitlist) en lista de espera", systemImage: "hourglass").font(.caption).foregroundStyle(Color.muted) }
        }
        .padding(14)
        .background(Color.surface, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .opacity(k.started && k.date < Agenda.todayGuess ? 0.75 : 1)
    }
}

extension Agenda { static var todayGuess: String { AgendaView.iso(.now) } }

struct BookingTile: View {
    let booking: Agenda.Booking?
    private func short(_ b: Agenda.Booking) -> String { b.platform == nil ? Platform.of(b.via).short : Platform.label(via: b.via, platform: b.platform) }

    var body: some View {
        let p = booking.map { Platform.of($0.via) }
        HStack(spacing: 6) {
            if let b = booking {
                VStack(alignment: .leading, spacing: 0) {
                    Text(b.firstName).font(.caption.weight(.semibold)).lineLimit(1)
                    (b.status == "attended" ? Text("\(Image(systemName: "checkmark")) \(short(b))") : Text(b.status == "no_show" ? "No llegó" : short(b))).font(.system(size: 10, weight: .medium)).lineLimit(1).opacity(0.85)
                }
            } else {
                Text("Libre").font(.caption).opacity(0.5)
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 8).frame(height: 40)
        .foregroundStyle(p == nil ? Color.muted : Color.white)
        .background(p?.color.opacity(booking?.status == "no_show" ? 0.45 : 1) ?? Color.passMid.opacity(0.6), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        .accessibilityLabel(booking.map { "Lugar reservado, \($0.name), \(p!.label)" } ?? "Lugar disponible")
    }
}

// Reception books someone into a class: find her and choose how she pays.
struct AddBookingSheet: View {
    let date: String
    let time: String
    let taken: Set<Int>
    let beds: Int
    var onDone: () async -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var query = ""
    @State private var results: [Member] = []
    @State private var member: Member?
    @State private var via = Platform.package
    @State private var busy = false
    @State private var error: String?

    private var full: Bool { taken.count >= beds }

    var body: some View {
        Form {
            Section("Clienta") {
                if let m = member {
                    HStack { Text(m.displayName).font(.headline); Spacer(); Button("Cambiar") { member = nil } }
                } else {
                    TextField("Nombre, correo o teléfono", text: $query).autocorrectionDisabled().textInputAutocapitalization(.never)
                    ForEach(results) { m in
                        Button { member = m } label: {
                            VStack(alignment: .leading) {
                                Text(m.displayName).foregroundStyle(Color.ink)
                                Text([m.email, m.phoneLast4.map { "···\($0)" }].compactMap { $0 }.joined(separator: " · ")).font(.caption).foregroundStyle(Color.muted)
                            }
                        }
                    }
                }
            }
            Section("Cómo paga") {
                Picker("Plataforma", selection: $via) {
                    ForEach(Platform.allCases, id: \.self) { p in Text(p.label).tag(p) }
                }
                .pickerStyle(.menu)
            }
            if full {
                Section { Text("La clase está llena: entra a la lista de espera.").foregroundStyle(Color.muted) }
            }
            if let error { Section { Text(error).foregroundStyle(Color.danger) } }
            Section {
                Button(busy ? "Reservando…" : full ? "Agregar a la lista de espera" : "Reservar lugar") { Task { await book() } }
                    .font(.headline).disabled(member == nil || busy)
            }
        }
        .scrollContentBackground(.hidden).background(Color.page)
        .navigationTitle("Reservar · \(Fmt.time(time))")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cerrar") { dismiss() } } }
        .task(id: query) {
            guard query.count >= 2 else { results = []; return }
            try? await Task.sleep(for: .milliseconds(300))
            guard !Task.isCancelled else { return }
            let q = query.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? ""
            results = (try? await API.shared.get("/staff/search?q=\(q)", as: MemberList.self).members.prefix(6).map { $0 }) ?? []
        }
    }

    private struct NewBooking: Encodable { let userId: String; let date: String; let time: String; let via: String; let waitlist: Bool }

    private func book() async {
        guard let m = member else { return }
        busy = true; error = nil
        do {
            try await API.shared.post("/staff/bookings", body: NewBooking(userId: m.id, date: date, time: time, via: via.rawValue, waitlist: full))
            UINotificationFeedbackGenerator().notificationOccurred(.success)
            await onDone()
            dismiss()
        } catch { self.error = error.localizedDescription }
        busy = false
    }
}

private struct FituneSync: Decodable { struct Result: Decodable { let issues: [String]? }; let at: String?; let rows: Int?; let cancelled: Int?; let result: Result? }
