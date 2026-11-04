import SwiftUI

struct TeacherPayTier: Codable { let minPeople: Int; let rateCents: Int }

struct AdminTeacher: Decodable, Identifiable {
    let id: String
    let name: String
    let scheme: String
    let rateCents: Int?
    let active: Int
    let tiers: [TeacherPayTier]?
    let tiersFrom: String?
}
struct AdminTeachers: Decodable { let teachers: [AdminTeacher]; let tiers: [TeacherPayTier]; let today: String }
struct AdminCatalogEntry: Decodable, Identifiable {
    let id: String
    let name: String
    let uses: Int
    let cents: Int
}
struct AdminCatalogs: Decodable { let categories: [AdminCatalogEntry]; let accounts: [AdminCatalogEntry] }

struct AdminManagementView: View {
    @State private var teachers: [AdminTeacher] = []
    @State private var defaultTiers: [TeacherPayTier] = []
    @State private var today = ""
    @State private var catalogs: AdminCatalogs?
    @State private var loaded = false
    @State private var error: String?
    @State private var search = ""
    var body: some View {
        List {
            if let error { Section { Text(error).foregroundStyle(Color.danger); Button("Reintentar") { Task { await load() } } } }
            if !loaded { ProgressView() }
            Section { NavigationLink("Clases y convenios") { ClassCatalogManagement() } }
            Section("Maestras") {
                NavigationLink("Agregar maestra") { AdminTeacherForm(teacher: nil, defaultTiers: defaultTiers, today: today, onSaved: load) }
                ForEach(teachers.filter { matches($0.name) }) { t in
                    NavigationLink { AdminTeacherForm(teacher: t, defaultTiers: defaultTiers, today: today, onSaved: load) } label: {
                        VStack(alignment: .leading) {
                            Text(t.name)
                            Text(t.active == 1 ? "Activa" : "Inactiva").font(.caption).foregroundStyle(Color.muted)
                            if t.scheme == "per_class_tiered" {
                                Text(t.tiers == nil ? "Tabla general" : "Tabla propia · desde \(t.tiersFrom ?? "")").font(.caption).foregroundStyle(Color.muted)
                                if let tiers = t.tiers {
                                    Text(tiers.map { "\($0.minPeople) o más: \(Money.mxn($0.rateCents))" }.joined(separator: " · ")).font(.caption).foregroundStyle(Color.muted)
                                }
                            }
                        }
                    }
                }
            }
            if let catalogs {
                catalogSection("Categorías de gastos", kind: "categories", rows: catalogs.categories)
                catalogSection("Cuentas de dinero", kind: "accounts", rows: catalogs.accounts)
            }
        }
        .scrollContentBackground(.hidden).background(Color.page)
        .navigationTitle("Administrar catálogos").navigationBarTitleDisplayMode(.inline)
        .searchable(text: $search, prompt: "Buscar por nombre")
        .task { await load() }.refreshable { await load() }
    }
    private func matches(_ name: String) -> Bool { search.isEmpty || name.localizedCaseInsensitiveContains(search) }
    private func catalogSection(_ title: String, kind: String, rows: [AdminCatalogEntry]) -> some View {
        Section(title) {
            NavigationLink(kind == "categories" ? "Agregar categoría" : "Agregar cuenta") { AdminCatalogForm(kind: kind, entry: nil, onSaved: load) }
            ForEach(rows.filter { matches($0.name) }) { row in
                NavigationLink { AdminCatalogForm(kind: kind, entry: row, onSaved: load) } label: {
                    VStack(alignment: .leading) {
                        Text(row.name)
                        Text("\(row.uses) movimientos · \(Money.mxn(row.cents))").font(.caption).foregroundStyle(Color.muted)
                    }
                }
            }
        }
    }
    private func load() async {
        do {
            async let t = API.shared.get("/admin/finance/teachers", as: AdminTeachers.self)
            async let c = API.shared.get("/admin/finance/catalogs", as: AdminCatalogs.self)
            let result = try await (t, c)
            teachers = result.0.teachers; defaultTiers = result.0.tiers; today = result.0.today; catalogs = result.1; error = nil; loaded = true
        } catch { self.error = error.localizedDescription }
    }
}

