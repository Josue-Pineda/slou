import SwiftUI

struct ClassCatalogOption: Decodable, Identifiable {
    let id: String
    let name: String
    let active: Int
    let description: String?; let durationMinutes: Int?; let level: String?; let imageUrl: String?
}
struct ClassGroupRate: Decodable {
    let sourceId: String
    let startsOn: String
    let rateCents: Int
}
struct ClassCatalogData: Decodable {
    let today: String
    let types: [ClassCatalogOption]
    let groups: [ClassCatalogOption]
    let rates: [ClassGroupRate]
}

struct ClassCatalogManagement: View {
    @State private var data: ClassCatalogData?
    @State private var error: String?
    var body: some View {
        List {
            if let error { Text(error).foregroundStyle(Color.danger); Button("Reintentar") { Task { await load() } } }
            if let data {
                Section { NavigationLink("Condiciones de paquetes") { PackageRulesManagement() }; NavigationLink("Cupones y penalizaciones") { CommerceDraftManagement() } }
                Section { NavigationLink("Asignar tipos y grupos a las clases") { ClassScheduleAssignments() } }
                catalogSection("Grupos y convenios", kind: "groups", rows: data.groups, data: data)
                catalogSection("Tipos de clase", kind: "types", rows: data.types, data: data)
            } else { ProgressView() }
        }
        .scrollContentBackground(.hidden).background(Color.page)
        .navigationTitle("Clases y convenios").navigationBarTitleDisplayMode(.inline)
        .task { await load() }.refreshable { await load() }
    }
    private func catalogSection(_ title: String, kind: String, rows: [ClassCatalogOption], data: ClassCatalogData) -> some View {
        Section(title) {
            NavigationLink(kind == "groups" ? "Agregar convenio" : "Agregar tipo de clase") { ClassCatalogForm(kind: kind, row: nil, data: data, onSaved: load) }
            ForEach(rows) { row in
                NavigationLink { ClassCatalogForm(kind: kind, row: row, data: data, onSaved: load) } label: {
                    VStack(alignment: .leading) {
                        Text(row.name)
                        Text(row.active == 1 ? "Activo" : "Inactivo").font(.caption).foregroundStyle(Color.muted)
                        if kind == "groups", row.id != "studio" {
                            Text("\(Money.mxn(data.rates.first { $0.sourceId == row.id && $0.startsOn <= data.today }?.rateCents ?? 0)) por clase").font(.caption).foregroundStyle(Color.muted)
                        }
                    }
                }
            }
        }
    }
    private func load() async {
        do { data = try await API.shared.get("/staff/classes/catalogs", as: ClassCatalogData.self); error = nil }
        catch { self.error = error.localizedDescription }
    }
}

