import SwiftUI

// The app for reception and admins: the counter work, native. Agenda (classes,
// beds and arrivals) and Nueva venta for everyone. Reception also has Directorio.
// Admins get Inicio, Nómina and Finanzas, with Directorio available from Inicio. Imports
// and the rest of the admin stay on the web, in the account menu.

@MainActor
final class StaffModel: ObservableObject {
    @Published var tab = "agenda"
    @Published var saleMember: Member?
    @Published var products: [Product] = []

    func loadProducts() async {
        if let list = try? await API.shared.get("/staff/products", as: ProductList.self) { products = list.products.filter(\.active) }
    }

    func sell(to member: Member) {
        saleMember = member
        tab = "venta"
    }
}

struct StaffTabs: View {
    @EnvironmentObject var model: AppModel
    @StateObject private var staff = StaffModel()
    @State private var opened = false
    private var isAdmin: Bool { model.me?.user.role == "admin" }

    var body: some View {
        TabView(selection: $staff.tab) {
            if isAdmin { SummaryView().tabItem { Label("Inicio", systemImage: "chart.bar") }.tag("resumen") }
            AgendaView().tabItem { Label { Text("Agenda") } icon: { Image(uiImage: PilatesSymbol.booking.image).renderingMode(.template) } }.tag("agenda")
            if isAdmin { PayrollView().tabItem { Label("Nómina", systemImage: "banknote") }.tag("nomina") }
            NewSaleView().tabItem { Label("Nueva venta", systemImage: "cart") }.tag("venta")
            if isAdmin {
                StatsView().tabItem { Label("Finanzas", systemImage: "chart.pie") }.tag("estadisticas")
            } else {
                ClientsView().tabItem { Label("Directorio", systemImage: "person.2") }.tag("clientas")
            }
        }
        .environmentObject(staff)
        .onAppear {
            guard !opened else { return }
            opened = true
            if isAdmin { staff.tab = "resumen" }
            #if DEBUG
            if let t = ProcessInfo.processInfo.environment["SLOU_TAB"] { staff.tab = t }
            #endif
        }
    }
}

// The account menu every staff screen carries: the web admin and signing out.
struct StaffAccountMenu: ViewModifier {
    let title: String
    @EnvironmentObject var model: AppModel
    func body(content: Content) -> some View {
        content.screenHeading(title).toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Menu {
                    Text(model.me?.user.name ?? model.me?.user.email ?? "")
                    if FaceID.available {
                        Button(FaceID.saved ? "Quitar Face ID" : "Entrar con Face ID la próxima vez") {
                            Task { if FaceID.saved { try? await FaceID.forget() } else { try? await FaceID.enroll() } }
                        }
                    }
                    NavigationLink("Kiosco de check-in") { KioskSetupView() }
                    Link("Abrir la administración web", destination: APIConfig.base.appending(path: model.me?.user.role == "admin" ? "admin" : "staff"))
                    Button("Cerrar sesión", role: .destructive) { Task { await model.signOut() } }
                } label: { Image(systemName: "person.crop.circle") }
            }
        }
    }
}
extension View { func staffAccountMenu(_ title: String) -> some View { modifier(StaffAccountMenu(title: title)) } }

// MARK: - Una clase

// Who is in one class, to manage it from the phone: book someone, move her to
// mark arrivals and no-shows, take her off, then record the class.
struct RosterView: View {
    let date: String
    let time: String
    @State private var firstOnly = false
    @State private var roster: Roster?
    @State private var slot: DayClasses.Slot?
    @State private var people = 0
    @State private var recordedPeople: Int?
    @State private var adding = false
    @State private var message: String?
    @State private var failed = false

    private var rows: [Roster.Row] { (roster?.bookings ?? []).sorted { ($0.status == "waitlist" ? 1 : 0, $0.bed ?? 99, $0.name) < ($1.status == "waitlist" ? 1 : 0, $1.bed ?? 99, $1.name) } }
    private var beds: Int { roster?.beds ?? 6 }
    private var taken: Set<Int> { Set(rows.filter { $0.status != "waitlist" }.compactMap(\.bed)) }

