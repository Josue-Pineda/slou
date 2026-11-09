import Charts
import SwiftUI

// Estadísticas, for admins: the month's result, income and expenses at a glance
// (/admin/finance/summary, the same numbers as Finanzas on the web), with
// registering an expense or an income one tap away. Also the charts Resumen
// shows from /staff/home, and the catalog editor (/staff/catalog).

struct FinanceSummary: Decodable {
    struct Line: Decodable, Hashable { let name: String?; let category: String?; let concept: String?; let cents: Int }
    struct Income: Decodable {
        let platforms: Int; let counter: Int; let other: Int; let total: Int
        /// Invoices collected in the month that Ingresos does not have yet (servers before 2026-11 omit it).
        let invoices: Int?
        /// Platforms with nothing collected yet: visits, classes or open invoices (estimate).
        let estimated: Int?
        let platforms_detail: [Line]; let other_detail: [Line]; let counter_detail: [Line]
    }
    struct Expenses: Decodable {
        let teachers: Int; let fixed: Int; let variable: Int; let total: Int
        let teachers_detail: [Line]; let fixed_detail: [Line]; let variable_detail: [Line]
    }
    struct Month: Decodable, Hashable { let month: String; let income: Int; let expenses: Int; let result: Int }
    let month: String
    let income: Income
    let expenses: Expenses
    let result: Int
    let margin: Int?
    let teachersOwedCents: Int
    let trend: [Month]
}

/// One slice of a ring: a label and what it is worth.
struct ChartSlice: Identifiable, Hashable {
    let label: String
    let value: Double
    var id: String { label }
}

enum ChartPalette {
    // The web's palette (Charts.tsx), darkest first so the biggest share reads first.
    static let colors: [Color] = [.ink, Color(hex: 0x9A6B55), Color(hex: 0x8FA77A), Color(hex: 0xC9B49D), Color(hex: 0x6B5A4B), Color(hex: 0xCDB8A5), Color(hex: 0x6E4A3A)]
    static func color(_ i: Int) -> Color { colors[i % colors.count] }
}

/// A ring with its legend: each part, its value and its share of the whole.
struct DonutCard: View {
    let title: String
    let slices: [ChartSlice]
    let format: (Double) -> String
    var center: String? = nil
    var empty = "Sin datos todavía."

    // Past six slices the rest are lumped together so the ring stays legible.
    private var shown: [ChartSlice] {
        let s = slices.filter { $0.value > 0 }
        guard s.count > 6 else { return s }
        return Array(s.prefix(5)) + [ChartSlice(label: "Otros", value: s.dropFirst(5).reduce(0) { $0 + $1.value })]
    }
    private var total: Double { shown.reduce(0) { $0 + $1.value } }

    var body: some View {
        Panel {
            Text(title).font(.headline)
            if total <= 0 {
                Text(empty).font(.subheadline).foregroundStyle(Color.muted)
            } else {
                HStack(alignment: .center, spacing: 18) {
                    Chart(Array(shown.enumerated()), id: \.element.id) { i, s in
                        SectorMark(angle: .value(s.label, s.value), innerRadius: .ratio(0.62), angularInset: 1.2)
                            .cornerRadius(3)
                            .foregroundStyle(ChartPalette.color(i))
                    }
                    .chartLegend(.hidden)
                    .frame(width: 112, height: 112)
                    .overlay {
                        if let center { Text(center).font(.subheadline.weight(.bold)).monospacedDigit().foregroundStyle(Color.ink).minimumScaleFactor(0.6).lineLimit(1).padding(22) }
                    }
                    .accessibilityLabel(title)
                    VStack(alignment: .leading, spacing: 8) {
                        ForEach(Array(shown.enumerated()), id: \.element.id) { i, s in
                            // Label on top, amount and share below: a long name or a big amount never splits a number.
                            HStack(alignment: .firstTextBaseline, spacing: 8) {
                                RoundedRectangle(cornerRadius: 3).fill(ChartPalette.color(i)).frame(width: 10, height: 10)
                                VStack(alignment: .leading, spacing: 1) {
                                    Text(s.label).font(.subheadline).foregroundStyle(Color.ink).lineLimit(2)
                                    HStack(spacing: 6) {
                                        Text(format(s.value)).font(.subheadline.weight(.semibold)).monospacedDigit().foregroundStyle(Color.ink)
                                            .lineLimit(1).minimumScaleFactor(0.7)
                                        Text("\(Int((s.value / total * 100).rounded())) %").font(.caption).foregroundStyle(Color.muted).fixedSize()
                                    }
                                }
                            }
                            .accessibilityElement(children: .combine)
                        }
                    }
                }
            }
        }
    }
}