private struct ClassCatalogForm: View {
    let kind: String
    let row: ClassCatalogOption?
    let data: ClassCatalogData
    let onSaved: () async -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var name: String
    @State private var description: String
    @State private var duration: String
    @State private var level: String
    @State private var imageUrl: String
    @State private var active: Bool
    @State private var changeRate: Bool
    @State private var amount: String
    @State private var startsOn: Date
    @State private var busy = false
    @State private var error: String?
    init(kind: String, row: ClassCatalogOption?, data: ClassCatalogData, onSaved: @escaping () async -> Void) {
        self.kind = kind; self.row = row; self.data = data; self.onSaved = onSaved
        _name = State(initialValue: row?.name ?? "")
        _description = State(initialValue: row?.description ?? "")
        _duration = State(initialValue: row?.durationMinutes.map(String.init) ?? "")
        _level = State(initialValue: row?.level ?? "")
        _imageUrl = State(initialValue: row?.imageUrl ?? "")
        _active = State(initialValue: row?.active != 0)
        _changeRate = State(initialValue: row == nil)
        let rate = data.rates.first { $0.sourceId == row?.id && $0.startsOn <= data.today }
        _amount = State(initialValue: rate.map { MoneyInput.text($0.rateCents) } ?? "")
        _startsOn = State(initialValue: Fmt.day(data.today))
    }
    private var hasRate: Bool { kind == "groups" && row?.id != "studio" }
    var body: some View {
        Form {
            Section {
                TextField("Nombre", text: $name)
                if row?.id != "studio" && row?.id != "class-default" { Toggle("Activo", isOn: $active) }
            }
            if kind == "types" {
                Section("Ficha de clase") {
                    TextField("Descripción", text: $description, axis: .vertical)
                    TextField("Duración (minutos)", text: $duration).keyboardType(.numberPad)
                    TextField("Nivel", text: $level)
                    TextField("Imagen (URL HTTPS)", text: $imageUrl).keyboardType(.URL).textInputAutocapitalization(.never)
                }
            }
            if hasRate {
                Section("Tarifa del convenio por clase") {
                    if row != nil { Toggle("Establecer tarifa", isOn: $changeRate) }
                    if changeRate {
                        TextField("Importe en MXN", text: $amount).keyboardType(.decimalPad)
                        DatePicker("Vigente desde", selection: $startsOn, displayedComponents: .date)
                    }
                }
                Section("Historial de tarifas") {
                    ForEach(data.rates.filter { $0.sourceId == row?.id }, id: \.startsOn) { rate in
                        Button {
                            amount = MoneyInput.text(rate.rateCents)
                            startsOn = Fmt.day(rate.startsOn == "0000-01-01" ? data.today : rate.startsOn)
                            changeRate = true
                        } label: {
                            LabeledContent(rate.startsOn == "0000-01-01" ? "Tarifa inicial" : "Desde \(rate.startsOn)", value: Money.mxn(rate.rateCents))
                        }
                    }
                }
            }
            if let error { Text(error).foregroundStyle(Color.danger) }
        }
        .scrollContentBackground(.hidden).background(Color.page)
        .navigationTitle(row == nil ? "Agregar" : "Editar \(row!.name)").navigationBarTitleDisplayMode(.inline)
        .disabled(busy)
        .toolbar { ToolbarItem(placement: .confirmationAction) { Button(busy ? "Guardando…" : "Guardar") { Task { await save() } }.disabled(busy || name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty) } }
    }
    private struct Change: Encodable {
        let name: String; let active: Bool; let rateCents: Int?; let startsOn: String?; let description: String?; let durationMinutes: Int?; let level: String?; let imageUrl: String?
        enum CodingKeys: CodingKey { case name, active, rateCents, startsOn, description, durationMinutes, level, imageUrl }
        func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(name, forKey: .name); try c.encode(active, forKey: .active)
            try c.encodeIfPresent(rateCents, forKey: .rateCents); try c.encodeIfPresent(startsOn, forKey: .startsOn)
            if description != nil {
                try c.encode(description, forKey: .description); try c.encode(durationMinutes, forKey: .durationMinutes)
                try c.encode(level, forKey: .level); try c.encode(imageUrl, forKey: .imageUrl)
            }
        }
    }
    private func save() async {
        busy = true; defer { busy = false }
        do {
            let parsed = Double(amount.replacingOccurrences(of: ",", with: "").trimmingCharacters(in: .whitespacesAndNewlines))
            if hasRate && changeRate && (parsed == nil || !parsed!.isFinite || parsed! < 0 || parsed! > 1_000_000) { error = "Escribe un importe válido."; return }
            let rate = hasRate && changeRate ? MoneyInput.cents(amount) : nil
            if kind == "types" && !duration.isEmpty && (Int(duration) == nil || !(5...240).contains(Int(duration)!)) { error = "Escribe una duración de 5 a 240 minutos."; return }
            let body = Change(name: name, active: active, rateCents: rate, startsOn: hasRate && changeRate ? AgendaView.iso(startsOn) : nil, description: kind == "types" ? description : nil, durationMinutes: Int(duration), level: kind == "types" ? level : nil, imageUrl: kind == "types" ? imageUrl : nil)
            if let row { try await API.shared.patch("/admin/classes/\(kind)/\(row.id)", body: body) }
            else { try await API.shared.post("/admin/classes/\(kind)", body: body) }
            await onSaved(); dismiss()
        } catch { self.error = error.localizedDescription }
    }
}