    var body: some View {
        List {
            if let slot, slot.cancelled != 1 {
                Section("Registrar la clase") {
                    if let n = recordedPeople ?? (slot.recorded ? slot.people : nil) {
                        Label("Registrada con \(Plural.people(n)).", systemImage: "checkmark.seal.fill").foregroundStyle(Color.ok)
                    } else {
                        Stepper("Personas: \(people)", value: $people, in: 0...30)
                        Button("Registrar clase") { Task { await record(slot) } }.font(.headline)
                    }
                }
            }
            Section {
                if roster != nil && rows.isEmpty { Text("Nadie ha reservado esta clase.").foregroundStyle(Color.muted) }
                Toggle("Primera visita", isOn: $firstOnly)
                ForEach(rows.filter { !firstOnly || $0.firstVisit == 1 }) { r in row(r) }
            } header: {
                Text("\(roster?.class.teacher ?? "") · \(rows.filter { $0.status != "waitlist" }.count) de \(beds) lugares reservados")
            }

            if let message { Text(message).foregroundStyle(failed ? Color.danger : Color.ok) }
        }
        .scrollContentBackground(.hidden).background(Color.page)
        .navigationTitle("\(roster?.class.name ?? "Clase") · \(Fmt.time(time))")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) { Button { adding = true } label: { Label("Reservar", systemImage: "plus") } }
        }
        .onChange(of: adding) { message = nil }
        .sheet(isPresented: $adding) {
            NavigationStack { AddBookingSheet(date: date, time: time, taken: taken, beds: beds) { await load() } }
        }
        .refreshable { await load() }
        .task { await load() }
    }

    @ViewBuilder private func row(_ r: Roster.Row) -> some View {
        let p = Platform.of(r.via ?? "package")
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: r.status == "waitlist" ? "clock" : "person")
                .font(.headline.monospacedDigit()).foregroundStyle(.white)
                .frame(width: 32, height: 32).background(p.color, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 6) {
                    Text(r.name).font(.headline).foregroundStyle(Color.ink)
                    if let tag = r.milestoneTag, !tag.isEmpty {
                        Text(tag).font(.caption2.weight(.semibold))
                            .foregroundStyle(Color.warnText)
                            .padding(.horizontal, 8).padding(.vertical, 3)
                            .background(Color.warnBg, in: Capsule())
                    }
                }
                if r.milestoneTag == nil && r.firstVisit == 1 { Text("Primera visita").font(.caption).foregroundStyle(Color.muted) }
                Text([Platform.label(via: r.via ?? "package", platform: r.platform), r.packageName, r.source == "fitune" ? "reservó en Fitune" : nil].compactMap { $0 }.joined(separator: " · "))
                    .font(.caption).foregroundStyle(Color.muted)
                if let c = r.platformCap {
                    Label("\(c.platform) \(c.visits)/\(c.cap) este mes · ofrécele un paquete", systemImage: "tag")
                        .font(.caption.weight(.semibold)).foregroundStyle(Color.warnText)
                }
                if let h = r.healthNotes, !h.isEmpty { Label(h, systemImage: "cross.case").font(.caption).foregroundStyle(Color.danger) }
            }
            Spacer()
            if r.status == "booked" {
                Button { Task { await act(r, "checkin") } } label: {
                    Label("Llegó", systemImage: "checkmark").font(.caption.weight(.semibold))
                        .padding(.horizontal, 12).frame(minHeight: 44)
                        .background(Color.practice, in: Capsule()).foregroundStyle(Color.ok)
                }.buttonStyle(.borderless).accessibilityLabel("Llegó: \(r.name)")
            } else {
                Text(BookingStatus.label[r.status] ?? r.status).font(.caption.weight(.semibold))
                    .foregroundStyle(r.status == "attended" ? Color.ok : r.status == "no_show" ? Color.danger : Color.muted)
            }
        }
        .listRowBackground(Color.surface)
        .swipeActions(edge: .leading) {
            if r.status == "booked" { Button("Llegó") { Task { await act(r, "checkin") } }.tint(Color.ok) }
        }
        .swipeActions(edge: .trailing) {
            if r.status == "booked" || r.status == "waitlist" { Button("Quitar", role: .destructive) { Task { await act(r, "cancel") } }.tint(Color.danger) }
            if r.status == "booked" { Button("No llegó") { Task { await act(r, "noshow") } }.tint(Color.muted) }
        }

    }

    private func load() async {
        do {
            async let r = API.shared.get("/staff/bookings/roster?date=\(date)&time=\(time)", as: Roster.self)
            async let d = API.shared.get("/staff/classes/day?date=\(date)", as: DayClasses.self)
            roster = try await r
            slot = (try? await d)?.slots.first { $0.time == time }
            if recordedPeople == nil { people = rows.filter { $0.status == "attended" || $0.status == "booked" }.count }
        } catch { message = error.localizedDescription; failed = true }
    }

    private func act(_ r: Roster.Row, _ action: String) async {
        do {
            try await API.shared.post("/staff/bookings/\(r.id)/\(action)", body: [String: String]())
            UIImpactFeedbackGenerator(style: .light).impactOccurred()
            message = nil
            await load()
        } catch { message = error.localizedDescription; failed = true }
    }

    private struct RecordBody: Encodable { let scheduleId: String?; let planId: String?; let teacherId: String?; let date: String; let people: Int }

    private func record(_ slot: DayClasses.Slot) async {
        do {
            try await API.shared.post("/staff/classes", body: RecordBody(scheduleId: slot.slotId, planId: slot.slotId == nil ? slot.planId : nil, teacherId: slot.teacherId, date: date, people: people))
            recordedPeople = people
            message = "Clase registrada."
            failed = false
        } catch { message = error.localizedDescription; failed = true }
    }
}