private struct AdminTeacherChange: Encodable {
    let name: String
    let scheme: String
    let rateCents: Int?
    let active: Bool
    let tiers: [TeacherPayTier]?
    let tiersFrom: String
    enum CodingKeys: String, CodingKey { case name, scheme, rateCents, active, tiers, tiersFrom }
    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(name, forKey: .name); try c.encode(scheme, forKey: .scheme)
        try c.encode(rateCents, forKey: .rateCents); try c.encode(active, forKey: .active)
        if scheme == "per_class_tiered" {
            try c.encode(tiers, forKey: .tiers); try c.encode(tiersFrom, forKey: .tiersFrom)
        }
    }
}
private struct EditablePayTier: Identifiable {
    let id = UUID()
    var people: String
    var amount: String
}
private enum PayRuleDay {
    static var formatter: DateFormatter {
        let f = DateFormatter(); f.locale = Locale(identifier: "en_US_POSIX"); f.timeZone = TimeZone(identifier: "America/Mexico_City"); f.dateFormat = "yyyy-MM-dd"; return f
    }
}
struct AdminTeacherForm: View {
    let teacher: AdminTeacher?
    let onSaved: () async -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var name: String
    @State private var scheme: String
    @State private var rate: String
    @State private var active: Bool
    @State private var personal: Bool
    @State private var payTiers: [EditablePayTier]
    @State private var startsOn: Date
    @State private var confirmDelete = false
    @State private var busy = false
    @State private var error: String?
    init(teacher: AdminTeacher?, defaultTiers: [TeacherPayTier], today: String, onSaved: @escaping () async -> Void) {
        self.teacher = teacher; self.onSaved = onSaved
        _name = State(initialValue: teacher?.name ?? "")
        _scheme = State(initialValue: teacher?.scheme ?? "per_class_tiered")
        _rate = State(initialValue: teacher?.rateCents.map { String(Double($0) / 100) } ?? "")
        _active = State(initialValue: teacher?.active != 0)
        _personal = State(initialValue: teacher?.tiers != nil)
        _payTiers = State(initialValue: (teacher?.tiers ?? defaultTiers).map { EditablePayTier(people: String($0.minPeople), amount: String(Double($0.rateCents) / 100)) })
        _startsOn = State(initialValue: PayRuleDay.formatter.date(from: teacher?.tiersFrom ?? today) ?? Date())
    }
    var body: some View {
        Form {
            Section("Nombre") { TextField("Nombre", text: $name).textContentType(.name) }
            Section("Forma de pago") {
                Picker("Forma de pago", selection: $scheme) {
                    Text("Según asistencia").tag("per_class_tiered")
                    Text("Por clase").tag("per_class_flat")
                    Text("Por semana").tag("weekly_fixed")
                }
                if scheme == "per_class_tiered" {
                    Toggle("Tabla propia de esta maestra", isOn: $personal)
                    DatePicker("Vigente desde", selection: $startsOn, displayedComponents: .date)
                        .environment(\.timeZone, TimeZone(identifier: "America/Mexico_City")!)
                    if personal {
                        Text("Cada renglón indica el mínimo de asistentes y cuánto paga la clase desde esa cantidad. Incluye siempre el caso de 0 asistentes.").font(.caption).foregroundStyle(Color.muted)
                        ForEach($payTiers) { $tier in
                            VStack(alignment: .leading) {
                                TextField("Desde cuántas personas", text: $tier.people).keyboardType(.numberPad)
                                TextField("Pago por clase ($)", text: $tier.amount).keyboardType(.decimalPad)
                                Button("Quitar rango", role: .destructive) { payTiers.removeAll { $0.id == tier.id } }
                            }
                        }
                        Button("Agregar rango") { payTiers.append(EditablePayTier(people: "", amount: "")) }.disabled(payTiers.count >= 10)
                    } else { Text("Usa la tabla general del estudio desde la fecha elegida.").font(.caption).foregroundStyle(Color.muted) }
                }
                if scheme != "per_class_tiered" { TextField(scheme == "weekly_fixed" ? "Sueldo por semana" : "Pago por clase", text: $rate).keyboardType(.decimalPad) }
                Text("La tarifa por asistencia recalcula las clases desde la fecha indicada. Los pagos realizados y los importes manuales se conservan.").font(.caption).foregroundStyle(Color.muted)
                if scheme == "per_class_flat" { Text("Una tarifa de $0 registra clases sin cobrar.").font(.caption).foregroundStyle(Color.muted) }
            }
            if teacher != nil { Section { Toggle("Activa", isOn: $active); Text("Desactivar conserva el historial y retira el acceso de maestra.").font(.caption).foregroundStyle(Color.muted) } }
            if let error { Text(error).foregroundStyle(Color.danger) }
            Button(busy ? "Guardando…" : "Guardar cambios") { Task { await save() } }.disabled(busy)
            if teacher != nil {
                Section {
                    Text("Solo se puede eliminar si no tiene clases, pagos, horarios ni accesos vinculados. Si tiene historial, desactívala.").font(.caption).foregroundStyle(Color.muted)
                    Button("Eliminar maestra", role: .destructive) { confirmDelete = true }
                }
            }
        }
        .disabled(busy).scrollContentBackground(.hidden).background(Color.page)
        .navigationTitle(teacher == nil ? "Agregar maestra" : "Editar maestra").navigationBarTitleDisplayMode(.inline)
        .navigationBarBackButtonHidden(busy)
        .alert("¿Eliminar a \(teacher?.name ?? "")?", isPresented: $confirmDelete) {
            Button("Cancelar", role: .cancel) { }
            Button("Eliminar", role: .destructive) { Task { await remove() } }
        } message: { Text("Esta acción no se puede deshacer.") }
    }
    private func remove() async {
        guard let teacher, !busy else { return }; busy = true; error = nil
        do {
            let _ = try await API.shared.delete("/admin/finance/teachers/\(teacher.id)")
            await onSaved(); dismiss()
        } catch { self.error = error.localizedDescription }
        busy = false
    }
    private func save() async {
        guard !busy else { return }
        guard !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, name.count <= 40 else { error = "Escribe un nombre de hasta 40 caracteres."; return }
        let cleanRate = rate.replacingOccurrences(of: ",", with: "").replacingOccurrences(of: "$", with: "").trimmingCharacters(in: .whitespaces)
        let value = Double(cleanRate)
        let cents: Int? = scheme == "per_class_tiered" ? nil : value.flatMap { $0.isFinite && $0 >= 0 && $0 <= 1_000_000 ? Int(($0 * 100).rounded()) : nil }
        if scheme != "per_class_tiered" && (cents == nil || cents! < (scheme == "weekly_fixed" ? 1 : 0)) { error = "Escribe una tarifa válida."; return }
        var tiers: [TeacherPayTier]? = nil
        if scheme == "per_class_tiered" && personal {
            var values: [TeacherPayTier] = []
            for row in payTiers {
                guard let people = Int(row.people), let amount = Double(row.amount.replacingOccurrences(of: ",", with: "")), people >= 0, people <= 100, amount.isFinite, amount >= 0, amount <= 1_000_000 else { error = "Revisa los rangos y sus montos."; return }
                values.append(TeacherPayTier(minPeople: people, rateCents: Int((amount * 100).rounded())))
            }
            guard values.contains(where: { $0.minPeople == 0 }), Set(values.map(\.minPeople)).count == values.count else { error = "Incluye 0 asistentes y no repitas los rangos."; return }
            tiers = values
        }
        busy = true; error = nil
        do {
            let body = AdminTeacherChange(name: name, scheme: scheme, rateCents: cents, active: active, tiers: tiers, tiersFrom: PayRuleDay.formatter.string(from: startsOn))
            if let teacher { try await API.shared.patch("/admin/finance/teachers/\(teacher.id)", body: body) }
            else { let _: API.Empty = try await API.shared.post("/admin/finance/teachers", body: body) }
            await onSaved(); dismiss()
        } catch { self.error = error.localizedDescription }
        busy = false
    }
}