/// "$45.2k": fits inside a ring.
enum Compact {
    static func mxn(_ cents: Int) -> String {
        let p = Double(cents) / 100
        if abs(p) >= 1_000_000 { return "$" + String(format: "%.1fM", p / 1_000_000) }
        if abs(p) >= 1000 { return "$" + String(format: abs(p) >= 100_000 ? "%.0fk" : "%.1fk", p / 1000) }
        return "$\(Int(p.rounded()))"
    }
}

// MARK: - Resumen: the charts from /staff/home

struct HomeInsightsSection: View {
    let insights: StaffHome.Insights
    var onWinBack: () -> Void = {}

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            if !insights.highlights.isEmpty {
                SectionTitle("Lo que dicen los números")
                Panel {
                    ForEach(insights.highlights, id: \.self) { h in
                        HStack(alignment: .top, spacing: 10) {
                            Image(systemName: "lightbulb").foregroundStyle(Color(hex: 0x9A6B55))
                            Text(h).font(.subheadline).foregroundStyle(Color.ink).fixedSize(horizontal: false, vertical: true)
                        }
                    }
                }
                .riseIn(1)
            }
            SectionTitle("Visitas por día")
            Panel {
                Chart(Array(insights.week.enumerated()), id: \.element.date) { i, d in
                    BarMark(x: .value("Día", Fmt.dayNumber(d.date)), y: .value("Visitas", d.visits))
                        .foregroundStyle(i < 7 ? Color(hex: 0xC9B49D) : Color.ink)
                        .cornerRadius(4)
                }
                .chartYAxis { AxisMarks(position: .leading) }
                .frame(height: 150)
                HStack(spacing: 14) {
                    Legend(color: .ink, text: "Últimos 7 días · \(insights.thisWeek)")
                    Legend(color: Color(hex: 0xC9B49D), text: "Anteriores · \(insights.lastWeek)")
                }
            }
            if !insights.occupancy.isEmpty {
                SectionTitle("Ocupación por horario")
                Panel {
                    Chart(insights.occupancy, id: \.label) { h in
                        BarMark(x: .value("Lugares", h.avg), y: .value("Hora", h.label))
                            .foregroundStyle(h.avg >= Double(insights.beds) * 0.66 ? Color.ink : Color(hex: 0x9A6B55))
                            .cornerRadius(4)
                            .annotation(position: .trailing) { Text(String(format: "%.1f", h.avg)).font(.caption).foregroundStyle(Color.muted) }
                    }
                    .chartXScale(domain: 0...Double(insights.beds))
                    .frame(height: CGFloat(max(insights.occupancy.count, 2)) * 30)
                    Text("Lugares reservados en promedio de \(insights.beds), últimos 30 días.").font(.caption).foregroundStyle(Color.muted)
                }
            }
            DonutCard(title: "Ingresos del mes", slices: insights.incomeMix.map { ChartSlice(label: $0.label, value: Double($0.cents)) },
                      format: { Money.mxn(Int($0)) }, center: Compact.mxn(insights.incomeMix.reduce(0) { $0 + $1.cents }), empty: "Todavía no hay ingresos registrados este mes.")
            DonutCard(title: "Gastos del mes", slices: insights.expenseMix.map { ChartSlice(label: $0.label, value: Double($0.cents)) },
                      format: { Money.mxn(Int($0)) }, center: Compact.mxn(insights.expenseMix.reduce(0) { $0 + $1.cents }), empty: "Todavía no hay gastos registrados este mes.")
            DonutCard(title: "Visitas del mes por plataforma", slices: insights.visitsMix.map { ChartSlice(label: $0.label, value: Double($0.visits)) },
                      format: { "\(Int($0))" }, center: "\(insights.visitsMix.reduce(0) { $0 + $1.visits })", empty: "Sin visitas este mes.")
            if insights.winBack.count > 0 {
                Button(action: onWinBack) {
                    Panel {
                        Text("Por regresar · \(insights.winBack.count)").font(.headline)
                        Text("Vinieron hace 30 a 60 días y no han vuelto: \(insights.winBack.names.joined(separator: ", "))\(insights.winBack.count > insights.winBack.names.count ? " y \(insights.winBack.count - insights.winBack.names.count) más" : "").")
                            .font(.subheadline).foregroundStyle(Color.muted).multilineTextAlignment(.leading)
                    }
                }
                .buttonStyle(Pressable())
            }
        }
    }
}

private struct Legend: View {
    let color: Color
    let text: String
    var body: some View {
        HStack(spacing: 6) {
            RoundedRectangle(cornerRadius: 3).fill(color).frame(width: 10, height: 10)
            Text(text).font(.caption).foregroundStyle(Color.muted)
        }
    }
}

