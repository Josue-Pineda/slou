import SwiftUI

// Reservar: pick a day and reserve a place in class. The rules (credits, caps, waitlist,
// cancellation window) live on the server; the app only shows what it allows.
struct BookView: View {
    @EnvironmentObject var model: AppModel
    @State private var day: String?
    @State private var picked: Schedule.Klass?

    private var days: [String] {
        guard let first = model.schedule?.classes.map(\.date).min(), let last = model.schedule?.classes.map(\.date).max() else { return [] }
        var result = [String](), d = first
        while d <= last { result.append(d); d = PayDate.shift(d, days: 1) }
        return result
    }
    private var selectedDay: String { day ?? days.first ?? AgendaView.iso(.now) }
    private var classes: [Schedule.Klass] { model.schedule?.classes.filter { $0.date == selectedDay && (!$0.started || $0.mine != nil) } ?? [] }

    var body: some View {
        NavigationStack {
            Group {
                if model.showMine { MyClassesView() }
                else {
                    ScrollView {
                        VStack(alignment: .leading, spacing: 20) {
                            PillSwitch(selection: $model.showMine, options: [(false, "Explorar"), (true, "Mis reservas")])
                            if let error = model.error {
                                Panel { Text(error).foregroundStyle(Color.danger); Button("Volver a intentar") { Task { await model.refreshSchedule() } } }
                            }
                            if let s = model.schedule, !s.open {
                                Panel { Text("Muy pronto vas a reservar aquí. Por ahora, reserva en recepción.") }
                            }
                            if model.schedule == nil && model.error == nil { SkeletonList(rows: 4) }
                            if !days.isEmpty {
                                Panel {
                                    Text(Fmt.monthYear(selectedDay).firstUpper).font(.headline)
                                    ScrollView(.horizontal, showsIndicators: false) {
                                        HStack(spacing: 6) {
                                            ForEach(days, id: \.self) { d in
                                                Button { day = d } label: {
                                                    VStack(spacing: 5) {
                                                        Text(Fmt.weekday(d)).font(.caption)
                                                        Text(Fmt.dayNumber(d)).font(.title3.weight(.semibold))
                                                        Circle().fill(model.schedule?.classes.contains { $0.date == d && !$0.started && $0.free > 0 } == true ? Color.brand : .clear).frame(width: 4, height: 4)
                                                    }
                                                    .frame(height: 64)
                                                    .containerRelativeFrame(.horizontal, count: 7, spacing: 6)
                                                    .foregroundStyle(d == selectedDay ? Color.surface : Color.ink)
                                                    .background(d == selectedDay ? Color.ink : Color.passMid, in: RoundedRectangle(cornerRadius: 20))
                                                }.buttonStyle(.plain)
                                                .accessibilityLabel(Fmt.long(d))
                                                .accessibilityAddTraits(d == selectedDay ? .isSelected : [])
                                            }
                                        }
                                    }
                                }
                                SectionTitle(Fmt.long(selectedDay))
                                if classes.isEmpty { Panel { Text("No hay clases disponibles para este día. Elige otra fecha.").foregroundStyle(Color.muted) } }
                                ForEach(classes) { k in
                                    Button { picked = k } label: {
                                        Panel {
                                            ClassRow(k: k)
                                            Divider().overlay(Color.page)
                                            HStack {
                                                Label("Reformer Pilates", systemImage: "figure.pilates")
                                                Spacer()
                                                Text(k.mine != nil ? "Ver reserva" : k.started ? "Ver clase" : k.free > 0 ? "Reservar lugar" : "Lista de espera")
                                                Image(systemName: "arrow.up.right")
                                            }.font(.caption.weight(.medium)).foregroundStyle(Color.muted)
                                        }
                                    }.buttonStyle(Pressable())
                                }
                            } else if model.schedule?.open == true {
                                Panel { Text("Aún no hay clases publicadas. Vuelve pronto para ver los próximos horarios.") }
                            }
                        }.padding(.horizontal, 20).padding(.vertical, 10)
                    }.refreshable { await model.refreshSchedule() }
                }
            }
            .background(Color.page)
            .navigationTitle(model.showMine ? "Mis reservas" : "Reservar")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if model.showMine { ToolbarItem(placement: .topBarTrailing) { Button("Explorar") { model.showMine = false } } }
            }
            .task { await model.refreshSchedule() }
            .sheet(item: $picked) { k in BookSheet(k: k).environmentObject(model).presentationDetents([.large]) }
        }
    }
}

struct ClassRow: View {
    let k: Schedule.Klass
    var body: some View {
        HStack(spacing: 14) {
            Text(Fmt.time(k.time)).font(.subheadline.weight(.medium).monospacedDigit()).foregroundStyle(Color.muted).lineLimit(1).fixedSize().frame(minWidth: 74, alignment: .leading)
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
    @State private var busy = false
    @State private var error: String?
    @State private var waiverNotes = ""
    @State private var askWaiver = false

    var body: some View {
        let s = model.schedule
        ScrollView {
        VStack(alignment: .leading, spacing: 16) {
            VStack(alignment: .leading, spacing: 4) {
                Text(k.name).font(.title2.weight(.bold)).foregroundStyle(Color.ink)
                Text("\(Fmt.long(k.date)) · \(Fmt.time(k.time)) · con \(k.teacher)").foregroundStyle(Color.bodyText)
            }
            if let mine = k.mine {
                Text(mine.status == "waitlist" ? "Estás en la lista de espera." : "Tu lugar está reservado.").foregroundStyle(Color.ok)
            } else {
                TagText("TU LUGAR EN CLASE")
                Text(k.free == 0 ? "La clase está llena. Puedes unirte a la lista de espera." : "\(k.free) \(k.free == 1 ? "lugar disponible" : "lugares disponibles")")
                    .font(.title3.weight(.semibold))
                if let p = model.currentPack { Text("Se descuenta de \(p.name).").font(.subheadline).foregroundStyle(Color.muted) }
                Button(busy ? "Reservando…" : k.free == 0 ? "Entrar a la lista de espera" : "Reservar lugar") {
                    if s?.waiver.accepted == false { askWaiver = true } else { Task { await book() } }
                }
                .buttonStyle(PrimaryButtonStyle())
                .disabled(busy || k.started || s?.open == false)
            }
            if let error { Text(error).foregroundStyle(Color.danger) }
            Spacer()
        }
        .padding(20)
        }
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

    struct BookBody: Encodable { let date: String; let time: String; let waitlist: Bool }
    struct WaiverBody: Encodable { let accept: Bool; let notes: String }

    private func book() async {
        busy = true; error = nil
        do {
            try await API.shared.post("/me/bookings", body: BookBody(date: k.date, time: k.time, waitlist: k.free == 0))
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
