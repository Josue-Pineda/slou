import SwiftUI

// Reservar: pick a day, a class, and a bed. The rules (credits, caps, waitlist,
// cancellation window) live on the server; the app only shows what it allows.
struct BookView: View {
    @EnvironmentObject var model: AppModel
    @State private var day: String?
    @State private var picked: Schedule.Klass?

    private var days: [String] { Array(Set(model.schedule?.classes.map(\.date) ?? [])).sorted() }

    var body: some View {
        NavigationStack {
            // The day strip lives inside the List: a sibling scroll view above it
            // ends up under the large-title bar and is never drawn.
            List {
                if let s = model.schedule, !s.open {
                    Text("Muy pronto vas a reservar aquí. Por ahora, reserva en recepción.")
                        .font(.subheadline).foregroundStyle(Color.bodyText)
                        .listRowBackground(Color.passMid)
                }
                Section {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 8) {
                            ForEach(days, id: \.self) { d in
                                let on = d == (day ?? days.first)
                                Button { day = d } label: {
                                    VStack(spacing: 2) {
                                        Text(Fmt.weekday(d)).font(.tag)
                                        Text(Fmt.dayNumber(d)).font(.title3.weight(.semibold))
                                    }
                                    .frame(width: 56, height: 62)
                                    .foregroundStyle(on ? Color.page : Color.ink)
                                    .background(on ? Color.ink : Color.surface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                                }
                                .buttonStyle(.plain)
                            }
                        }
                        .padding(.horizontal, 16)
                    }
                    .listRowInsets(EdgeInsets())
                    .listRowBackground(Color.clear)
                }
                Section {
                    ForEach(model.schedule?.classes.filter { $0.date == (day ?? days.first) } ?? []) { k in
                        Button { picked = k } label: { ClassRow(k: k) }
                            .listRowBackground(Color.surface)
                    }
                }
            }
            .scrollContentBackground(.hidden)
            .background(Color.page)
            .opacity(model.showMine ? 0 : 1)
            .overlay { if model.showMine { MyClassesView() } }
            .navigationTitle(model.showMine ? "Mis clases" : "Reservar")
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Picker("Vista", selection: $model.showMine) {
                        Text("Clases").tag(false)
                        Text("Mis clases").tag(true)
                    }
                    .pickerStyle(.segmented).frame(width: 190)
                }
            }
            .refreshable { await model.refreshSchedule() }
            .sheet(item: $picked) { k in BookSheet(k: k).environmentObject(model).presentationDetents([.medium, .large]) }
            .overlay { if model.schedule == nil { ProgressView() } }
        }
    }
}

struct ClassRow: View {
    let k: Schedule.Klass
    var body: some View {
        HStack(spacing: 14) {
            Text(Fmt.time(k.time)).font(.system(.subheadline, design: .monospaced)).foregroundStyle(Color.muted).lineLimit(1).fixedSize().frame(minWidth: 74, alignment: .leading)
            VStack(alignment: .leading, spacing: 2) {
                Text(k.name).font(.headline).foregroundStyle(Color.ink)
                Text("con \(k.teacher)").font(.subheadline).foregroundStyle(Color.muted)
            }
            Spacer()
            if k.mine != nil { Label("Reservada", systemImage: "checkmark.circle.fill").labelStyle(.iconOnly).foregroundStyle(Color.ok) }
            else if k.started { Text("Empezó").font(.caption).foregroundStyle(Color.muted) }
            else { Text(k.free > 0 ? "\(k.free) libres" : "Llena").font(.caption.weight(.semibold)).foregroundStyle(k.free > 0 ? Color.ok : Color.muted) }
        }
        .padding(.vertical, 4)
    }
}

