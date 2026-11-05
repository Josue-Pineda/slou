import Charts
import SwiftUI

// Nómina, for admins: the same two views the web has. Semana is the board
// teachers are paid from (/admin/pagos): each day's classes and why each pays
// what it pays, the week's total, and one tap to pay at the close of the week
// with "Deshacer". A class's amount and the extras are edited here too, with
// the web's endpoints. Mes is the month per teacher (/admin/finanzas/maestras).

struct PayrollWeek: Decodable {
    struct Week: Decodable { let start: String; let end: String }
    // kind "extra" is money owed that is not a class; custom is a class paid a specific amount.
    struct Item: Decodable { let id: String?; let kind: String?; let time: String?; let people: Int?; let cancelled: Bool; let payCents: Int; let custom: Bool?; let note: String?; let client: String?; let recorded: Bool }
    struct Day: Decodable { let date: String; let classes: Int; let cents: Int; let items: [Item] }
    struct Teacher: Decodable, Identifiable {
        let id: String; let name: String; let partner: Bool; let scheme: String; let perClassCents: Int?
        let days: [Day]; let weekCents: Int; let paidCents: Int; let pendingCents: Int; let earlierCents: Int; let creditCents: Int?; let upcoming: Int
        let lastMethod: String; let lastPaidFrom: String
        var due: Int { pendingCents + earlierCents }
    }
    struct Payment: Decodable, Identifiable { let id: String; let teacher: String; let date: String; let amountCents: Int; let method: String; let paidFrom: String; let weekStart: String? }
    struct Tier: Decodable { let minPeople: Int; let rateCents: Int }
    let today: String
    let week: Week
    let teachers: [Teacher]
    let recent: [Payment]
    let tiers: [Tier]
}

struct PayrollMonth: Decodable {
    struct Teacher: Decodable, Identifiable {
        let id: String; let name: String; let scheme: String; let active: Int
        let classes: Int; let people: Int; let earnedCents: Int; let paidCents: Int; let owedCents: Int
    }
    let month: String
    let teachers: [Teacher]
}

private enum PayMethod {
    static let label = ["transfer": "Transferencia", "cash": "Efectivo"]
}

enum PayDate {
    static func iso(_ d: Date) -> String {
        let f = DateFormatter(); f.dateFormat = "yyyy-MM-dd"; f.locale = Locale(identifier: "en_US_POSIX")
        return f.string(from: d)
    }
    static func shift(_ iso: String, days: Int) -> String { Self.iso(Calendar.current.date(byAdding: .day, value: days, to: Fmt.day(iso)) ?? .now) }
    static func short(_ iso: String) -> String { Fmt.day(iso).formatted(.dateTime.day().month(.abbreviated).locale(Locale(identifier: "es_MX"))) }
    static func shiftMonth(_ ym: String, by n: Int) -> String { String(iso(Calendar.current.date(byAdding: .month, value: n, to: Fmt.day("\(ym)-15")) ?? .now).prefix(7)) }
}

// Semana / Mes is the first row in both payroll lists.
private struct ModePicker: View {
    @Binding var mode: String
    var body: some View {
        Picker("Vista", selection: $mode) {
            Text("Semana").tag("semana")
            Text("Mes").tag("mes")
        }
        .pickerStyle(.segmented)
        .listRowBackground(Color.clear).listRowInsets(EdgeInsets())
    }
}

struct PayrollView: View {
    #if DEBUG
    @State private var mode = ProcessInfo.processInfo.environment["SLOU_PAYROLL"] ?? "semana"
    #else
    @State private var mode = "semana"
    #endif

    var body: some View {
        NavigationStack {
            Group {
                if mode == "semana" { PayrollWeekView(mode: $mode) } else { PayrollMonthView(mode: $mode) }
            }
            .background(Color.page)
            .staffAccountMenu("Nómina")
        }
    }
}

// MARK: - Semana

struct PayrollWeekView: View {
    @Binding var mode: String
    @State private var week: String?
    @State private var board: PayrollWeek?
    @State private var error: String?
    @State private var method: [String: String] = [:]
    @State private var busy = false
    @State private var confirmAll = false
    @State private var other: PayrollWeek.Teacher?
    @State private var done: (text: String, ids: [String])?
    @State private var editing: ClassEdit?
    @State private var addingExtra: PayrollWeek.Teacher?