// MARK: - Venta

struct NewSaleView: View {
    @EnvironmentObject var staff: StaffModel
    @State private var cart: [String: Int] = [:]
    @State private var pay = "card"
    @State private var busy = false
    @State private var saleId = UUID().uuidString.lowercased()
    @State private var receipt: String?
    @State private var error: String?
    @State private var searching = false

    private static let sectionName = ["merch": "Tienda", "other": "Otros"]
    private var sections: [(String, [Product])] {
        Dictionary(grouping: staff.products) { $0.group ?? Self.sectionName[$0.category] ?? $0.category.capitalized }
            .map { ($0.key, $0.value.sorted { $0.name < $1.name }) }
            .sorted { $0.0 < $1.0 }
    }
    private var total: Int { staff.products.reduce(0) { $0 + (cart[$1.id] ?? 0) * $1.priceCents } }

    var body: some View {
        NavigationStack {
            List {
                if let receipt { Section { Label(receipt, systemImage: "checkmark.circle.fill").foregroundStyle(Color.ok).transition(.opacity) } }
                Section("Clienta") {
                    if let m = staff.saleMember {
                        HStack {
                            Text(m.displayName).font(.headline)
                            Spacer()
                            Button("Quitar") { staff.saleMember = nil }.font(.subheadline)
                        }
                    } else {
                        Text("Venta en Front Desk, sin clienta.").foregroundStyle(Color.muted)
                        Button("Buscar a la clienta") { searching = true }
                    }
                }
                ForEach(sections, id: \.0) { name, products in
                    Section(name) {
                        ForEach(products) { p in ProductLine(product: p, qty: Binding(get: { cart[p.id] ?? 0 }, set: { cart[p.id] = $0 == 0 ? nil : $0 })) }
                    }
                }
                Section {
                    LabeledContent("Total") { Text(Money.mxn(total)).contentTransition(.numericText(value: Double(total))) }.font(.headline)
                        .animation(Motion.snappy, value: total)
                    if total > 0 {
                        VStack(alignment: .leading, spacing: 8) {
                            Text("Forma de pago").font(Font.tag).foregroundStyle(Color.muted)
                            PillSwitch(selection: $pay, options: [("card", "Tarjeta"), ("cash", "Efectivo")], label: "Forma de pago")
                        }
                    }
                    Button(busy ? "Cobrando…" : "Cobrar \(Money.mxn(total))") { Task { await charge() } }
                        .font(.headline)
                        .disabled(busy || cart.isEmpty)
                }
                if let error { Section { Text(error).foregroundStyle(Color.danger) } }
            }
            .scrollContentBackground(.hidden).background(Color.page)
            .tabContentStart()
            .staffAccountMenu("Nueva venta")
            // Picking her in the search comes back to the sale.
            .navigationDestination(isPresented: $searching) {
                ClientSearchList { m in staff.saleMember = m; searching = false }
                    .navigationTitle("Elegir clienta").navigationBarTitleDisplayMode(.inline)
            }
            .task { if staff.products.isEmpty { await staff.loadProducts() } }
            .refreshable { await staff.loadProducts() }
        }
    }