// MARK: - Estadísticas

struct StatsView: View {
    @State private var month: String?
    @State private var data: FinanceSummary?
    @State private var error: String?
    @State private var sheet: StatsSheet?

    enum StatsSheet: String, Identifiable { case expense, income; var id: String { rawValue } }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    // Classes have their own screen: occupancy and who actually came.
                    NavigationLink { ClassAnalysisView() } label: {
                        RowLabel(text: "Reservas y asistencia de clases", icon: "person.2.badge.gearshape")
                            .background(Color.surface, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
                    }
                    .buttonStyle(.plain)
                    if let d = data {
                        monthBar(d)
                        MetricTile(label: "Resultado", value: Money.mxn(d.result), note: d.margin.map { "Margen \($0) %" } ?? "Ingresos menos gastos", dark: true)
                        HStack(spacing: 12) {
                            MetricTile(label: "Ingresos", value: Money.mxn(d.income.total), index: 1)
                            MetricTile(label: "Gastos", value: Money.mxn(d.expenses.total), index: 2)
                        }
                        if d.teachersOwedCents > 0 {
                            MetricTile(label: "Por pagar a maestras", value: Money.mxn(d.teachersOwedCents), note: "Se paga desde Nómina", warn: true, index: 3)
                        }
                        HStack(spacing: 12) {
                            Button { sheet = .expense } label: { Label("Registrar gasto", systemImage: "minus.circle").frame(maxWidth: .infinity) }
                                .buttonStyle(PrimaryButtonStyle())
                            Button { sheet = .income } label: { Label("Registrar ingreso", systemImage: "plus.circle").frame(maxWidth: .infinity) }
                                .buttonStyle(PrimaryButtonStyle())
                        }
                        trendChart(d)
                        DonutCard(title: "De dónde vino el dinero", slices: incomeSlices(d), format: { Money.mxn(Int($0)) }, center: Compact.mxn(d.income.total), empty: "Sin ingresos registrados en el mes.")
                        DonutCard(title: "En qué se fue", slices: expenseSlices(d), format: { Money.mxn(Int($0)) }, center: Compact.mxn(d.expenses.total), empty: "Sin gastos registrados en el mes.")
                        NavigationLink { FinanceEntriesView(month: d.month) } label: {
                            RowLabel(text: "Balance, facturas, fijos y movimientos", icon: "list.bullet.rectangle")
                                .background(Color.surface, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
                        }
                        .buttonStyle(.plain)
                    } else if error == nil {
                        SkeletonList(rows: 4).padding(.horizontal, -16)
                    }
                    if let error { Text(error).foregroundStyle(Color.danger) }
                }
                .padding(.horizontal, 16).padding(.bottom, 24)
            }
            .background(Color.page)
            .staffAccountMenu("Estadísticas")
            .refreshable { await load() }
            .task(id: month) { await load() }
            .sheet(item: $sheet) { s in
                NavigationStack {
                    if s == .expense { ExpenseForm(month: data?.month) { await load() } } else { IncomeForm(month: data?.month) { await load() } }
                }
                .presentationDetents([.large])
            }
        }
    }

    private func monthBar(_ d: FinanceSummary) -> some View {
        HStack {
            Button { month = PayDate.shiftMonth(d.month, by: -1) } label: { Image(systemName: "chevron.left").padding(10) }
            Spacer()
            Text(Fmt.monthYear("\(d.month)-15").firstUpper).font(.headline).foregroundStyle(Color.ink)
            Spacer()
            Button { month = PayDate.shiftMonth(d.month, by: 1) } label: { Image(systemName: "chevron.right").padding(10) }
                .disabled(d.month >= String(PayDate.iso(.now).prefix(7)))
        }
        .foregroundStyle(Color.ink)
        .background(Color.surface, in: Capsule())
    }

    private func trendChart(_ d: FinanceSummary) -> some View {
        let months = Array(d.trend.suffix(6))
        let short: (String) -> String = { Fmt.day("\($0)-15").formatted(.dateTime.month(.abbreviated).locale(Locale(identifier: "es_MX"))).firstUpper }
        return Panel {
            Text("Ingresos y gastos, 6 meses").font(.headline)
            Chart {
                ForEach(months, id: \.month) { m in
                    BarMark(x: .value("Mes", short(m.month)), y: .value("Pesos", Double(m.income) / 100))
                        .foregroundStyle(by: .value("Tipo", "Ingresos")).position(by: .value("Tipo", "Ingresos")).cornerRadius(3)
                    BarMark(x: .value("Mes", short(m.month)), y: .value("Pesos", Double(m.expenses) / 100))
                        .foregroundStyle(by: .value("Tipo", "Gastos")).position(by: .value("Tipo", "Gastos")).cornerRadius(3)
                }
            }
            .chartForegroundStyleScale(["Ingresos": Color.ink, "Gastos": Color(hex: 0x9A6B55)])
            .chartYAxis { AxisMarks(position: .leading) { v in AxisGridLine(); AxisValueLabel { if let p = v.as(Double.self) { Text(Compact.mxn(Int(p * 100))) } } } }
            .chartLegend(position: .bottom, alignment: .leading)
            .frame(height: 190)
        }
    }

    private func incomeSlices(_ d: FinanceSummary) -> [ChartSlice] {
        var s = (d.income.platforms_detail + d.income.other_detail).map { ChartSlice(label: $0.name ?? "Otro", value: Double($0.cents)) }
        if d.income.counter > 0 { s.append(ChartSlice(label: "Front Desk", value: Double(d.income.counter))) }
        if let inv = d.income.invoices, inv > 0 { s.append(ChartSlice(label: "Facturas cobradas", value: Double(inv))) }
        if let est = d.income.estimated, est > 0 { s.append(ChartSlice(label: "Plataformas (estimado)", value: Double(est))) }
        return s.sorted { $0.value > $1.value }
    }

    private func expenseSlices(_ d: FinanceSummary) -> [ChartSlice] {
        var s: [ChartSlice] = []
        if d.expenses.teachers > 0 { s.append(ChartSlice(label: "Maestras", value: Double(d.expenses.teachers))) }
        if d.expenses.fixed > 0 { s.append(ChartSlice(label: "Gastos fijos", value: Double(d.expenses.fixed))) }
        // Variable spending by category, merged by name (one row per category).
        let byCategory = Dictionary(grouping: d.expenses.variable_detail) { $0.category ?? "Otros gastos" }
        s += byCategory.map { ChartSlice(label: $0.key, value: Double($0.value.reduce(0) { $0 + $1.cents })) }
        return s.sorted { $0.value > $1.value }
    }

    private func load() async {
        do {
            data = try await API.shared.get("/admin/finance/summary" + (month.map { "?month=\($0)" } ?? ""), as: FinanceSummary.self)
            error = nil
        } catch { self.error = error.localizedDescription }
    }
}

