import SwiftUI

// Reservar: pick a day and reserve a place in class. The rules (credits, caps, waitlist,
// cancellation window) live on the server; the app only shows what it allows.
struct BookView: View {
    @EnvironmentObject var model: AppModel
    @State private var teacher = ""
    @State private var classType = ""
    @State private var period = ""
    @State private var available = false
    @State private var day: String?
    @State private var picked: Schedule.Klass?

    private var days: [String] {
        guard let first = model.schedule?.classes.map(\.date).min(), let last = model.schedule?.classes.map(\.date).max() else { return [] }
        var result = [String](), d = first
        while d <= last { result.append(d); d = PayDate.shift(d, days: 1) }
        return result
    }
    private var selectedDay: String { day.flatMap { days.contains($0) ? $0 : nil } ?? days.first ?? AgendaView.iso(.now) }
    private var classes: [Schedule.Klass] { model.schedule?.classes.filter { $0.date == selectedDay && (!$0.started || $0.mine != nil) && (teacher.isEmpty || ($0.teacherId ?? $0.teacher) == teacher) && (classType.isEmpty || ($0.classTypeId ?? $0.name) == classType) && (period.isEmpty || (period == "morning" ? $0.time < "12:00" : $0.time >= "12:00")) && (!available || (!$0.started && $0.free > 0)) } ?? [] }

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
                            if let s = model.schedule, s.open,
                               let routine = s.routineSuggestion,
                               let klass = s.classes.first(where: { $0.date == routine.date && $0.time == routine.time }) {
                                HStack(spacing: 12) {
                                    VStack(alignment: .leading, spacing: 3) {
                                        TagText(routine.reason.uppercased(), color: .ink)
                                        Text("\(routine.name) · \(Fmt.time(routine.time))").font(.headline).foregroundStyle(Color.ink)
                                        Text("\(Fmt.long(routine.date)) · con \(routine.teacher)").font(.caption).foregroundStyle(Color.muted)
                                    }
                                    Spacer()
                                    Button("Reservar") { day = klass.date; picked = klass }
                                        .buttonStyle(.borderedProminent).tint(Color.ink)
                                }
                                .padding(16).background(Color.surface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                            }
                            if model.schedule == nil && model.error == nil { SkeletonList(rows: 4) }
                            if !days.isEmpty {
                                VStack(alignment: .leading, spacing: 12) {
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
                                                    .background(d == selectedDay ? Color.ink : Color.passMid, in: RoundedRectangle(cornerRadius: 14))
                                                }.buttonStyle(.plain)
                                                .accessibilityLabel(Fmt.long(d))
                                                .accessibilityAddTraits(d == selectedDay ? .isSelected : [])
                                            }
                                        }
                                    }
                                    // Quick 1-tap filter chips
                                    ScrollView(.horizontal, showsIndicators: false) {
                                        HStack(spacing: 8) {
                                            QuickChip(title: "Mañana", active: period == "morning") { period = period == "morning" ? "" : "morning" }
                                            QuickChip(title: "Tarde", active: period == "afternoon") { period = period == "afternoon" ? "" : "afternoon" }
                                            QuickChip(title: "Con lugares", active: available) { available.toggle() }
                                            if !teacher.isEmpty || !classType.isEmpty || !period.isEmpty || available {
                                                Button("Limpiar") { teacher = ""; classType = ""; period = ""; available = false }
                                                    .font(.caption.weight(.semibold)).foregroundStyle(Color.ink)
                                            }
                                        }
                                    }
                                }
                                DisclosureGroup("Más filtros") {
                                    VStack(alignment: .leading, spacing: 12) {
                                        Picker("Maestra", selection: $teacher) {
                                            Text("Todas").tag("")
                                            ForEach(Array(Dictionary((model.schedule?.classes ?? []).map { ($0.teacherId ?? $0.teacher, $0.teacher) }, uniquingKeysWith: { a, _ in a }).keys).sorted(), id: \.self) { id in
                                                Text(model.schedule?.classes.first { ($0.teacherId ?? $0.teacher) == id }?.teacher ?? id).tag(id)
                                            }
                                        }
                                        Picker("Tipo de clase", selection: $classType) {
                                            Text("Todos").tag("")
                                            ForEach(Array(Dictionary((model.schedule?.classes ?? []).map { ($0.classTypeId ?? $0.name, $0.name) }, uniquingKeysWith: { a, _ in a }).keys).sorted(), id: \.self) { id in
                                                Text(model.schedule?.classes.first { ($0.classTypeId ?? $0.name) == id }?.name ?? id).tag(id)
                                            }
                                        }
                                    }
                                }
                                SectionTitle(Fmt.long(selectedDay))
                                if classes.isEmpty { Panel { Text("No hay clases disponibles para este día. Elige otra fecha.").foregroundStyle(Color.muted) } }
                                ForEach(classes) { k in
                                    Button { picked = k } label: {
                                        ClassRow(k: k)
                                            .padding(16).background(Color.surface, in: RoundedRectangle(cornerRadius: 14))
                                    }.buttonStyle(Pressable())
                                }
                            } else if model.schedule?.open == true {
                                Panel { Text("Aún no hay clases publicadas. Vuelve pronto para ver los próximos horarios.") }
                            }
                        }.padding(.horizontal, 20).padding(.bottom, 10)
                    }.refreshable { await model.refreshSchedule() }
                }
            }
            .background(Color.page)
            .screenHeading(model.showMine ? "Mis reservas" : "Reservar")
            .toolbar {
                if model.showMine { ToolbarItem(placement: .topBarTrailing) { Button("Explorar") { model.showMine = false } } }
            }
            .task {
                await model.refreshSchedule()
                consumePendingClass()
            }
            .onChange(of: model.pendingClassToBook?.id) { _, _ in consumePendingClass() }
            .sheet(item: $picked) { k in BookSheet(k: k).environmentObject(model).presentationDetents([.large]) }
        }
    }

    private func consumePendingClass() {
        guard let k = model.pendingClassToBook else { return }
        day = k.date
        picked = k
        model.pendingClassToBook = nil
    }
}