    private struct SaleBody: Encodable {
        struct Item: Encodable { let productId: String; let qty: Int }
        let saleId: String; let customerPublicId: String?; let items: [Item]; let paymentMethod: String?
    }

    private func charge() async {
        busy = true; error = nil; receipt = nil
        do {
            let body = SaleBody(saleId: saleId, customerPublicId: staff.saleMember?.publicId, items: cart.map { .init(productId: $0.key, qty: $0.value) }, paymentMethod: total > 0 ? pay : nil)
            let r = try await API.shared.post("/staff/sales", body: body, as: SaleResult.self)
            let method = ["card": "Tarjeta", "cash": "Efectivo", "free": "Gratis"][r.sale.paymentMethod] ?? r.sale.paymentMethod
            UINotificationFeedbackGenerator().notificationOccurred(.success)
            withAnimation(Motion.snappy) {
                receipt = "Venta registrada: \(Money.mxn(r.sale.totalCents)) · \(method)."
                if let m = r.member { staff.saleMember = m }
                cart = [:]
            }
            saleId = UUID().uuidString.lowercased()
            await staff.loadProducts() // stock badges
        } catch { self.error = error.localizedDescription }
        busy = false
    }
}

struct ProductLine: View {
    let product: Product
    @Binding var qty: Int
    var body: some View {
        HStack {
            VStack(alignment: .leading, spacing: 2) {
                Text(product.name).foregroundStyle(Color.ink)
                HStack(spacing: 6) {
                    Text(Money.mxn(product.priceCents))
                    if product.trackStock, let s = product.stock { Text("· \(s) en existencia") }
                }
                .font(.caption).foregroundStyle(Color.muted)
            }
            Spacer()
            if qty > 0 {
                Button { withAnimation(Motion.snappy) { qty -= 1 } } label: { Image(systemName: "minus.circle") }.buttonStyle(Pressable())
                    .transition(.scale.combined(with: .opacity))
                Text("\(qty)").font(.headline.monospacedDigit()).frame(minWidth: 22)
                    .contentTransition(.numericText(value: Double(qty)))
                    .transition(.opacity)
            }
            Button { withAnimation(Motion.snappy) { qty += 1 } } label: { Image(systemName: "plus.circle.fill") }.buttonStyle(Pressable())
                .sensoryFeedback(.increase, trigger: qty)
                .disabled(product.trackStock && (product.stock ?? 0) <= qty)
        }
        .font(.title3)
        .foregroundStyle(Color.ink)
    }
}

// MARK: - Clientas