// MARK: - Registrar gasto e ingreso (same endpoints as Finanzas on the web)

struct ExpenseOptions: Decodable {
    struct Recurring: Decodable, Identifiable { let id: String; let name: String; let active: Int; let due: Int?; let paidCents: Int; let settledCents: Int?; let paidOn: String?; let lastCents: Int?; let expectedCents: Int?; let category: String? }
    struct Fixed: Decodable { let expectedCents: Int; let settledCents: Int; let pendingCents: Int }
    struct Entry: Decodable, Identifiable {
        let id: String; let kind: String; let category: String; let concept: String; let spentOn: String?; let amountCents: Int; let paidFrom: String; let voidedAt: String?
    }
    let month: String
    let recurring: [Recurring]
    let entries: [Entry]
    let categories: [String]
    let accounts: [String]
    let defaultCategory: String?
    let fixed: Fixed?
    let totals: MonthTotals?
}

/// The month's totals as the server defines them (monthTotals): the same numbers in Resumen, Ingresos, Gastos and Inicio.
struct MonthTotals: Decodable {
    struct Income: Decodable { let platforms: Int; let other: Int; let counter: Int; let invoices: Int; let estimated: Int?; let total: Int }
    struct Expenses: Decodable { let teachers: Int; let fixed: Int; let variable: Int; let total: Int }
    let income: Income
    let expenses: Expenses
    let result: Int
}

struct IncomeOptions: Decodable {
    struct Source: Decodable, Identifiable { let id: String; let name: String; let kind: String; let active: Int }
    struct Entry: Decodable, Identifiable { let id: String; let source: String; let period: String; let receivedOn: String?; let amountCents: Int; let visits: Int?; let note: String?; let voidedAt: String? }
    struct Invoice: Decodable, Identifiable { let id: String; let platform: String; let period: String; let paidOn: String?; let totalCents: Int; let status: String }
    let month: String
    let sources: [Source]
    let entries: [Entry]
    let invoices: [Invoice]?
}

/// "1,250.50" or "$1250" → cents.
enum MoneyInput {
    static func cents(_ text: String) -> Int {
        let clean = text.replacingOccurrences(of: ",", with: "").replacingOccurrences(of: "$", with: "").trimmingCharacters(in: .whitespaces)
        return Int(((Double(clean) ?? 0) * 100).rounded())
    }
    static func text(_ cents: Int) -> String { cents % 100 == 0 ? "\(cents / 100)" : String(format: "%.2f", Double(cents) / 100) }
}