private struct ClassScheduleData: Decodable {
    struct Slot: Decodable, Identifiable {
        let id: String
        let teacher: String
        let weekday: Int
        let time: String
        let sourceId: String?
        let classTypeId: String
        let className: String?
        let client: String?
        let startsOn: String?
        let endsOn: String?
    }
    let slots: [Slot]
    let catalogs: ClassCatalogData
}
struct ClassScheduleAssignments: View {
    @State private var data: ClassScheduleData?
    @State private var error: String?
    private let days = ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"]
    var body: some View {
        List {
            if let error { Text(error).foregroundStyle(Color.danger); Button("Reintentar") { Task { await load() } } }
            if let data {
                ForEach(1...7, id: \.self) { day in
                    Section(days[day - 1]) {
                        ForEach(data.slots.filter { $0.weekday == day }) { slot in
                            NavigationLink { ClassAssignmentForm(slot: slot, catalog: data.catalogs, onSaved: load) } label: {
                                VStack(alignment: .leading) {
                                    Text("\(Fmt.time(slot.time)) · \(slot.teacher)")
                                    Text("\(slot.className ?? "") · \(slot.client ?? data.catalogs.groups.first { $0.id == "studio" }?.name ?? "")").font(.caption).foregroundStyle(Color.muted)
                                    if let start = slot.startsOn { Text("Desde \(Fmt.long(start))").font(.caption).foregroundStyle(Color.muted) }
                                    if let end = slot.endsOn { Text("Hasta \(Fmt.long(end))").font(.caption).foregroundStyle(Color.muted) }
                                }
                            }
                        }
                    }
                }
            } else { ProgressView() }
        }
        .scrollContentBackground(.hidden).background(Color.page)
        .navigationTitle("Tipos y grupos por clase").navigationBarTitleDisplayMode(.inline)
        .task { await load() }.refreshable { await load() }
    }
    private func load() async {
        do { data = try await API.shared.get("/admin/finance/schedule", as: ClassScheduleData.self); error = nil }
        catch { self.error = error.localizedDescription }
    }
}
private struct ClassAssignmentForm: View {
    let slot: ClassScheduleData.Slot
    let catalog: ClassCatalogData
    let onSaved: () async -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var typeId: String
    @State private var sourceId: String
    @State private var busy = false
    @State private var error: String?
    init(slot: ClassScheduleData.Slot, catalog: ClassCatalogData, onSaved: @escaping () async -> Void) {
        self.slot = slot; self.catalog = catalog; self.onSaved = onSaved
        _typeId = State(initialValue: slot.classTypeId); _sourceId = State(initialValue: slot.sourceId ?? "studio")
    }
    var body: some View {
        Form {
            Section {
                Picker("Tipo de clase", selection: $typeId) {
                    ForEach(catalog.types.filter { $0.active == 1 || $0.id == slot.classTypeId }) { Text($0.name + ($0.active == 0 ? " (inactivo)" : "")).tag($0.id) }
                }
                Picker("Grupo o convenio", selection: $sourceId) {
                    ForEach(catalog.groups.filter { $0.active == 1 || $0.id == slot.sourceId }) { Text($0.name + ($0.active == 0 ? " (inactivo)" : "")).tag($0.id) }
                }
            }
            if let error { Text(error).foregroundStyle(Color.danger) }
        }
        .scrollContentBackground(.hidden).background(Color.page)
        .navigationTitle("\(Fmt.time(slot.time)) · \(slot.teacher)").navigationBarTitleDisplayMode(.inline)
        .disabled(busy)
        .toolbar { ToolbarItem(placement: .confirmationAction) { Button(busy ? "Guardando…" : "Guardar") { Task { await save() } }.disabled(busy) } }
    }
    private struct Change: Encodable {
        let classTypeId: String
        let sourceId: String?
        enum CodingKeys: CodingKey { case classTypeId, sourceId }
        func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(classTypeId, forKey: .classTypeId); try c.encode(sourceId, forKey: .sourceId)
        }
    }
    private func save() async {
        busy = true; defer { busy = false }
        do {
            try await API.shared.patch("/admin/classes/slot/\(slot.id)", body: Change(classTypeId: typeId, sourceId: sourceId == "studio" ? nil : sourceId))
            await onSaved(); dismiss()
        } catch { self.error = error.localizedDescription }
    }
}