struct ClientsView: View {
    var body: some View {
        NavigationStack {
            ClientSearchList()
                .staffAccountMenu("Directorio")
        }
    }
}

/// Search by name, email or phone. With `onPick`, tapping her picks her (Venta);
/// without it, it opens her profile.
struct ClientSearchList: View {
    var onPick: ((Member) -> Void)? = nil
    @State private var query = ""
    @State private var results: [Member] = []
    @State private var searched = false

    var body: some View {
            List(results) { m in
                Group {
                    if let onPick {
                        Button { onPick(m) } label: { label(m) }
                    } else {
                        NavigationLink { ClientDetail(member: m) } label: { label(m) }
                    }
                }
                .listRowBackground(Color.surface)
            }
            .scrollContentBackground(.hidden).background(Color.page)
            .overlay {
                if results.isEmpty {
                    Text(query.count < 2 ? "Escribe al menos 2 letras del nombre, correo o teléfono." : searched ? "Nadie coincide con “\(query)”." : "")
                        .foregroundStyle(Color.muted).multilineTextAlignment(.center).padding(32)
                }
            }
            .tabContentStart()
            .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Nombre, correo o teléfono")
            .task(id: query) {
                guard query.count >= 2 else { results = []; searched = false; return }
                try? await Task.sleep(for: .milliseconds(300)) // wait for her to stop typing
                guard !Task.isCancelled else { return }
                let q = query.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? ""
                results = (try? await API.shared.get("/staff/search?q=\(q)", as: MemberList.self).members) ?? []
                searched = true
            }
    }

    private func label(_ m: Member) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(m.displayName).font(.headline).foregroundStyle(Color.ink)
            Text([m.email, m.phoneLast4.map { "···\($0)" }].compactMap { $0 }.joined(separator: " · ")).font(.caption).foregroundStyle(Color.muted)
        }
    }
}

// One client: card, packages, classes, purchases and selling to her.
struct ClientDetail: View {
    @EnvironmentObject var staff: StaffModel
    let member: Member
    @State private var profile: Profile?
    @State private var editing = false
    @State private var saved: String?
    @State private var error: String?

    var body: some View {
        List {
            Section {
                VStack(alignment: .leading, spacing: 8) {
                    Text(saved ?? member.displayName).font(.title3.weight(.bold)).foregroundStyle(Color.ink)
                    Text([member.email, member.phoneLast4.map { "Tel. ···\($0)" }].compactMap { $0 }.joined(separator: " · ")).font(.subheadline).foregroundStyle(Color.muted)
                }
                .padding(.vertical, 4)
                Button("Nueva venta") { staff.sell(to: member) }
                if profile != nil { Button("Editar sus datos") { editing = true } }
            }
            if let p = profile {
                Section("Paquetes") {
                    let active = p.packages.filter { $0.state == "active" }
                    if active.isEmpty { Text("Sin paquete vigente.").foregroundStyle(Color.muted) }
                    ForEach(active) { k in
                        LabeledContent(k.name, value: k.left.map { "\($0) de \(k.credits ?? $0)" } ?? "Ilimitado")
                    }
                }
                Section("Clases") {
                    LabeledContent("Asistencias", value: "\(p.totals.attended)")
                    LabeledContent("Últimos 30 días", value: "\(p.totals.last30)")
                    LabeledContent("No llegó", value: "\(p.totals.noShow)")
                    ForEach((p.bookings ?? []).filter { $0.status == "booked" }) { b in
                        Text("Reservada: \(Fmt.long(b.date)) · \(Fmt.time(b.time))").foregroundStyle(Color.bodyText)
                    }
                }
                if let h = p.healthNotes, !h.isEmpty { Section("Salud") { Text(h) } }
                Section("Compras (\(Money.mxn(p.totals.spentCents)) en total)") {
                    if p.sales.isEmpty { Text("Sin compras.").foregroundStyle(Color.muted) }
                    ForEach(p.sales.prefix(8)) { s in
                        LabeledContent { Text(Money.mxn(s.totalCents)) } label: {
                            Text(s.items)
                            Text(String(s.createdAt.prefix(10))).font(.caption).foregroundStyle(Color.muted)
                        }
                    }
                }
            }
            if let error { Text(error).foregroundStyle(Color.danger) }
        }
        .scrollContentBackground(.hidden).background(Color.page)
        .navigationTitle("Clienta")
        .navigationBarTitleDisplayMode(.inline)
        .task { await load() }
        .sheet(isPresented: $editing) {
            if let p = profile {
                NavigationStack { ClientEditSheet(id: member.id, profile: p) { name in saved = name; await load() } }
            }
        }
    }