/// Same form as "Registrar gasto" on the web: a one-off purchase or a fixed
/// monthly cost (an existing one, or a new one paid for the first time), with
/// the category and the account picked from the catalogs in D1 or added.
struct ExpenseForm: View {
    let month: String?
    let onSaved: () async -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var options: ExpenseOptions?
    @State private var fixed = false
    @State private var recurringId = ""
    @State private var newName = ""
    @State private var auto = false
    @State private var category = ""
    @State private var concept = ""
    @State private var amount = ""
    @State private var date = Date()
    @State private var paidFrom = ""
    @State private var busy = false
    @State private var error: String?

    static let newEntry = "__new__"
    private var fixedCategory: String { options?.defaultCategory ?? "" }
    private var isNew: Bool { fixed && recurringId == Self.newEntry }
    private var cents: Int { MoneyInput.cents(amount) }
    private var ready: Bool {
        cents > 0 && !category.trimmed.isEmpty && !paidFrom.trimmed.isEmpty
            && (fixed ? (isNew ? !newName.trimmed.isEmpty : !recurringId.isEmpty) : !concept.trimmed.isEmpty)
    }
    private var fixedList: [ExpenseOptions.Recurring] { options?.recurring.filter { $0.active == 1 } ?? [] }

    var body: some View {
        Form {
            Section {
                Picker("Tipo", selection: $fixed) {
                    Text("De una sola vez").tag(false)
                    Text("Fijo (cada mes)").tag(true)
                }
                .pickerStyle(.segmented)
                .onChange(of: fixed) { pickCategoryForKind() }
                if fixed {
                    Picker("Gasto fijo", selection: $recurringId) {
                        ForEach(fixedList) { r in Text(r.paidCents > 0 ? "\(r.name) (ya pagado)" : r.name).tag(r.id) }
                        Text("+ Nuevo gasto fijo…").tag(Self.newEntry)
                    }
                    .onChange(of: recurringId) {
                        guard let r = fixedList.first(where: { $0.id == recurringId }) else { return }
                        category = r.category ?? fixedCategory
                        if amount.isEmpty, r.paidCents == 0, let c = r.expectedCents ?? r.lastCents { amount = MoneyInput.text(c) }
                    }
                    if isNew {
                        TextField("Nombre (p. ej. Internet)", text: $newName)
                        Toggle("Siempre es el mismo monto: registrarlo solo cada mes", isOn: $auto)
                    }
                } else {
                    TextField("Concepto", text: $concept)
                }
                CatalogPicker(title: "Categoría", noun: "categoría", options: options?.categories ?? [], value: $category)
            }
            Section("Monto") {
                TextField("$0", text: $amount).keyboardType(.decimalPad).font(.title2)
                DatePicker("Día", selection: $date, in: ...Date(), displayedComponents: .date)
                CatalogPicker(title: "Salió de", noun: "cuenta", options: options?.accounts ?? [], value: $paidFrom)
            }
            if let error { Text(error).foregroundStyle(Color.danger) }
        }
        .scrollContentBackground(.hidden).background(Color.page)
        .navigationTitle("Registrar gasto").navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) { Button("Cancelar") { dismiss() } }
            ToolbarItem(placement: .confirmationAction) { Button(busy ? "Guardando…" : "Guardar") { Task { await save() } }.disabled(!ready || busy) }
        }
        .task {
            options = try? await API.shared.get("/admin/finance/expenses" + (month.map { "?month=\($0)" } ?? ""), as: ExpenseOptions.self)
            paidFrom = options?.accounts.first ?? ""
            recurringId = fixedList.first?.id ?? Self.newEntry
            pickCategoryForKind()
        }
    }

    /// Fixed costs default to their own category; a one-off purchase has to pick one.
    private func pickCategoryForKind() {
        if fixed {
            category = fixedList.first(where: { $0.id == recurringId })?.category ?? fixedCategory
        } else if category == fixedCategory {
            category = ""
        }
    }

    private struct NewFixed: Encodable { let name: String; let auto: Bool }
    private struct Payload: Encodable {
        let recurringId: String?; let recurring: NewFixed?; let category: String; let concept: String?
        let period: String; let spentOn: String; let amountCents: Int; let paidFrom: String
    }

    private func save() async {
        busy = true; error = nil
        defer { busy = false }
        let day = PayDate.iso(date)
        do {
            try await API.shared.post("/admin/finance/expenses", body: Payload(
                recurringId: fixed && !isNew ? recurringId : nil, recurring: isNew ? NewFixed(name: newName.trimmed, auto: auto) : nil,
                category: category.trimmed, concept: fixed ? nil : concept.trimmed,
                period: String(day.prefix(7)), spentOn: day, amountCents: cents, paidFrom: paidFrom.trimmed))
            UINotificationFeedbackGenerator().notificationOccurred(.success)
            await onSaved()
            dismiss()
        } catch { self.error = error.localizedDescription }
    }
}