struct AdminCatalogForm: View {
    let kind: String
    let entry: AdminCatalogEntry?
    let onSaved: () async -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var name: String
    @State private var busy = false
    @State private var error: String?
    init(kind: String, entry: AdminCatalogEntry?, onSaved: @escaping () async -> Void) {
        self.kind = kind; self.entry = entry; self.onSaved = onSaved
        _name = State(initialValue: entry?.name ?? "")
    }
    var body: some View {
        Form {
            Section("Nombre") { TextField("Nombre", text: $name) }
            Text("El cambio de nombre también se refleja en los movimientos anteriores. Los montos se conservan.").font(.caption).foregroundStyle(Color.muted)
            if let error { Text(error).foregroundStyle(Color.danger) }
            Button(busy ? "Guardando…" : "Guardar cambios") { Task { await save() } }.disabled(busy)
        }
        .disabled(busy).scrollContentBackground(.hidden).background(Color.page)
        .navigationTitle("\(entry == nil ? "Agregar" : "Editar") \(kind == "categories" ? "categoría" : "cuenta")").navigationBarTitleDisplayMode(.inline)
        .navigationBarBackButtonHidden(busy)
    }
    private struct Name: Encodable { let name: String }
    private func save() async {
        guard !busy else { return }; busy = true; error = nil
        do {
            if let entry { try await API.shared.patch("/admin/finance/\(kind)/\(entry.id)", body: Name(name: name)) }
            else { let _: API.Empty = try await API.shared.post("/admin/finance/\(kind)", body: Name(name: name)) }
            await onSaved(); dismiss()
        } catch { self.error = error.localizedDescription }
        busy = false
    }
}
