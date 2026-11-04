import SwiftUI

// Attendance totals use the same recording and correction endpoints as reception on the web.
struct AttendanceView: View {
    @Environment(\.scenePhase) private var scenePhase
    @State private var day: DayClasses?
    @State private var date: String?
    @State private var busy = false
    @State private var message: String?
    @State private var failed = false
    @State private var undo: (id: String, restore: Bool)?

    private var shownDate: String { date ?? day?.date ?? AgendaView.iso(.now) }
    private var recorded: Int { (day?.slots.filter { $0.classId != nil }.count ?? 0) + (day?.extras?.count ?? 0) }

    var body: some View {
        List {
            Section {
                HStack {
                    Button { shift(-1) } label: { Image(systemName: "chevron.left").frame(minWidth: 44, minHeight: 44) }.accessibilityLabel("Día anterior")
                    Spacer()
                    VStack {
                        Text(Fmt.long(shownDate)).font(.headline)
                        if let day { Text("\(recorded) de \(day.slots.count + (day.extras?.count ?? 0)) registradas").font(.caption).foregroundStyle(Color.muted) }
                    }
                    Spacer()
                    Button { shift(1) } label: { Image(systemName: "chevron.right").frame(minWidth: 44, minHeight: 44) }.accessibilityLabel("Día siguiente")
                }
                .buttonStyle(.plain)
                if shownDate != day?.today { Button("Hoy") { date = day?.today ?? AgendaView.iso(.now); day = nil; message = nil; undo = nil } }
            }
            if let message {
                Section {
                    Text(message).foregroundStyle(failed ? Color.danger : Color.ok).accessibilityAddTraits(.updatesFrequently)
                    if undo != nil { Button("Deshacer") { Task { await undoLast() } } }
                }
            }
            if let day {
                if day.slots.isEmpty && (day.extras ?? []).isEmpty {
                    ContentUnavailableView("No hay clases este día", systemImage: "calendar")
                }
                ForEach(day.slots) { slot in
                    Section {
                        if let name = slot.className { Text(name).font(.subheadline).foregroundStyle(Color.muted) }
                        if let client = slot.client { Text(client).font(.caption).foregroundStyle(Color.muted) }
                        if let id = slot.classId {
                            Label(slot.cancelled == 1 ? "Cancelada antes de la clase" : "\(Plural.people(slot.people ?? 0))", systemImage: slot.cancelled == 1 ? "xmark.circle" : "checkmark.circle.fill")
                                .foregroundStyle(slot.cancelled == 1 ? Color.muted : Color.ok)
                            Button("Corregir registro") { Task { await correct(id) } }
                        } else if day.date <= day.today {
                            Text("¿Cuántas personas llegaron?").font(.subheadline)
                            LazyVGrid(columns: [GridItem(.adaptive(minimum: 44), spacing: 8)], spacing: 8) {
                                ForEach(0...max(0, day.beds), id: \.self) { n in
                                    Button { Task { await record(slot, people: n) } } label: {
                                        Text("\(n)").font(.title3.weight(.semibold)).frame(maxWidth: .infinity, minHeight: 48)
                                            .background(Color.passMid, in: RoundedRectangle(cornerRadius: 14))
                                    }
                                    .accessibilityLabel("Registrar \(Plural.people(n)) a las \(Fmt.time(slot.time))")
                                }
                            }.buttonStyle(.plain)
                            Button("Se canceló antes", role: .destructive) { Task { await record(slot, people: nil, cancelled: true) } }
                        } else {
                            Text("La asistencia se registra el día de la clase.").foregroundStyle(Color.muted)
                        }
                        NavigationLink { RosterView(date: day.date, time: slot.time) } label: { Label("Reservas", systemImage: "person.2") }
                    } header: {
                        Text("\(Fmt.time(slot.time)) · \(slot.taughtBy ?? slot.teacher ?? "Maestra sin asignar")")
                    }
                }
                ForEach(day.extras ?? []) { extra in
                    Section {
                        Label(extra.cancelled == 1 ? "Cancelada antes de la clase" : Plural.people(extra.people ?? 0), systemImage: "checkmark.circle")
                        Button("Corregir registro") { Task { await correct(extra.classId) } }
                    } header: { Text("\(extra.time.map(Fmt.time) ?? "Sin hora") · \(extra.taughtBy) · Extra") }
                }
            } else if message == nil { ProgressView("Cargando clases…") }
        }
        .disabled(busy)
        .scrollContentBackground(.hidden).background(Color.page)
        .refreshable { await load() }
        .task(id: date) { await load() }
        .onAppear { if day != nil { Task { await load() } } }
        .onChange(of: scenePhase) { _, phase in if phase == .active { Task { await load() } } }
    }

    private func shift(_ offset: Int) {
        guard !busy else { return }
        date = AgendaView.iso(Calendar.current.date(byAdding: .day, value: offset, to: Fmt.day(shownDate)) ?? .now)
        day = nil; message = nil; undo = nil
    }

    private func load() async {
        let requested = date
        do {
            let result = try await API.shared.get("/staff/classes/day" + (requested.map { "?date=\($0)" } ?? ""), as: DayClasses.self)
            if requested == date { day = result }
        } catch { if requested == date { message = error.localizedDescription; failed = true } }
    }

    private struct RecordBody: Encodable { let scheduleId: String?; let planId: String?; let teacherId: String?; let date: String; let people: Int?; let cancelled: Bool }
    private struct Recorded: Decodable { let id: String }

    private func record(_ slot: DayClasses.Slot, people: Int?, cancelled: Bool = false) async {
        guard !busy, let day else { return }
        busy = true; undo = nil
        defer { busy = false }
        do {
            let result = try await API.shared.post("/staff/classes", body: RecordBody(scheduleId: slot.slotId, planId: slot.planId, teacherId: slot.teacherId, date: day.date, people: people, cancelled: cancelled), as: Recorded.self)
            message = cancelled ? "Clase cancelada antes de empezar." : "Clase registrada con \(Plural.people(people ?? 0))."
            failed = false; undo = (result.id, false)
            await load()
        } catch { message = error.localizedDescription; failed = true; await load() }
    }

    private func correct(_ id: String) async {
        guard !busy else { return }
        busy = true; undo = nil
        defer { busy = false }
        do {
            try await API.shared.post("/staff/classes/\(id)/void", body: [String: String]())
            message = "Lista para registrar de nuevo."; failed = false; undo = (id, true)
            await load()
        } catch { message = error.localizedDescription; failed = true }
    }

    private func undoLast() async {
        guard !busy, let action = undo else { return }
        busy = true
        defer { busy = false }
        do {
            try await API.shared.post("/staff/classes/\(action.id)/\(action.restore ? "restore" : "void")", body: [String: String]())
            undo = nil; message = "Cambio deshecho."; failed = false
            await load()
        } catch { message = error.localizedDescription; failed = true }
    }
}