/// A list from a catalog in D1 with "+ Agregar …" at the end, which turns
/// into a text field for the new name (the server adds it, ignoring case).
struct CatalogPicker: View {
    let title: String
    let noun: String
    let options: [String]
    @Binding var value: String
    @State private var adding = false

    var body: some View {
        Picker(title, selection: Binding(
            get: { adding ? ExpenseForm.newEntry : value },
            set: { picked in
                adding = picked == ExpenseForm.newEntry
                value = adding ? "" : picked
            })) {
            if !adding && value.isEmpty { Text("Elige…").tag("") }
            if !adding && !value.isEmpty && !options.contains(value) { Text(value).tag(value) }
            ForEach(options, id: \.self) { Text($0).tag($0) }
            Text("+ Agregar \(noun)…").tag(ExpenseForm.newEntry)
        }
        if adding { TextField("Nombre de la \(noun)", text: $value).autocorrectionDisabled() }
    }
}

struct IncomeForm: View {
    let month: String?
    let onSaved: () async -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var options: IncomeOptions?
    @State private var sourceId = ""
    @State private var period = Date()
    @State private var amount = ""
    @State private var visits = ""
    @State private var received = Date()
    @State private var note = ""
    @State private var busy = false
    @State private var error: String?

    private var cents: Int { MoneyInput.cents(amount) }

    var body: some View {
        Form {
            Section {
                Picker("De dónde", selection: $sourceId) {
                    Text("Elige…").tag("")
                    ForEach(options?.sources.filter { $0.active == 1 } ?? []) { s in Text(s.name).tag(s.id) }
                }
                DatePicker("Mes que paga", selection: $period, in: ...Date(), displayedComponents: .date)
            } footer: { Text("Las plataformas pagan después: elige el mes de las visitas, no el del depósito.") }
            Section("Monto") {
                TextField("$0", text: $amount).keyboardType(.decimalPad).font(.title2)
                TextField("Visitas (opcional)", text: $visits).keyboardType(.numberPad)
                DatePicker("Se recibió", selection: $received, in: ...Date(), displayedComponents: .date)
                TextField("Nota (opcional)", text: $note)
            }
            if let error { Text(error).foregroundStyle(Color.danger) }
        }
        .scrollContentBackground(.hidden).background(Color.page)
        .navigationTitle("Registrar ingreso").navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) { Button("Cancelar") { dismiss() } }
            ToolbarItem(placement: .confirmationAction) { Button(busy ? "Guardando…" : "Guardar") { Task { await save() } }.disabled(sourceId.isEmpty || cents <= 0 || busy) }
        }
        .task {
            if let m = month { period = Fmt.day("\(m)-15") }
            options = try? await API.shared.get("/admin/finance/income" + (month.map { "?month=\($0)" } ?? ""), as: IncomeOptions.self)
        }
    }

    private struct Payload: Encodable { let sourceId: String; let period: String; let receivedOn: String; let amountCents: Int; let visits: Int?; let note: String? }

    private func save() async {
        busy = true; error = nil
        defer { busy = false }
        do {
            try await API.shared.post("/admin/finance/income", body: Payload(
                sourceId: sourceId, period: String(PayDate.iso(period).prefix(7)), receivedOn: PayDate.iso(received), amountCents: cents,
                visits: Int(visits), note: note.trimmed.isEmpty ? nil : note.trimmed))
            UINotificationFeedbackGenerator().notificationOccurred(.success)
            await onSaved()
            dismiss()
        } catch { self.error = error.localizedDescription }
    }
}

/// The month's entries, to fix one: void it (and register it again if needed).
struct FinanceEntriesView: View {
    let month: String
    @State private var expenses: ExpenseOptions?
    @State private var income: IncomeOptions?
    @State private var error: String?