    struct ClassEdit: Identifiable { let teacher: PayrollWeek.Teacher; let item: PayrollWeek.Item; let date: String; var id: String { item.id ?? "" } }

    var body: some View {
        List {
            ModePicker(mode: $mode)
            if let b = board {
                Section {
                    HStack {
                        Button { go(-7) } label: { Image(systemName: "chevron.left") }.buttonStyle(.borderless)
                        Spacer()
                        Text("\(isCurrent ? "Esta semana · " : "")\(PayDate.short(b.week.start)) – \(PayDate.short(b.week.end))").font(.headline)
                        Spacer()
                        Button { go(7) } label: { Image(systemName: "chevron.right") }.buttonStyle(.borderless).disabled(isCurrent)
                    }
                }
                Section {
                    // The week's numbers as tiles, like the web: what is owed is the one in ink.
                    VStack(spacing: 12) {
                        MetricTile(label: "Por pagar", value: Money.mxn(totals.pending), note: totals.pending > 0 ? nil : "semana al día", dark: true)
                        HStack(spacing: 12) {
                            MetricTile(label: "Generado", value: Money.mxn(totals.week), note: totals.classes == 1 ? "1 clase" : "\(totals.classes) clases")
                            MetricTile(label: "Pagado", value: Money.mxn(totals.paid))
                        }
                        if payable.count > 1 {
                            Button("Pagar a todas · \(Money.mxn(totals.pending))") { confirmAll = true }
                                .buttonStyle(PrimaryButtonStyle()).disabled(busy)
                        }
                        if !chartRows.isEmpty { teacherChart }
                    }
                    .listRowBackground(Color.clear).listRowInsets(EdgeInsets())
                } footer: {
                    if !b.tiers.isEmpty { Text("Se paga al cierre de cada semana, lunes a domingo. Tabla general: \(tierText(b.tiers)). Cada maestra puede tener una tabla propia.") }
                }
                if let done {
                    Section {
                        HStack {
                            Image(systemName: "checkmark.circle.fill").foregroundStyle(Color.ok)
                            Text(done.text).foregroundStyle(Color.ink)
                            Spacer()
                            Button("Deshacer") { Task { await undo(done.ids) } }.buttonStyle(.borderless).fontWeight(.semibold)
                        }
                    }
                }
                ForEach(b.teachers) { t in teacherSection(t, b) }
                if !b.recent.isEmpty {
                    Section("Últimos pagos") {
                        ForEach(b.recent) { p in
                            VStack(alignment: .leading, spacing: 2) {
                                Text("\(p.teacher) · \(Money.mxn(p.amountCents))").font(.body.weight(.semibold)).foregroundStyle(Color.ink)
                                Text([PayMethod.label[p.method] ?? p.method, PayDate.short(p.date), p.weekStart.map { "semana del \(PayDate.short($0))" }, "de \(p.paidFrom)"].compactMap { $0 }.joined(separator: " · "))
                                    .font(.subheadline).foregroundStyle(Color.muted)
                            }
                            .swipeActions { Button("Anular", role: .destructive) { Task { await void(p) } }.tint(Color.danger) }
                        }
                    }
                }
            } else if error == nil {
                SkeletonList().listRowBackground(Color.clear).listRowInsets(EdgeInsets())
            }
            if let error { Text(error).foregroundStyle(Color.danger) }
        }
        .contentMargins(.top, 8, for: .scrollContent)
        .listSectionSpacing(12)
        .scrollContentBackground(.hidden).background(Color.page)
        .refreshable { await load() }
        .task(id: week) { await load() }
        .confirmationDialog("Pagar la semana a \(payable.count) maestras", isPresented: $confirmAll, titleVisibility: .visible) {
            Button("Registrar \(payable.count) pagos · \(Money.mxn(totals.pending))") {
                Task { await pay(payable.map { ($0, $0.due, methodOf($0), $0.lastPaidFrom) }) }
            }
        } message: {
            Text(payable.map { "\($0.name) · \(PayMethod.label[methodOf($0)] ?? "") · \(Money.mxn($0.due))" }.joined(separator: "\n"))
        }
        .sheet(item: $other) { t in
            OtherAmountSheet(teacher: t, method: methodOf(t), today: board?.today ?? PayDate.iso(.now)) { cents, m, from, date in
                other = nil
                Task { await pay([(t, cents, m, from)], date: date) }
            }
            .presentationDetents([.medium, .large])
        }
        .sheet(item: $editing) { e in
            NavigationStack { ClassPaySheet(edit: e) { await load() } }.presentationDetents([.medium, .large])
        }
        .sheet(item: $addingExtra) { t in
            NavigationStack { ExtraSheet(teacher: t, week: board?.week, today: board?.today ?? PayDate.iso(.now)) { await load() } }.presentationDetents([.medium, .large])
        }
    }