struct PackageUseRules: Codable {
    var weekdays: [Int]?
    var startsAt: String?
    var endsAt: String?
    var dailyLimit: Int?
    var firstPurchaseOnly: Bool?
}
private struct PackageRulesData: Decodable {
    struct Pack: Decodable, Identifiable { let id: String; let name: String; let days: Int; let credits: Int?; let rules: PackageUseRules }
    let packages: [Pack]
}
struct PackageRulesManagement: View {
    @State private var data: PackageRulesData?
    @State private var error: String?
    var body: some View {
        List {
            if let error { Text(error).foregroundStyle(Color.danger); Button("Reintentar") { Task { await load() } } }
            if let data {
                ForEach(data.packages) { pack in NavigationLink(pack.name) { PackageRulesForm(id: pack.id, name: pack.name, initial: pack.rules, onSaved: load) } }
            } else { ProgressView() }
        }.navigationTitle("Condiciones de paquetes").navigationBarTitleDisplayMode(.inline)
            .scrollContentBackground(.hidden).background(Color.page).task { await load() }
    }
    private func load() async {
        do { data = try await API.shared.get("/admin/packages/rules", as: PackageRulesData.self); error = nil }
        catch { self.error = error.localizedDescription }
    }
}
private struct PackageRulesForm: View {
    let id: String
    let name: String
    let onSaved: () async -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var rules: PackageUseRules
    @State private var daily: String
    @State private var error: String?
    @State private var busy = false
    init(id: String, name: String, initial: PackageUseRules, onSaved: @escaping () async -> Void) {
        self.id = id; self.name = name; self.onSaved = onSaved
        _rules = State(initialValue: initial); _daily = State(initialValue: initial.dailyLimit.map(String.init) ?? "")
    }
    var body: some View {
        Form {
            Section("Días permitidos") {
                ForEach(Array(["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"].enumerated()), id: \.offset) { index, day in
                    Toggle(day, isOn: Binding(get: { (rules.weekdays ?? Array(1...7)).contains(index + 1) }, set: { checked in
                        var days = rules.weekdays ?? Array(1...7); days.removeAll { $0 == index + 1 }; if checked { days.append(index + 1) }; rules.weekdays = days.sorted()
                    }))
                }
            }
            Section("Horario") {
                TextField("Desde (HH:mm)", text: Binding(get: { rules.startsAt ?? "" }, set: { rules.startsAt = $0.isEmpty ? nil : $0 })).keyboardType(.numbersAndPunctuation)
                TextField("Hasta inclusive (HH:mm)", text: Binding(get: { rules.endsAt ?? "" }, set: { rules.endsAt = $0.isEmpty ? nil : $0 })).keyboardType(.numbersAndPunctuation)
            }
            Section {
                TextField("Máximo de clases al día", text: $daily).keyboardType(.numberPad)
                Toggle("Una compra inicial por clienta", isOn: Binding(get: { rules.firstPurchaseOnly ?? false }, set: { rules.firstPurchaseOnly = $0 }))
            }
            if let error { Text(error).foregroundStyle(Color.danger) }
        }.navigationTitle(name).navigationBarTitleDisplayMode(.inline).scrollContentBackground(.hidden).background(Color.page)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Guardar") { Task { await save() } }.disabled(busy) } }
    }
    private struct Change: Encodable { let rules: PackageUseRules }
    private func save() async {
        if !daily.isEmpty && (Int(daily) == nil || !(1...20).contains(Int(daily)!)) { error = "Escribe un máximo de 1 a 20 clases."; return }
        rules.dailyLimit = Int(daily); busy = true; defer { busy = false }
        do { try await API.shared.patch("/admin/packages/rules/\(id)", body: Change(rules: rules)); await onSaved(); dismiss() }
        catch { self.error = error.localizedDescription }
    }
}