    var body: some View {
        List {
            if let t = expenses?.totals {
                Section("Balance del mes") {
                    line("Ingresos", t.income.total, bold: true)
                    let platforms = t.income.platforms + t.income.invoices + (t.income.estimated ?? 0)
                    if platforms > 0 { line("Plataformas y convenios", platforms) }
                    if let est = t.income.estimated, est > 0 { line("de ello, estimado (aún sin cobrar)", est) }
                    if t.income.counter > 0 { line("Front Desk", t.income.counter) }
                    if t.income.other > 0 { line("Otros ingresos", t.income.other) }
                    line("Nómina de maestras", -t.expenses.teachers)
                    line("Gastos fijos", -t.expenses.fixed)
                    line("Gastos variables", -t.expenses.variable)
                    line("Balance", t.result, bold: true)
                }
            }
            if let invoices = income?.invoices, !invoices.isEmpty {
                Section("Facturación") {
                    ForEach(invoices) { i in
                        entry(title: i.platform, detail: [i.paidOn.map { "cobrada \(PayDate.short($0))" } ?? "por cobrar", Self.invoiceStatus[i.status]].compactMap { $0 }.joined(separator: " · "), cents: i.totalCents)
                    }
                }
            }
            if let fixed = expenses?.fixed, let recurring = expenses?.recurring.filter({ $0.active == 1 && ($0.due ?? 1) == 1 }), !recurring.isEmpty {
                Section {
                    ForEach(recurring) { r in
                        let paid = r.settledCents ?? r.paidCents
                        entry(title: r.name, detail: [(r.expectedCents ?? r.lastCents).map { "esperado \(Money.mxn($0))" }, paid > 0 ? "pagado\(r.paidOn.map { " " + PayDate.short($0) } ?? "")" : "sin pagar"].compactMap { $0 }.joined(separator: " · "), cents: paid)
                    }
                } header: {
                    Text("Gastos fijos")
                } footer: {
                    Text("Esperado \(Money.mxn(fixed.expectedCents)) · pagado \(Money.mxn(fixed.settledCents)) · por pagar \(Money.mxn(fixed.pendingCents))")
                }
            }
            Section("Ingresos") {
                let rows = income?.entries.filter { $0.voidedAt == nil } ?? []
                if income != nil && rows.isEmpty { Text("Sin ingresos este mes.").foregroundStyle(Color.muted) }
                ForEach(rows) { e in
                    entry(title: e.source, detail: [e.receivedOn.map { "recibido \(PayDate.short($0))" }, e.visits.map { "\($0) visitas" }, e.note].compactMap { $0 }.joined(separator: " · "), cents: e.amountCents)
                        .swipeActions { Button("Anular", role: .destructive) { Task { await void("income", e.id) } }.tint(Color.danger) }
                }
            }
            Section("Gastos") {
                let rows = expenses?.entries.filter { $0.voidedAt == nil } ?? []
                if expenses != nil && rows.isEmpty { Text("Sin gastos este mes.").foregroundStyle(Color.muted) }
                ForEach(rows) { e in
                    entry(title: e.concept, detail: [e.category, e.spentOn.map(PayDate.short), "de \(e.paidFrom)"].compactMap { $0 }.joined(separator: " · "), cents: e.amountCents)
                        .swipeActions { Button("Anular", role: .destructive) { Task { await void("expenses", e.id) } }.tint(Color.danger) }
                }
            }
            if let error { Text(error).foregroundStyle(Color.danger) }
        }
        .scrollContentBackground(.hidden).background(Color.page)
        .navigationTitle(Fmt.monthYear("\(month)-15").firstUpper).navigationBarTitleDisplayMode(.inline)
        .overlay(alignment: .bottom) {
            Text("Desliza a la izquierda para anular. Se corrige anulando y registrando de nuevo.").font(.caption).foregroundStyle(Color.muted).padding(12)
        }
        .refreshable { await load() }
        .task { await load() }
    }

    static let invoiceStatus = ["linked": "en Ingresos", "same_day": "depósito ya registrado", "counted": "sumada al mes"]

    private func line(_ label: String, _ cents: Int, bold: Bool = false) -> some View {
        HStack {
            Text(label).foregroundStyle(bold ? Color.ink : Color.muted)
            Spacer()
            Text(Money.mxn(cents)).monospacedDigit().foregroundStyle(cents < 0 && bold ? Color.danger : Color.ink)
        }
        .fontWeight(bold ? .semibold : .regular)
    }

    private func entry(title: String, detail: String, cents: Int) -> some View {
        HStack(alignment: .firstTextBaseline) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title).foregroundStyle(Color.ink)
                if !detail.isEmpty { Text(detail).font(.caption).foregroundStyle(Color.muted) }
            }
            Spacer()
            Text(Money.mxn(cents)).fontWeight(.semibold).monospacedDigit().foregroundStyle(Color.ink)
        }
    }

    private func load() async {
        async let e = API.shared.get("/admin/finance/expenses?month=\(month)", as: ExpenseOptions.self)
        async let i = API.shared.get("/admin/finance/income?month=\(month)", as: IncomeOptions.self)
        do { (expenses, income) = try await (e, i); error = nil } catch { self.error = error.localizedDescription }
    }

    private func void(_ table: String, _ id: String) async {
        do { try await API.shared.post("/admin/finance/\(table)/\(id)/void", body: Optional<[String: String]>.none); await load() }
        catch { self.error = error.localizedDescription }
    }
}