    // Each teacher's week: what is paid and what is still owed, biggest first.
    private var chartRows: [(name: String, kind: String, cents: Int)] {
        (board?.teachers ?? []).filter { !$0.partner && ($0.weekCents > 0 || $0.due > 0) }
            .sorted { $0.weekCents + $0.earlierCents > $1.weekCents + $1.earlierCents }
            .flatMap { t in [(t.name, "Pagado", min(t.paidCents, t.weekCents + t.earlierCents)), (t.name, "Por pagar", t.due)] }
    }
    private var teacherChart: some View {
        Panel {
            Text("Por maestra").font(.headline)
            Chart(Array(chartRows.enumerated()), id: \.offset) { _, r in
                BarMark(x: .value("Pesos", Double(r.cents) / 100), y: .value("Maestra", r.name))
                    .foregroundStyle(by: .value("Estado", r.kind)).cornerRadius(4)
            }
            .chartForegroundStyleScale(["Pagado": Color.ok, "Por pagar": Color.ink])
            .chartXAxis { AxisMarks { v in AxisGridLine(); AxisValueLabel { if let p = v.as(Double.self) { Text(Compact.mxn(Int(p * 100))) } } } }
            .chartLegend(position: .bottom, alignment: .leading)
            .frame(height: CGFloat(chartRows.count / 2) * 34 + 50)
        }
    }

    // A recorded class opens its amount; an extra can be voided with a swipe.
    @ViewBuilder
    private func itemRow(_ t: PayrollWeek.Teacher, _ k: PayrollWeek.Item, _ d: PayrollWeek.Day, _ b: PayrollWeek) -> some View {
        let row = HStack(alignment: .firstTextBaseline) {
            VStack(alignment: .leading, spacing: 2) {
                Text(k.kind == "extra" ? "Adicional" : k.time.map(Fmt.time) ?? "Sin hora").foregroundStyle(Color.ink)
                Text(k.recorded ? why(t, k) : d.date >= b.today ? "por dar" : "sin registrar")
                    .font(.footnote).foregroundStyle(k.recorded ? Color.muted : Color.danger)
            }
            if let client = k.client { Text(client).font(.caption.weight(.semibold)).padding(.horizontal, 6).padding(.vertical, 2).background(Color.passMid, in: Capsule()) }
            Spacer()
            Text(k.recorded ? Money.mxn(k.payCents) : "—").foregroundStyle(Color.ink)
            if k.recorded && !k.cancelled && k.kind != "extra" && k.id != nil { Image(systemName: "pencil").font(.caption).foregroundStyle(Color.muted) }
        }
        if k.kind == "extra", let id = k.id {
            row.swipeActions { Button("Anular", role: .destructive) { Task { await voidExtra(id) } }.tint(Color.danger) }
        } else if k.recorded, !k.cancelled, k.id != nil {
            Button { editing = ClassEdit(teacher: t, item: k, date: d.date) } label: { row.contentShape(Rectangle()) }.buttonStyle(.plain)
        } else {
            row
        }
    }