private struct CommerceDraft: Codable {
    struct Product: Codable, Identifiable { let id: String; let name: String }
    struct Coupon: Codable, Identifiable {
        var id: String; var code: String; var discountPercent: Int; var startsOn: String; var endsOn: String
        var productIds: [String]; var usageLimit: Int; var enabled = false
    }
    struct Penalties: Codable { var enabled = false; var lateCancelCents: Int; var noShowCents: Int; var exceptions: String }
    var coupons: [Coupon]; var penalties: Penalties; var products: [Product]
}
private struct CommerceDraftManagement: View {
    @State private var data: CommerceDraft?
    @State private var error: String?
    @State private var busy = false
    @State private var saved = false
    var body: some View {
        Form {
            Section { Text("Borradores inactivos · sin descuentos ni cargos adicionales").foregroundStyle(Color.muted) }
            if let error { Text(error).foregroundStyle(Color.danger); Button("Reintentar") { Task { await load() } } }
            if data != nil {
                Section("Importes propuestos (centavos MXN)") {
                    TextField("Cancelación tardía", value: Binding(get: { data!.penalties.lateCancelCents }, set: { data!.penalties.lateCancelCents = $0; saved = false }), format: .number).keyboardType(.numberPad)
                    TextField("Inasistencia", value: Binding(get: { data!.penalties.noShowCents }, set: { data!.penalties.noShowCents = $0; saved = false }), format: .number).keyboardType(.numberPad)
                    TextField("Excepciones propuestas", text: Binding(get: { data!.penalties.exceptions }, set: { data!.penalties.exceptions = $0; saved = false }), axis: .vertical)
                }
                ForEach(data!.coupons.indices, id: \.self) { i in
                    Section("Cupón · inactivo") {
                        TextField("Código", text: Binding(get: { data!.coupons[i].code }, set: { data!.coupons[i].code = $0.uppercased(); saved = false })).textInputAutocapitalization(.characters)
                        Stepper("Descuento: \(data!.coupons[i].discountPercent)%", value: Binding(get: { data!.coupons[i].discountPercent }, set: { data!.coupons[i].discountPercent = $0; saved = false }), in: 1...100)
                        DatePicker("Desde", selection: Binding(get: { Fmt.day(data!.coupons[i].startsOn) }, set: { data!.coupons[i].startsOn = AgendaView.iso($0); saved = false }), displayedComponents: .date)
                        DatePicker("Hasta", selection: Binding(get: { Fmt.day(data!.coupons[i].endsOn) }, set: { data!.coupons[i].endsOn = AgendaView.iso($0); saved = false }), displayedComponents: .date)
                        TextField("Límite total de usos", value: Binding(get: { data!.coupons[i].usageLimit }, set: { data!.coupons[i].usageLimit = $0; saved = false }), format: .number).keyboardType(.numberPad)
                        ForEach(data!.products) { p in
                            Toggle(p.name, isOn: Binding(get: { data!.coupons[i].productIds.contains(p.id) }, set: { on in
                                data!.coupons[i].productIds.removeAll { $0 == p.id }; if on { data!.coupons[i].productIds.append(p.id) }; saved = false
                            }))
                        }
                        Button("Eliminar borrador", role: .destructive) { data!.coupons.remove(at: i); saved = false }
                    }
                }
                Section { Button { data!.coupons.append(.init(id: UUID().uuidString, code: "", discountPercent: 10, startsOn: AgendaView.iso(.now), endsOn: AgendaView.iso(.now), productIds: [], usageLimit: 1)); saved = false } label: { Label("Agregar cupón", systemImage: "plus") } }
                if saved { Text("Borradores guardados").accessibilityAddTraits(.updatesFrequently) }
            } else { ProgressView() }
        }
        .disabled(busy).scrollContentBackground(.hidden).background(Color.page)
        .navigationTitle("Cupones y penalizaciones").navigationBarTitleDisplayMode(.inline)
        .task { await load() }
        .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Guardar") { Task { await save() } }.disabled(data == nil || busy) } }
    }
    private func load() async { do { data = try await API.shared.get("/admin/commerce", as: CommerceDraft.self); error = nil } catch { self.error = error.localizedDescription } }
    private func save() async {
        guard let data else { return }; busy = true; defer { busy = false }
        do { try await API.shared.put("/admin/commerce", body: data); saved = true; error = nil } catch { self.error = error.localizedDescription }
    }
}
