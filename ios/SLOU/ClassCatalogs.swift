import SwiftUI

struct ClassCatalogOption: Decodable, Identifiable {
    let id: String
    let name: String
    let active: Int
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
    @State private var active: Bool
    @State private var changeRate: Bool
    @State private var amount: String
    @State private var startsOn: Date
    @State private var busy = false
    @State private var error: String?
    init(kind: String, row: ClassCatalogOption?, data: ClassCatalogData, onSaved: @escaping () async -> Void) {
        self.kind = kind; self.row = row; self.data = data; self.onSaved = onSaved
        _name = State(initialValue: row?.name ?? "")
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
    private struct Change: Encodable { let name: String; let active: Bool; let rateCents: Int?; let startsOn: String? }
    private func save() async {
        busy = true; defer { busy = false }
        do {
            let parsed = Double(amount.replacingOccurrences(of: ",", with: "").trimmingCharacters(in: .whitespacesAndNewlines))
            if hasRate && changeRate && (parsed == nil || !parsed!.isFinite || parsed! < 0 || parsed! > 1_000_000) { error = "Escribe un importe válido."; return }
            let rate = hasRate && changeRate ? MoneyInput.cents(amount) : nil
            let body = Change(name: name, active: active, rateCents: rate, startsOn: hasRate && changeRate ? AgendaView.iso(startsOn) : nil)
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