    @ViewBuilder
    private func teacherSection(_ t: PayrollWeek.Teacher, _ b: PayrollWeek) -> some View {
        Section {
            ForEach(t.days.filter { !$0.items.isEmpty }, id: \.date) { d in
                DisclosureGroup {
                    ForEach(Array(d.items.enumerated()), id: \.offset) { _, k in itemRow(t, k, d, b) }
                } label: {
                    HStack {
                        Text("\(d.date == b.today ? "Hoy · " : "")\(Fmt.weekday(d.date)) \(Fmt.dayNumber(d.date))").foregroundStyle(Color.ink)
                        Text(d.classes == 1 ? "1 clase" : "\(d.classes) clases").font(.subheadline).foregroundStyle(Color.muted)
                        Spacer()
                        Text(Money.mxn(d.cents)).fontWeight(.semibold).foregroundStyle(Color.ink)
                    }
                }
            }
            if t.days.allSatisfy({ $0.items.isEmpty }) { Text("Sin clases esta semana.").foregroundStyle(Color.muted) }
            if !t.partner {
                VStack(alignment: .leading, spacing: 4) {
                    Text(t.pendingCents > 0 ? "Por pagar \(Money.mxn(t.pendingCents))" : t.weekCents > 0 ? "Semana pagada" : "Sin clases")
                        .fontWeight(.semibold).foregroundStyle(t.pendingCents > 0 ? Color.danger : Color.ok)
                    if t.paidCents > 0 { Text("Pagado \(Money.mxn(t.paidCents))").font(.subheadline).foregroundStyle(Color.muted) }
                    if t.earlierCents > 0 { Text("Debe \(Money.mxn(t.earlierCents)) de semanas anteriores").font(.subheadline).foregroundStyle(Color.danger) }
                    if let credit = t.creditCents, credit > 0 { Text("\(Money.mxn(credit)) a favor (se le pagó de más)").font(.subheadline).foregroundStyle(Color.ok) }
                }
                if t.due > 0 {
                    Picker("Forma de pago", selection: Binding(get: { methodOf(t) }, set: { method[t.id] = $0 })) {
                        Text("Transferencia").tag("transfer")
                        Text("Efectivo").tag("cash")
                    }
                    .pickerStyle(.segmented)
                    Button {
                        Task { await pay([(t, t.due, methodOf(t), t.lastPaidFrom)]) }
                    } label: {
                        Text("\(t.earlierCents > 0 ? "Pagar todo" : "Pagar semana") · \(Money.mxn(t.due))").frame(maxWidth: .infinity)
                    }
                    .buttonStyle(PrimaryButtonStyle()).listRowInsets(EdgeInsets(top: 6, leading: 16, bottom: 6, trailing: 16)).disabled(busy)
                    Button("Otro monto, otro día o de otra cuenta") { other = t }.font(.subheadline)
                }
                Button { addingExtra = t } label: { Label("Agregar monto adicional", systemImage: "plus.circle") }.font(.subheadline)
            }
        } header: {
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text(t.name).font(.headline).foregroundStyle(Color.ink).textCase(nil)
                    Text(scheme(t) + (t.upcoming > 0 ? " · \(t.upcoming) por dar" : "")).font(.caption).textCase(nil)
                }
                Spacer()
                Text(Money.mxn(t.weekCents)).font(.headline).foregroundStyle(Color.ink)
            }
        }
    }

    private var isCurrent: Bool { board.map { $0.week.start <= $0.today && $0.today <= $0.week.end } ?? true }
    private var payable: [PayrollWeek.Teacher] { board?.teachers.filter { !$0.partner && $0.due > 0 } ?? [] }
    private var totals: (week: Int, paid: Int, pending: Int, classes: Int) {
        (board?.teachers ?? []).reduce((0, 0, 0, 0)) { a, t in
            (a.0 + t.weekCents, a.1 + t.paidCents, a.2 + (t.partner ? 0 : t.due), a.3 + t.days.reduce(0) { $0 + $1.classes })
        }
    }
    private func methodOf(_ t: PayrollWeek.Teacher) -> String { method[t.id] ?? t.lastMethod }

    private func scheme(_ t: PayrollWeek.Teacher) -> String {
        if t.partner { return "Socia · no cobra" }
        if let c = t.perClassCents { return "\(Money.mxn(c)) por clase" }
        return t.scheme == "weekly_fixed" ? "Sueldo semanal" : "Por asistencia (tabulador)"
    }

    // Why a class pays what it pays, as on the web: 6 beds in the studio.
    private func why(_ t: PayrollWeek.Teacher, _ k: PayrollWeek.Item) -> String {
        let filled: (Int) -> String = { n in "\(n)/6\(n >= 6 ? " · llena" : n == 0 ? " · vacía" : "")" }
        if k.cancelled { return "cancelada" }
        if k.kind == "extra" { return k.note ?? "monto adicional" }
        if k.custom == true { return (k.people.map { filled($0) + " · " } ?? "") + "monto especial" + (k.note.map { " · " + $0 } ?? "") }
        if t.partner { return k.people.map(filled) ?? "socia" }
        if t.scheme == "weekly_fixed" { return k.payCents > 0 ? "sueldo de la semana" : "incluida en el sueldo" }
        if t.scheme == "per_class_flat" { return (k.people.map { filled($0) + " · " } ?? "") + "tarifa fija" }
        return k.people.map(filled) ?? ""
    }

    private func tierText(_ tiers: [PayrollWeek.Tier]) -> String {
        tiers.enumerated().map { i, t in
            let next = i + 1 < tiers.count ? tiers[i + 1].minPeople : nil
            let range = next == nil ? "\(t.minPeople) o más" : next! - 1 == t.minPeople ? Plural.people(t.minPeople) : "\(t.minPeople) a \(next! - 1)"
            return "\(range) → \(Money.mxn(t.rateCents))"
        }.joined(separator: " · ")
    }

    private func go(_ days: Int) {
        guard let b = board else { return }
        done = nil
        week = PayDate.shift(b.week.start, days: days)
    }

    private func load() async {
        do {
            let path = "/admin/finance/payroll" + (week.map { "?week=\($0)" } ?? "")
            board = try await API.shared.get(path, as: PayrollWeek.self)
            error = nil
        } catch { self.error = error.localizedDescription }
    }

    private struct BatchBody: Encodable {
        struct P: Encodable { let teacherId: String; let amountCents: Int; let method: String; let paidFrom: String }
        let date: String?; let weekStart: String; let payments: [P]
    }
    private struct Ids: Decodable { let ids: [String] }

    private func pay(_ rows: [(PayrollWeek.Teacher, Int, String, String)], date: String? = nil) async {
        guard let b = board, !rows.isEmpty else { return }
        busy = true
        defer { busy = false }
        do {
            let body = BatchBody(date: date, weekStart: b.week.start, payments: rows.map { .init(teacherId: $0.0.id, amountCents: $0.1, method: $0.2, paidFrom: $0.3) })
            let r = try await API.shared.post("/admin/finance/payments/batch", body: body, as: Ids.self)
            let total = rows.reduce(0) { $0 + $1.1 }
            done = (rows.count == 1 ? "Pagado a \(rows[0].0.name): \(Money.mxn(total)) · \(PayMethod.label[rows[0].2] ?? "")" : "\(rows.count) pagos registrados: \(Money.mxn(total))", r.ids)
            UINotificationFeedbackGenerator().notificationOccurred(.success)
            await load()
        } catch { self.error = error.localizedDescription }
    }

    private func undo(_ ids: [String]) async {
        do { try await API.shared.post("/admin/finance/payments/void-batch", body: ["ids": ids]); done = nil; await load() }
        catch { self.error = error.localizedDescription }
    }

    private func voidExtra(_ id: String) async {
        do {
            try await API.shared.post("/admin/finance/extras/\(id)/void", body: Optional<[String: String]>.none)
            await load()
        } catch { self.error = error.localizedDescription }
    }

    private func void(_ p: PayrollWeek.Payment) async {
        do {
            try await API.shared.post("/admin/finance/payments/\(p.id)/void", body: Optional<[String: String]>.none)
            done = nil
            await load()
        } catch { self.error = error.localizedDescription }
    }
}