private struct QuickChip: View {
    let title: String
    let active: Bool
    let action: () -> Void
    var body: some View {
        Button(title, action: action)
            .font(.caption.weight(.semibold))
            .padding(.horizontal, 14).padding(.vertical, 8)
            .background(active ? Color.ink : Color.surface, in: Capsule())
            .foregroundStyle(active ? Color.surface : Color.ink)
            .buttonStyle(.plain)
            .accessibilityAddTraits(active ? .isSelected : [])
    }
}

struct ClassRow: View {
    let k: Schedule.Klass
    var body: some View {
        let waitN = k.waitlistCount ?? k.waitlist
        HStack(alignment: .top, spacing: 14) {
            VStack(spacing: 5) {
                Text(Fmt.time(k.time)).font(.subheadline.weight(.semibold).monospacedDigit())
                Image(systemName: "figure.pilates").font(.title3)
            }.foregroundStyle(Color.ink).frame(width: 82).frame(minHeight: 64)
                .background(Color.passMid, in: RoundedRectangle(cornerRadius: 10))
            VStack(alignment: .leading, spacing: 7) {
                Text(k.name).font(.headline).foregroundStyle(Color.ink)
                Text("con \(k.teacher)").font(.subheadline).foregroundStyle(Color.muted)
                Text(k.mine != nil ? (k.mine?.status == "waitlist" ? "En espera" : "Lugar reservado")
                     : k.started ? "Empezó"
                     : k.free > 0 ? "\(k.free) \(k.free == 1 ? "lugar disponible" : "lugares disponibles")"
                     : waitN > 0 ? "Llena · \(waitN) en espera" : "Lista de espera")
                    .font(.caption.weight(.semibold)).foregroundStyle(k.free > 0 || k.mine != nil ? Color.ok : Color.muted)
            }.frame(maxWidth: .infinity, alignment: .leading)
            Image(systemName: "chevron.right").font(.caption.weight(.semibold)).foregroundStyle(Color.muted).padding(.top, 5)
        }
        .accessibilityElement(children: .combine)
    }
}

