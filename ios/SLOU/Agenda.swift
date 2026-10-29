import SwiftUI

// The admin's calendar: a week at a glance, each class with its six beds
// colored by how the client pays (SLOU package, Fitpass, TotalPass, Wellhub,
// courtesy), as Fitune shows it. Tapping a class opens it to manage bookings.
struct AgendaView: View {
    @State private var agenda: Agenda?
    @State private var weekStart: String?
    @State private var day: String?
    @State private var error: String?

    private var days: [String] { Array(Set(agenda?.classes.map(\.date) ?? [])).sorted() }
    private var shownDay: String? { day ?? agenda.map { a in a.classes.contains { $0.date == a.today } ? a.today : (days.first ?? a.from) } }
    private var classes: [Agenda.Klass] { agenda?.classes.filter { $0.date == shownDay } ?? [] }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    weekStrip
                    if let d = shownDay {
                        HStack {
                            Text(Fmt.long(d)).font(.title3.weight(.semibold)).foregroundStyle(Color.ink)
                            Spacer()
                            let n = classes.reduce(0) { $0 + $1.inBeds.count }
                            Text("\(n) reservas").font(.subheadline).foregroundStyle(Color.muted)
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
            .navigationTitle("Agenda")
            .staffAccountMenu()
            .refreshable { await load() }
            .task(id: weekStart) { await load() }
            .onAppear { if agenda != nil { Task { await load() } } }
            .overlay(alignment: .top) { if agenda == nil && error == nil { SkeletonList(rows: 4).background(Color.page) } }
            .animation(Motion.rise, value: agenda == nil)
        }
    }

    private var weekStrip: some View {
        HStack(spacing: 6) {
            Button { shiftWeek(-7) } label: { Image(systemName: "chevron.left").frame(width: 28, height: 56) }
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
            Button { shiftWeek(7) } label: { Image(systemName: "chevron.right").frame(width: 28, height: 56) }
        }
        .buttonStyle(.plain)
        .foregroundStyle(Color.ink)
    }

    private func load() async {
        let from = weekStart ?? ""
        let path = from.isEmpty ? "/staff/bookings/agenda?to=" + Self.iso(Date.now.addingTimeInterval(6 * 86_400)) : "/staff/bookings/agenda?from=\(from)&to=\(Self.iso(Fmt.day(from).addingTimeInterval(6 * 86_400)))"
        do { agenda = try await API.shared.get(path, as: Agenda.self); error = nil }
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
                let seats = k.seats(beds)
                ForEach(seats.indices, id: \.self) { i in BedTile(bed: i + 1, booking: seats[i]) }
            }
            if k.waitlist > 0 { Label("\(k.waitlist) en lista de espera", systemImage: "hourglass").font(.caption).foregroundStyle(Color.muted) }
        }
        .padding(14)
        .background(Color.surface, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
        .opacity(k.started && k.date < Agenda.todayGuess ? 0.75 : 1)
    }
}

extension Agenda { static var todayGuess: String { AgendaView.iso(.now) } }

struct BedTile: View {
    let bed: Int
    let booking: Agenda.Booking?
    private func short(_ b: Agenda.Booking) -> String { b.platform == nil ? Platform.of(b.via).short : Platform.label(via: b.via, platform: b.platform) }

    var body: some View {
        let p = booking.map { Platform.of($0.via) }
        HStack(spacing: 6) {
            Text("\(bed)").font(.caption.monospacedDigit().weight(.bold)).frame(width: 16)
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
        .accessibilityLabel(booking.map { "Cama \(bed), \($0.name), \(p!.label)" } ?? "Cama \(bed), libre")
    }
}

// Reception books someone into a class: find her, pick the bed and how she pays.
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
    @State private var bed: Int?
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
            } else {
                Section("Cama") { BedGrid(beds: beds, taken: taken, picked: $bed) }
            }
            if let error { Section { Text(error).foregroundStyle(Color.danger) } }
            Section {
                Button(busy ? "Reservando…" : full ? "Agregar a la lista de espera" : bed.map { "Reservar la cama \($0)" } ?? "Reservar (primera cama libre)") { Task { await book() } }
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

    private struct NewBooking: Encodable { let userId: String; let date: String; let time: String; let via: String; let bed: Int?; let waitlist: Bool }

    private func book() async {
        guard let m = member else { return }
        busy = true; error = nil
        do {
            try await API.shared.post("/staff/bookings", body: NewBooking(userId: m.id, date: date, time: time, via: via.rawValue, bed: full ? nil : bed, waitlist: full))
            UINotificationFeedbackGenerator().notificationOccurred(.success)
            await onDone()
            dismiss()
        } catch { self.error = error.localizedDescription }
        busy = false
    }
}