// Partial payment, another day or another account.
private struct OtherAmountSheet: View {
    let teacher: PayrollWeek.Teacher
    let today: String
    let onPay: (Int, String, String, String) -> Void
    @State private var amount = ""
    @State private var method: String
    @State private var paidFrom: String
    @State private var date: Date

    init(teacher: PayrollWeek.Teacher, method: String, today: String, onPay: @escaping (Int, String, String, String) -> Void) {
        self.teacher = teacher; self.today = today; self.onPay = onPay
        _method = State(initialValue: method)
        _paidFrom = State(initialValue: teacher.lastPaidFrom)
        _date = State(initialValue: Fmt.day(today))
    }

    private var cents: Int { Int(((Double(amount.replacingOccurrences(of: ",", with: "").replacingOccurrences(of: "$", with: "")) ?? 0) * 100).rounded()) }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("$0", text: $amount).keyboardType(.decimalPad).font(.title2)
                } header: { Text("Monto") } footer: {
                    Text("Semana \(Money.mxn(teacher.pendingCents))\(teacher.earlierCents > 0 ? " + \(Money.mxn(teacher.earlierCents)) anterior" : "")")
                }
                Picker("Forma de pago", selection: $method) {
                    Text("Transferencia").tag("transfer")
                    Text("Efectivo").tag("cash")
                }.pickerStyle(.segmented)
                DatePicker("Día", selection: $date, in: ...Fmt.day(today), displayedComponents: .date)
                TextField("Salió de", text: $paidFrom).autocorrectionDisabled()
                Button(cents > 0 ? "Registrar \(Money.mxn(cents))" : "Escribe el monto") {
                    onPay(cents, method, paidFrom.trimmingCharacters(in: .whitespaces).isEmpty ? teacher.lastPaidFrom : paidFrom.trimmingCharacters(in: .whitespaces), PayDate.iso(date))
                }
                .disabled(cents <= 0)
            }
            .navigationTitle("Pago a \(teacher.name)").navigationBarTitleDisplayMode(.inline)
        }
    }
}