// MARK: - Productos

/// The catalog: price and whether it is for sale, saved to the same products the web edits.
struct ProductsAdminView: View {
    @EnvironmentObject var staff: StaffModel
    @State private var products: [Product] = []
    @State private var loaded = false
    @State private var editing: Product?
    @State private var error: String?

    var body: some View {
        List {
            ForEach(groups, id: \.0) { name, list in
                Section(name) {
                    ForEach(list) { p in
                        HStack {
                            // The pencil shows the row is editable without having to tap it first.
                            Button { editing = p } label: {
                                HStack(spacing: 10) {
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(p.name).foregroundStyle(p.active ? Color.ink : Color.muted)
                                        Text(Money.mxn(p.priceCents) + (p.active ? "" : " · oculto")).font(.caption).foregroundStyle(Color.muted)
                                    }
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    Image(systemName: "pencil")
                                        .font(.subheadline.weight(.semibold))
                                        .foregroundStyle(Color.ink)
                                        .frame(width: 32, height: 32)
                                        .background(Circle().fill(Color.page))
                                        .accessibilityHidden(true)
                                }
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel("Editar \(p.name)")
                            .accessibilityHint("Cambia el precio")
                            Toggle("Visible", isOn: Binding(get: { p.active }, set: { on in Task { await save(p, ActiveBody(active: on)) } }))
                                .labelsHidden().tint(Color.ink)
                        }
                    }
                }
            }
            if loaded && products.isEmpty { Text("Sin productos.").foregroundStyle(Color.muted) }
            if let error { Text(error).foregroundStyle(Color.danger) }
        }
        .scrollContentBackground(.hidden).background(Color.page)
        .navigationTitle("Productos").navigationBarTitleDisplayMode(.inline)
        .overlay { if !loaded { SkeletonList() } }
        .refreshable { await load() }
        .task { await load() }
        .sheet(item: $editing) { p in
            NavigationStack { PriceSheet(product: p) { cents in await save(p, PriceBody(priceCents: cents)) } }.presentationDetents([.medium])
        }
    }

    private static let sectionName = ["merch": "Tienda", "other": "Paquetes y otros", "smoothie": "Smoothies"]
    private var groups: [(String, [Product])] {
        Dictionary(grouping: products) { $0.group ?? Self.sectionName[$0.category] ?? $0.category.capitalized }
            .map { ($0.key, $0.value.sorted { ($0.active ? 0 : 1, $0.name) < ($1.active ? 0 : 1, $1.name) }) }
            .sorted { $0.0 < $1.0 }
    }

    private func load() async {
        do { products = try await API.shared.get("/staff/catalog", as: ProductList.self).products.filter { $0.category != "smoothie" || $0.active }; error = nil }
        catch { self.error = error.localizedDescription }
        loaded = true
    }

    private struct ActiveBody: Encodable { let active: Bool }
    private struct PriceBody: Encodable { let priceCents: Int }

    private func save<B: Encodable>(_ p: Product, _ change: B) async {
        do {
            try await API.shared.patch("/staff/catalog/\(p.id)", body: change)
            await load()
            await staff.loadProducts() // Venta sells from the active list
        } catch { self.error = error.localizedDescription }
    }
}

private struct PriceSheet: View {
    let product: Product
    let onSave: (Int) async -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var amount: String
    init(product: Product, onSave: @escaping (Int) async -> Void) {
        self.product = product; self.onSave = onSave
        _amount = State(initialValue: MoneyInput.text(product.priceCents))
    }
    var body: some View {
        Form {
            Section { TextField("$0", text: $amount).keyboardType(.decimalPad).font(.title2) } header: { Text("Precio") } footer: {
                Text("Cambia el precio en la app y en la web. Lo ya vendido conserva su precio.")
            }
        }
        .scrollContentBackground(.hidden).background(Color.page)
        .navigationTitle(product.name).navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) { Button("Cancelar") { dismiss() } }
            ToolbarItem(placement: .confirmationAction) {
                Button("Guardar") { Task { await onSave(MoneyInput.cents(amount)); dismiss() } }.disabled(amount.trimmed.isEmpty)
            }
        }
    }
}

extension String { var trimmed: String { trimmingCharacters(in: .whitespacesAndNewlines) } }