    private func load() async {
        do { profile = try await API.shared.get("/staff/customers/\(member.id)/profile", as: Profile.self) }
        catch { self.error = error.localizedDescription }
    }

}

/// Her name, phone, email and marketing consent: the same PATCH the web uses,
/// so the change is in the database and on the web right away.
struct ClientEditSheet: View {
    let id: String
    let onSaved: (String) async -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var firstName: String
    @State private var lastName: String
    @State private var phone: String
    @State private var email: String
    @State private var optIn: Bool
    @State private var busy = false
    @State private var error: String?

    init(id: String, profile: Profile, onSaved: @escaping (String) async -> Void) {
        self.id = id; self.onSaved = onSaved
        _firstName = State(initialValue: profile.firstName ?? "")
        _lastName = State(initialValue: profile.lastName ?? "")
        _phone = State(initialValue: profile.phone ?? "")
        _email = State(initialValue: profile.email ?? "")
        _optIn = State(initialValue: profile.marketingOptIn == 1)
    }

    var body: some View {
        Form {
            Section("Nombre") {
                TextField("Nombre", text: $firstName).textContentType(.givenName)
                TextField("Apellido", text: $lastName).textContentType(.familyName)
            }
            Section("Contacto") {
                TextField("Celular (10 dígitos)", text: $phone).keyboardType(.phonePad).textContentType(.telephoneNumber)
                TextField("Correo", text: $email).keyboardType(.emailAddress).textInputAutocapitalization(.never).autocorrectionDisabled()
                Toggle("Acepta promociones", isOn: $optIn).tint(Color.ink)
            }
            if let error { Text(error).foregroundStyle(Color.danger) }
        }
        .scrollContentBackground(.hidden).background(Color.page)
        .navigationTitle("Editar clienta").navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) { Button("Cancelar") { dismiss() } }
            ToolbarItem(placement: .confirmationAction) {
                Button(busy ? "Guardando…" : "Guardar") { Task { await save() } }
                    .disabled(busy || firstName.trimmed.isEmpty || lastName.trimmed.isEmpty || phone.trimmed.isEmpty || email.trimmed.isEmpty)
            }
        }
    }

    private struct Payload: Encodable { let firstName: String; let lastName: String; let phone: String; let email: String; let marketingOptIn: Bool }

    private func save() async {
        busy = true; error = nil
        defer { busy = false }
        do {
            try await API.shared.patch("/staff/customers/\(id)", body: Payload(firstName: firstName.trimmed, lastName: lastName.trimmed, phone: phone.trimmed, email: email.trimmed, marketingOptIn: optIn))
            UINotificationFeedbackGenerator().notificationOccurred(.success)
            await onSaved("\(firstName.trimmed) \(lastName.trimmed)")
            dismiss()
        } catch { self.error = error.localizedDescription }
    }
}

// MARK: - Resumen (admins)