// A specific amount for one class ("le pagué $400 por esa clase"), or back to the rate.
private struct ClassPaySheet: View {
    let edit: PayrollWeekView.ClassEdit
    let onSaved: () async -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var amount: String
    @State private var note: String
    @State private var busy = false
    @State private var error: String?

    init(edit: PayrollWeekView.ClassEdit, onSaved: @escaping () async -> Void) {
        self.edit = edit; self.onSaved = onSaved
        _amount = State(initialValue: MoneyInput.text(edit.item.payCents))
        _note = State(initialValue: edit.item.note ?? "")
    }

    var body: some View {
        Form {
            Section {
                TextField("$0", text: $amount).keyboardType(.decimalPad).font(.title2)
                TextField("Motivo (opcional)", text: $note)
            } header: { Text("Monto de esta clase") } footer: {
                Text("\(edit.teacher.name) · \(Fmt.weekday(edit.date)) \(Fmt.dayNumber(edit.date))\(edit.item.time.map { " · " + Fmt.time($0) } ?? "")\(edit.item.people.map { " · \($0)/6" } ?? "")")
            }
            if edit.item.custom == true && edit.teacher.scheme != "weekly_fixed" {
                Button("Volver a la tarifa") { Task { await save(nil) } }.disabled(busy)
            }
            if let error { Text(error).foregroundStyle(Color.danger) }
        }
        .scrollContentBackground(.hidden).background(Color.page)
        .navigationTitle("Editar clase").navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) { Button("Cancelar") { dismiss() } }
            ToolbarItem(placement: .confirmationAction) { Button("Guardar") { Task { await save(MoneyInput.cents(amount)) } }.disabled(busy || amount.trimmed.isEmpty) }
        }
    }

    // payCents nil goes back to the tiers or the flat rate.
    private struct Payload: Encodable { let payCents: Int?; let note: String? }

    private func save(_ cents: Int?) async {
        guard let id = edit.item.id else { return }
        busy = true; error = nil
        defer { busy = false }
        do {
            try await API.shared.post("/admin/finance/classes/\(id)/pay", body: Payload(payCents: cents, note: note.trimmed.isEmpty ? nil : note.trimmed))
            UINotificationFeedbackGenerator().notificationOccurred(.success)
            await onSaved()
            dismiss()
        } catch { self.error = error.localizedDescription }
    }
}