struct BookSheet: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.dismiss) private var dismiss
    let k: Schedule.Klass
    @State private var busy = false
    @State private var renewBusy = false
    @State private var error: String?
    @State private var noCredits = false
    @State private var confirmedWaitlist: Bool?
    @State private var waiverNotes = ""
    @State private var askWaiver = false
    @State private var buying = false
    @State private var checkoutPage: WebPage?

    private var recommendedPack: ForSale.Pack? {
        guard let fs = model.forSale, fs.enabled, let id = fs.recommendedId else { return nil }
        return fs.packages.first { $0.id == id }
    }

    private func cancelDeadlineText() -> String? {
        guard let raw = k.freeCancelLocal, raw.count >= 16 else { return nil }
        let d = String(raw.prefix(10))
        let t = String(raw.dropFirst(11).prefix(5))
        return "\(Fmt.long(d).lowercased()) a las \(Fmt.time(t))"
    }

    var body: some View {
        let s = model.schedule
        ScrollView {
        VStack(alignment: .leading, spacing: 16) {
            if let waiting = confirmedWaitlist {
                HStack(spacing: 12) {
                    Image(systemName: "checkmark.circle.fill").font(.system(size: 36)).foregroundStyle(Color.ok)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(waiting ? "Quedaste en lista de espera" : "¡Lugar reservado!")
                            .font(.title2.weight(.bold)).foregroundStyle(Color.ink)
                        Text("\(k.name) · \(Fmt.time(k.time))").font(.headline).foregroundStyle(Color.bodyText)
                    }
                }
                Text(waiting
                     ? "Te avisaremos automáticamente en cuanto se libere un lugar."
                     : "\(Fmt.long(k.date)) · con \(k.teacher).\nTrae calcetines antiderrapantes y llega 10 minutos antes.")
                    .font(.subheadline).foregroundStyle(Color.bodyText)
                Button("Reservar otra clase") { dismiss() }
                    .buttonStyle(PrimaryButtonStyle())
                Button("Ver mis reservas") {
                    model.showMine = true
                    dismiss()
                }.font(.headline).foregroundStyle(Color.ink)
            } else if noCredits {
                Text("No tienes clases disponibles").font(.title2.weight(.bold)).foregroundStyle(Color.ink)
                Text("Para reservar \(k.name) el \(Fmt.long(k.date)), necesitas una clase disponible para ese día.")
                    .foregroundStyle(Color.bodyText)
                if let rec = recommendedPack {
                    Button(renewBusy ? "Abriendo pago…" : "Renovar \(rec.name) (\(Money.mxn(rec.priceCents)))") {
                        Task { await renewDirect(rec) }
                    }.buttonStyle(PrimaryButtonStyle()).disabled(renewBusy)
                    Button("Ver todos los paquetes") { buying = true }
                        .font(.headline).foregroundStyle(Color.ink)
                } else {
                    Button("Comprar clases") { buying = true }
                        .buttonStyle(PrimaryButtonStyle())
                }
            } else {
                VStack(alignment: .leading, spacing: 4) {
                    Text(k.name).font(.title2.weight(.bold)).foregroundStyle(Color.ink)
                    Text("\(Fmt.long(k.date)) · \(Fmt.time(k.time)) · con \(k.teacher)").foregroundStyle(Color.bodyText)
                }
                if let url = k.details?.imageUrl, let imageURL = URL(string: url) {
                    AsyncImage(url: imageURL) { image in image.resizable().scaledToFit() } placeholder: { ProgressView() }
                }
                if let description = k.details?.description, !description.isEmpty { Text(description) }
                if let duration = k.details?.durationMinutes { Label("\(duration) min", systemImage: "clock") }
                if let level = k.details?.level, !level.isEmpty { Text(level).foregroundStyle(Color.muted) }
                if let position = k.mine?.position { Text("Posición \(position) en espera").font(.headline) }
                if let mine = k.mine {
                    Text(mine.status == "waitlist" ? "Estás en la lista de espera." : "Tu lugar está reservado.").foregroundStyle(Color.ok)
                } else {
                    let waitN = k.waitlistCount ?? k.waitlist
                    TagText("TU LUGAR EN CLASE")
                    Text(k.free > 0
                         ? "\(k.free) \(k.free == 1 ? "lugar disponible" : "lugares disponibles")"
                         : waitN > 0 ? "\(waitN) \(waitN == 1 ? "persona" : "personas") en lista de espera — te avisamos si se libera un lugar."
                         : "La clase está llena — te avisamos si se libera un lugar.")
                        .font(.title3.weight(.semibold))
                    if let deadline = cancelDeadlineText() {
                        Label("Cancelación sin costo hasta \(deadline).", systemImage: "clock")
                            .font(.subheadline).foregroundStyle(Color.bodyText)
                            .padding(12).frame(maxWidth: .infinity, alignment: .leading)
                            .background(Color.surface, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                    }
                    Text("Trae calcetines antiderrapantes · llega 10 min antes.")
                        .font(.footnote).foregroundStyle(Color.muted)
                    if let p = model.currentPack { Text("Se descuenta de \(p.name).").font(.subheadline).foregroundStyle(Color.muted) }
                    Button(busy ? "Reservando…" : k.free == 0 ? "Entrar a la lista de espera" : "Reservar lugar") {
                        if s?.waiver.accepted == false { askWaiver = true } else { Task { await book() } }
                    }
                    .buttonStyle(PrimaryButtonStyle())
                    .disabled(busy || k.started || s?.open == false)
                }
            }
            if let error { Text(error).foregroundStyle(Color.danger) }
            Spacer()
        }
        .padding(20)
        }
        .background(Color.page)
        .sheet(isPresented: $buying) { BuyPackagesView().environmentObject(model) }
        .sheet(item: $checkoutPage, onDismiss: { Task { await model.refreshSchedule() } }) { SafariSheet(url: $0.url).ignoresSafeArea() }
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
        let waiting = k.free == 0
        do {
            try await API.shared.post("/me/bookings", body: BookBody(date: k.date, time: k.time, waitlist: waiting))
            await model.refreshSchedule()
            UINotificationFeedbackGenerator().notificationOccurred(.success)
            confirmedWaitlist = waiting
        } catch let e as APIError where e.code == "no_credits" {
            noCredits = true
        } catch { self.error = error.localizedDescription }
        busy = false
    }

    private func renewDirect(_ pack: ForSale.Pack) async {
        renewBusy = true; error = nil
        defer { renewBusy = false }
        do {
            let r: CheckoutLink = try await API.shared.post("/me/checkout", body: ["productId": pack.id, "from": "app"])
            if let url = URL(string: r.url) { checkoutPage = WebPage(url: url) }
        } catch { self.error = error.localizedDescription }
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