struct SummaryView: View {
    @EnvironmentObject var staff: StaffModel
    @Environment(\.openURL) private var openURL
    @State private var home: StaffHome?
    @State private var reports = 0
    @State private var clients = false
    @State private var error: String?

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    if let h = home {
                        HStack(spacing: 10) {
                            Image(systemName: "sun.max").font(.title3).foregroundStyle(Color.ok)
                            Text(Fmt.long(AgendaView.iso(.now))).font(.subheadline.weight(.medium)).foregroundStyle(Color.muted)
                            Spacer(minLength: 0)
                        }
                        alerts(h)
                        SectionTitle("Hoy")
                        HStack(spacing: 12) {
                            Link(destination: APIConfig.base.appending(path: "staff/hoy")) { MetricTile(label: "Tickets del día", value: Money.mxn(h.sales.cents), note: h.sales.sales == 1 ? "1 ticket" : "\(h.sales.sales) tickets", dark: true) }.buttonStyle(.plain)
                            Button { staff.tab = "agenda" } label: { MetricTile(label: "Clases registradas", value: "\(h.classes.recorded)/\(h.classes.scheduled)",
                                       note: h.classes.recorded < h.classes.scheduled ? "faltan \(h.classes.scheduled - h.classes.recorded)" : "todas al día", index: 1) }.buttonStyle(.plain)
                        }
                        if let f = h.finance {
                            SectionTitle("El mes")
                            LazyVGrid(columns: [GridItem(.flexible(), spacing: 12), GridItem(.flexible())], spacing: 12) {
                                MetricTile(label: "Resultado", value: Money.mxn(f.result), dark: true)
                                MetricTile(label: "Ingresos", value: Money.mxn(f.income), index: 1)
                                MetricTile(label: "Gastos", value: Money.mxn(f.expenses), index: 2)
                                if f.owed > 0 { Button { staff.tab = "nomina" } label: { MetricTile(label: "Por pagar a maestras", value: Money.mxn(f.owed), warn: true, index: 3) }.buttonStyle(.plain) }
                            }
                            .onTapGesture { staff.tab = "estadisticas" }
                        }
                        if let i = h.insights { HomeInsightsSection(insights: i) { clients = true } }
                    } else if error == nil {
                        SkeletonList(rows: 3).padding(.horizontal, -16)
                    }
                    SectionTitle("Atajos")
                    VStack(spacing: 0) {
                        NavigationLink { ClientSearchList().navigationTitle("Directorio") } label: { RowLabel(text: "Directorio", icon: "person.2") }
                        Divider().padding(.leading, 52)
                        NavigationLink { AdminManagementView() } label: { RowLabel(text: "Administrar catálogos", icon: "slider.horizontal.3") }
                        Divider().padding(.leading, 52)
                        NavigationLink { ProductsAdminView() } label: { RowLabel(text: "Productos y paquetes", icon: "tag") }
                    }
                    .background(Color.surface, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
                    SectionTitle("Comunidad")
                    VStack(spacing: 0) {
                        NavigationLink { CommunityView(staff: true) } label: { RowLabel(text: "Publicaciones", icon: "bubble.left.and.bubble.right") }
                        Divider().padding(.leading, 52)
                        NavigationLink { ReportsView() } label: {
                            RowLabel(text: reports > 0 ? "Reportes de publicaciones (\(reports))" : "Reportes de publicaciones", icon: "flag", tint: reports > 0 ? .danger : .ink)
                        }
                    }
                    .background(Color.surface, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
                    Link(destination: APIConfig.base.appending(path: "admin")) {
                        RowLabel(text: "Finanzas y catálogo en la web", icon: "safari")
                            .background(Color.surface, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
                    }
                    if let error { Text(error).foregroundStyle(Color.danger) }
                }
                .padding(.horizontal, 16).padding(.bottom, 24)
            }
            .background(Color.page)
            .staffAccountMenu("Inicio")
            .navigationDestination(isPresented: $clients) { ClientSearchList().navigationTitle("Directorio") }
            .refreshable { await load() }
            .task { await load() }
        }
    }

    // What needs doing goes first: the urgent actions, then the numbers.
    @ViewBuilder private func alerts(_ h: StaffHome) -> some View {
        if !h.alerts.isEmpty {
            SectionTitle("Acciones urgentes · \(h.alerts.count)")
            ForEach(Array(h.alerts.enumerated()), id: \.offset) { i, a in AlertCard(alert: a) { route(a.href) }.riseIn(i) }
        } else {
            Label("Todo al día: no hay pendientes.", systemImage: "checkmark.circle")
                .font(.subheadline.weight(.semibold)).foregroundStyle(Color.ok)
                .padding(16).frame(maxWidth: .infinity, alignment: .leading)
                .background(Color.surface, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
        }
    }

    private func load() async {
        do { home = try await API.shared.get("/staff/home", as: StaffHome.self); error = nil }
        catch { self.error = error.localizedDescription }
        reports = (try? await API.shared.get("/staff/community/reports", as: ReportList.self).reports.count) ?? 0
    }

    // Alerts point at web pages; the ones the app has go to their tab.
    private func route(_ href: String?) {
        guard let href else { return }
        if href.hasPrefix("/staff/clases") { staff.tab = "agenda" }
        else if href == "/staff" { staff.tab = "venta" }
        else if href.contains("clientas") { clients = true }
        else if let url = URL(string: href, relativeTo: APIConfig.base) { openURL(url.absoluteURL) }
    }
}