struct BookSheet: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.dismiss) private var dismiss
    let k: Schedule.Klass
    @State private var bed: Int?
    @State private var busy = false
    @State private var error: String?
    @State private var waiverNotes = ""
    @State private var askWaiver = false

    var body: some View {
        let s = model.schedule
        VStack(alignment: .leading, spacing: 16) {
            VStack(alignment: .leading, spacing: 4) {
                Text(k.name).font(.title2.weight(.bold)).foregroundStyle(Color.ink)
                Text("\(Fmt.long(k.date)) · \(Fmt.time(k.time)) · con \(k.teacher)").foregroundStyle(Color.bodyText)
            }
            if let mine = k.mine {
                Text(mine.status == "waitlist" ? "Estás en la lista de espera." : "Ya tienes la cama \(mine.bed.map(String.init) ?? "—").").foregroundStyle(Color.ok)
            } else {
                TagText("Elige tu cama")
                BedGrid(beds: s?.beds ?? 6, taken: Set(k.takenBeds), picked: $bed)
                if let p = model.currentPack { Text("Se descuenta de \(p.name).").font(.subheadline).foregroundStyle(Color.muted) }
                Button(busy ? "Reservando…" : k.free == 0 ? "Entrar a la lista de espera" : bed.map { "Reservar la cama \($0)" } ?? "Reservar") {
                    if s?.waiver.accepted == false { askWaiver = true } else { Task { await book() } }
                }
                .buttonStyle(PrimaryButtonStyle())
                .disabled(busy || k.started || s?.open == false)
            }
            if let error { Text(error).foregroundStyle(Color.danger) }
            Spacer()
        }
        .padding(20)
        .background(Color.page)
        .sheet(isPresented: $askWaiver) {
            NavigationStack {
                Form {
                    Section { Text(s?.waiver.text ?? "") }
                    Section("Salud (opcional)") { TextField("Lesiones, embarazo, cirugías…", text: $waiverNotes, axis: .vertical) }
                    Section { Button("Acepto y reservo") { Task { await acceptAndBook() } }.font(.headline) }
                }
                .scrollContentBackground(.hidden).background(Color.page)
                .navigationTitle("Antes de tu primera clase")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cerrar") { askWaiver = false } } }
            }
        }
    }

    struct BookBody: Encodable { let date: String; let time: String; let bed: Int?; let waitlist: Bool }
    struct WaiverBody: Encodable { let accept: Bool; let notes: String }

    private func book() async {
        busy = true; error = nil
        do {
            try await API.shared.post("/me/bookings", body: BookBody(date: k.date, time: k.time, bed: k.free == 0 ? nil : bed, waitlist: k.free == 0))
            await model.refreshSchedule()
            UINotificationFeedbackGenerator().notificationOccurred(.success)
            dismiss()
        } catch { self.error = error.localizedDescription }
        busy = false
    }

    private func acceptAndBook() async {
        do {
            try await API.shared.post("/me/waiver", body: WaiverBody(accept: true, notes: waiverNotes))
            askWaiver = false
            await model.refreshSchedule()
            await book()
        } catch { self.error = error.localizedDescription; askWaiver = false }
    }
}

/// The studio's six beds, two rows of three as they stand in the room.
struct BedGrid: View {
    let beds: Int
    let taken: Set<Int>
    @Binding var picked: Int?

    var body: some View {
        LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 10), count: 3), spacing: 10) {
            ForEach(1...max(beds, 1), id: \.self) { n in
                let isTaken = taken.contains(n), on = picked == n
                Button { picked = on ? nil : n } label: {
                    VStack(spacing: 4) {
                        Image(systemName: isTaken ? "person.fill" : "rectangle.portrait")
                        Text("\(n)").font(.headline)
                    }
                    .frame(maxWidth: .infinity, minHeight: 64)
                    .foregroundStyle(isTaken ? Color.muted : on ? Color.page : Color.ink)
                    .background(isTaken ? Color.passMid : on ? Color.ink : Color.surface, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(Color.ink.opacity(0.12)))
                }
                .disabled(isTaken)
                .accessibilityLabel(isTaken ? "Cama \(n), ocupada" : "Cama \(n)")
            }
        }
    }
}