// Money owed that is not a class: a bonus, extra work, a difference paid on purpose.
private struct ExtraSheet: View {
    let teacher: PayrollWeek.Teacher
    let week: PayrollWeek.Week?
    let today: String
    let onSaved: () async -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var amount = ""
    @State private var concept = ""
    @State private var date = Date()
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        Form {
            Section {
                TextField("$0", text: $amount).keyboardType(.decimalPad).font(.title2)
                TextField("Concepto (p. ej. Bono, limpieza)", text: $concept)
                DatePicker("Día", selection: $date, in: ...Fmt.day(today), displayedComponents: .date)
            } header: { Text("Monto adicional") } footer: {
                Text("Se suma a lo que se le debe a \(teacher.name) en la semana de ese día.")
            }
            if let error { Text(error).foregroundStyle(Color.danger) }
        }
        .scrollContentBackground(.hidden).background(Color.page)
        .navigationTitle("Adicional").navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) { Button("Cancelar") { dismiss() } }
            ToolbarItem(placement: .confirmationAction) {
                Button("Guardar") { Task { await save() } }.disabled(busy || MoneyInput.cents(amount) <= 0 || concept.trimmed.isEmpty)
            }
        }
        // Inside the week being viewed: its last day, up to today.
        .onAppear { if let w = week { date = Fmt.day(min(w.end, today)) } }
    }

    private struct Payload: Encodable { let teacherId: String; let date: String; let amountCents: Int; let concept: String }

    private func save() async {
        busy = true; error = nil
        defer { busy = false }
        do {
            try await API.shared.post("/admin/finance/extras", body: Payload(teacherId: teacher.id, date: PayDate.iso(date), amountCents: MoneyInput.cents(amount), concept: concept.trimmed))
            UINotificationFeedbackGenerator().notificationOccurred(.success)
            await onSaved()
            dismiss()
        } catch { self.error = error.localizedDescription }
    }
}

// MARK: - Mes

private struct PayrollMonthView: View {
    @Binding var mode: String
    @State private var month: String?
    @State private var data: PayrollMonth?
    @State private var error: String?

    var body: some View {
        List {
            ModePicker(mode: $mode)
            if let d = data {
                Section {
                    HStack {
                        Button { month = PayDate.shiftMonth(d.month, by: -1) } label: { Image(systemName: "chevron.left") }.buttonStyle(.borderless)
                        Spacer()
                        Text(Fmt.monthYear("\(d.month)-15")).font(.headline)
                        Spacer()
                        Button { month = PayDate.shiftMonth(d.month, by: 1) } label: { Image(systemName: "chevron.right") }.buttonStyle(.borderless)
                            .disabled(d.month >= PayDate.iso(.now).prefix(7))
                    }
                    let active = d.teachers.filter { $0.active == 1 || $0.classes > 0 || $0.paidCents > 0 }
                    LabeledContent("Clases dadas", value: "\(active.reduce(0) { $0 + $1.classes })")
                    LabeledContent("Generado", value: Money.mxn(active.reduce(0) { $0 + $1.earnedCents }))
                    LabeledContent("Pagado en el mes", value: Money.mxn(active.reduce(0) { $0 + $1.paidCents }))
                }
                Section("Por maestra") {
                    ForEach(d.teachers.filter { $0.active == 1 || $0.classes > 0 || $0.paidCents > 0 }) { t in
                        VStack(alignment: .leading, spacing: 4) {
                            HStack {
                                Text(t.name).font(.body.weight(.semibold)).foregroundStyle(Color.ink)
                                Spacer()
                                Text(Money.mxn(t.earnedCents)).font(.body.weight(.semibold)).foregroundStyle(Color.ink)
                            }
                            Text("\(t.classes == 1 ? "1 clase" : "\(t.classes) clases") · \(Plural.people(t.people)) · pagado \(Money.mxn(t.paidCents))")
                                .font(.subheadline).foregroundStyle(Color.muted)
                            if t.owedCents > 0 { Text("Se le debe \(Money.mxn(t.owedCents))").font(.subheadline).foregroundStyle(Color.danger) }
                        }
                    }
                }
            } else if error == nil {
                SkeletonList().listRowBackground(Color.clear).listRowInsets(EdgeInsets())
            }
            if let error { Text(error).foregroundStyle(Color.danger) }
        }
        .contentMargins(.top, 8, for: .scrollContent)
        .listSectionSpacing(12)
        .scrollContentBackground(.hidden).background(Color.page)
        .refreshable { await load() }
        .task(id: month) { await load() }
    }

    private func load() async {
        do {
            data = try await API.shared.get("/admin/finance/teachers" + (month.map { "?month=\($0)" } ?? ""), as: PayrollMonth.self)
            error = nil
        } catch { self.error = error.localizedDescription }
    }
}