// MARK: - Shared cards (design v2)

/// A number with its label: white on the canvas, or ink when it is the one that matters.
struct MetricTile: View {
    let label: String
    let value: String
    var note: String? = nil
    var dark = false
    var warn = false
    var index = 0
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(label).font(.tag).foregroundStyle(dark ? Color.brand : warn ? Color.warnText : Color.muted)
            Text(value).font(.system(size: 28, weight: .semibold)).monospacedDigit().tracking(0)
                .foregroundStyle(dark ? Color.surface : Color.ink).lineLimit(1).minimumScaleFactor(0.6)
            if let note { Text(note).font(.caption).foregroundStyle(dark ? Color.surface.opacity(0.7) : Color.muted) }
        }
        .padding(18)
        .frame(maxWidth: .infinity, minHeight: 112, alignment: .topLeading)
        .background(dark ? Color.ink : warn ? Color.warnBg : Color.surface, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
        .accessibilityElement(children: .combine)
        .riseIn(index)
    }
}

/// One pending item from /staff/home, with its action on the right.
struct AlertCard: View {
    let alert: StaffHome.Alert
    let action: () -> Void
    private var warn: Bool { alert.tone == "warn" }
    var body: some View {
        Button(action: action) {
            HStack(alignment: .center, spacing: 12) {
                Image(systemName: warn ? "exclamationmark.circle" : "info.circle").font(.body.weight(.medium))
                    .foregroundStyle(warn ? Color.danger : Color.muted)
                Text(alert.text).font(.subheadline.weight(.medium)).foregroundStyle(warn ? Color.warnText : Color.ink)
                    .multilineTextAlignment(.leading).frame(maxWidth: .infinity, alignment: .leading)
                if let label = alert.action {
                    Text(label).font(.footnote.weight(.semibold)).foregroundStyle(Color.ink)
                        .padding(.horizontal, 12).padding(.vertical, 8)
                        .background(warn ? Color.surface : Color.passMid, in: Capsule())
                }
            }
            .padding(.horizontal, 16).padding(.vertical, 14)
            .background(warn ? Color.warnBg : Color.surface, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
        }
        .buttonStyle(.plain)
    }
}

/// A row inside a white card: icon, text and a chevron.
struct RowLabel: View {
    let text: String
    let icon: String
    var tint: Color = .ink
    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: icon).font(.body).frame(width: 24).foregroundStyle(tint)
            Text(text).font(.body.weight(.medium)).foregroundStyle(tint)
            Spacer()
            Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(Color.muted)
        }
        .padding(.horizontal, 16).frame(minHeight: 54)
        .contentShape(Rectangle())
    }
}
