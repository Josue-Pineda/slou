import SwiftUI
import VisionKit

// The app for reception and admins: the counter work, native. Escanear (QR
// for stamps and check-in), Hoy (classes and attendance), Venta, Clientas,
// and for admins a Resumen. Finance, payroll, catalog and imports stay on the
// web, one tap away in the account menu.

@MainActor
final class StaffModel: ObservableObject {
    @Published var tab = "escanear"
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
            if isAdmin { SummaryView().tabItem { Label("Resumen", systemImage: "chart.bar") }.tag("resumen") }
            ScanView().tabItem { Label("Escanear", systemImage: "qrcode.viewfinder") }.tag("escanear")
            TodayView().tabItem { Label("Hoy", systemImage: "calendar") }.tag("hoy")
            NewSaleView().tabItem { Label("Venta", systemImage: "cart") }.tag("venta")
            ClientsView().tabItem { Label("Clientas", systemImage: "person.2") }.tag("clientas")
        }
        .environmentObject(staff)
        .onAppear {
            guard !opened else { return }
            opened = true
            if isAdmin { staff.tab = "resumen" }
        }
    }
}

// The account menu every staff screen carries: the web admin and signing out.
struct StaffAccountMenu: ViewModifier {
    @EnvironmentObject var model: AppModel
    func body(content: Content) -> some View {
        content.toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Menu {
                    Text(model.me?.user.name ?? model.me?.user.email ?? "")
                    Link("Abrir la administración web", destination: APIConfig.base.appending(path: model.me?.user.role == "admin" ? "admin" : "staff"))
                    Button("Cerrar sesión", role: .destructive) { Task { await model.signOut() } }
                } label: { Image(systemName: "person.crop.circle") }
            }
        }
    }
}
extension View { func staffAccountMenu() -> some View { modifier(StaffAccountMenu()) } }

// MARK: - Escanear

struct ScanView: View {
    @EnvironmentObject var staff: StaffModel
    @State private var member: Member?
    @State private var error: String?
    @State private var scanKey = UUID()
    @State private var typed = ""
    private let camera = DataScannerViewController.isSupported && DataScannerViewController.isAvailable

    var body: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: 16) {
                if camera {
                    QRScanner { code in handle(code) }
                        .id(scanKey)
                        .frame(maxWidth: .infinity).frame(height: 360)
                        .clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
                    Text("Apunta a la tarjeta de la clienta (Tarjeta en su app o su pase de Wallet).")
                        .font(.subheadline).foregroundStyle(Color.muted)
                } else {
                    Panel {
                        TagText("Sin cámara")
                        Text("Aquí no hay cámara para escanear. Busca a la clienta por nombre o teléfono.").foregroundStyle(Color.bodyText)
                    }
                    #if DEBUG
                    TextField("Código de tarjeta (SLOU:…), solo en desarrollo", text: $typed).textFieldStyle(.roundedBorder)
                        .textInputAutocapitalization(.never).onSubmit { handle(typed) }
                    #endif
                }
                Button("Buscar clienta") { staff.tab = "clientas" }.buttonStyle(PrimaryButtonStyle(tint: .brand))
                if let error { Text(error).foregroundStyle(Color.danger) }
                Spacer()
            }
            .padding(16)
            .background(Color.page)
            .navigationTitle("Escanear")
            .staffAccountMenu()
            .sheet(item: $member, onDismiss: { scanKey = UUID() }) { m in
                NavigationStack { MemberSheet(member: m) }.environmentObject(staff).presentationDetents([.medium, .large])
            }
        }
    }

    private func handle(_ code: String) {
        guard code.hasPrefix("SLOU:") else { error = "Ese código no es una tarjeta SLOU."; scanKey = UUID(); return }
        Task {
            do {
                member = try await API.shared.get("/staff/member/\(code.dropFirst(5))", as: MemberEnvelope.self).member
                error = nil
                UINotificationFeedbackGenerator().notificationOccurred(.success)
            } catch { self.error = error.localizedDescription; scanKey = UUID() }
        }
    }
}

// What reception does with a scanned card: check her in, sell, or open her profile.
struct MemberSheet: View {
    @EnvironmentObject var staff: StaffModel
    @Environment(\.dismiss) private var dismiss
    let member: Member
    @State private var message: String?
    @State private var failed = false

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text(member.displayName).font(.title2.weight(.bold)).foregroundStyle(Color.ink)
            if let p = member.phoneLast4 { Text("Teléfono ···\(p)").foregroundStyle(Color.muted) }
            StampRow(card: member.card)
            Text(member.card.rewardsAvailable > 0 ? "Tiene \(member.card.rewardsAvailable) smoothie gratis." : "Le faltan \(member.card.stampsPerReward - member.card.progress) sellos para el gratis.")
                .foregroundStyle(Color.bodyText)
            Button("Registrar llegada a su clase") { Task { await checkIn() } }.buttonStyle(PrimaryButtonStyle())
            Button("Nueva venta") { staff.sell(to: member); dismiss() }.buttonStyle(PrimaryButtonStyle(tint: .brand))
            NavigationLink("Ver perfil") { ClientDetail(member: member) }.font(.body.weight(.semibold))
            if let message { Text(message).foregroundStyle(failed ? Color.danger : Color.ok) }
            Spacer()
        }
        .padding(20)
        .background(Color.page)
    }

    private func checkIn() async {
        do {
            let r = try await API.shared.post("/staff/bookings/checkin-card", body: ["publicId": member.publicId], as: CheckIn.self)
            message = "Llegó a su clase de las \(Fmt.time(r.time))\(r.bed.map { " · cama \($0)" } ?? "")."
            failed = false
            UINotificationFeedbackGenerator().notificationOccurred(.success)
        } catch {
            message = error.localizedDescription
            failed = true
        }
    }
}

// MARK: - Hoy

struct TodayView: View {
    @State private var date: String?
    @State private var day: DayClasses?
    @State private var error: String?

    var body: some View {
        NavigationStack {
            List {
                if let day {
                    Section {
                        HStack {
                            Button { shift(-1) } label: { Image(systemName: "chevron.left") }.buttonStyle(.plain)
                            Spacer()
                            Text(day.date == day.today ? "Hoy, \(Fmt.long(day.date).lowercased())" : Fmt.long(day.date)).font(.headline)
                            Spacer()
                            Button { shift(1) } label: { Image(systemName: "chevron.right") }.buttonStyle(.plain)
                        }
                        .foregroundStyle(Color.ink)
                    }
                    if day.slots.isEmpty { Text("No hay clases este día.").foregroundStyle(Color.muted) }
                    ForEach(day.slots) { s in
                        NavigationLink { RosterView(date: day.date, slot: s) } label: { SlotRow(slot: s, overdue: overdue(s, day)) }
                            .listRowBackground(Color.surface)
                    }
                }
                if let error { Text(error).foregroundStyle(Color.danger) }
            }
            .scrollContentBackground(.hidden).background(Color.page)
            .navigationTitle("Clases")
            .staffAccountMenu()
            .refreshable { await load() }
            .task(id: date) { await load() }
            .onAppear { Task { await load() } }
        }
    }

    private func load() async {
        do { day = try await API.shared.get("/staff/classes/day" + (date.map { "?date=\($0)" } ?? ""), as: DayClasses.self); error = nil }
        catch { self.error = error.localizedDescription }
    }

    private func shift(_ days: Int) {
        guard let d = day?.date else { return }
        let next = Calendar.current.date(byAdding: .day, value: days, to: Fmt.day(d)) ?? .now
        let f = DateFormatter(); f.dateFormat = "yyyy-MM-dd"; f.locale = Locale(identifier: "en_US_POSIX")
        date = f.string(from: next)
    }

    // A class of today that already started and nobody recorded yet.
    private func overdue(_ s: DayClasses.Slot, _ day: DayClasses) -> Bool {
        guard !s.recorded, s.cancelled != 1 else { return false }
        if day.date < day.today { return true }
        guard day.date == day.today else { return false }
        let f = DateFormatter(); f.dateFormat = "HH:mm"
        return s.time <= f.string(from: .now)
    }
}

struct SlotRow: View {
    let slot: DayClasses.Slot
    let overdue: Bool
    var body: some View {
        HStack(spacing: 14) {
            Text(Fmt.time(slot.time)).font(.system(.subheadline, design: .monospaced)).foregroundStyle(Color.muted).lineLimit(1).fixedSize().frame(minWidth: 74, alignment: .leading)
            VStack(alignment: .leading, spacing: 2) {
                Text(slot.taughtBy ?? slot.teacher ?? "Sin maestra").font(.headline).foregroundStyle(Color.ink)
                if let client = slot.client { Text(client).font(.caption.weight(.semibold)).foregroundStyle(Color.brand) }
            }
            Spacer()
            if slot.cancelled == 1 { Text("Cancelada").font(.caption).foregroundStyle(Color.muted) }
            else if slot.recorded { Text(Plural.people(slot.people ?? 0)).font(.caption.weight(.semibold)).foregroundStyle(Color.ok) }
            else if overdue { Text("Por registrar").font(.caption.weight(.semibold)).foregroundStyle(Color.danger) }
        }
        .padding(.vertical, 4)
    }
}

// Who is coming to one class: mark arrivals and no-shows, then record the class.
struct RosterView: View {
    let date: String
    let slot: DayClasses.Slot
    @State private var roster: Roster?
    @State private var people = 0
    @State private var recordedPeople: Int?
    @State private var message: String?
    @State private var failed = false

    private var rows: [Roster.Row] { (roster?.bookings ?? []).sorted { ($0.bed ?? 99, $0.name) < ($1.bed ?? 99, $1.name) } }

    var body: some View {
        List {
            Section {
                if roster != nil && rows.isEmpty { Text("Nadie ha reservado esta clase.").foregroundStyle(Color.muted) }
                ForEach(rows) { r in
                    VStack(alignment: .leading, spacing: 3) {
                        HStack {
                            Text(r.bed.map { "Cama \($0)" } ?? "Espera").font(.system(.subheadline, design: .monospaced)).foregroundStyle(Color.muted)
                            Text(r.name).font(.headline).foregroundStyle(Color.ink)
                            Spacer()
                            Text(BookingStatus.label[r.status] ?? r.status).font(.caption.weight(.semibold))
                                .foregroundStyle(r.status == "attended" ? Color.ok : r.status == "no_show" ? Color.danger : Color.muted)
                        }
                        if let p = r.packageName { Text(p).font(.caption).foregroundStyle(Color.muted) }
                        if let h = r.healthNotes, !h.isEmpty { Label(h, systemImage: "cross.case").font(.caption).foregroundStyle(Color.danger) }
                    }
                    .listRowBackground(Color.surface)
                    .swipeActions(edge: .leading) {
                        if r.status == "booked" { Button("Llegó") { Task { await act(r, "checkin") } }.tint(Color.ok) }
                    }
                    .swipeActions(edge: .trailing) {
                        if r.status == "booked" || r.status == "waitlist" {
                            Button("Quitar", role: .destructive) { Task { await act(r, "cancel") } }.tint(Color.danger)
                        }
                        if r.status == "booked" { Button("No llegó") { Task { await act(r, "noshow") } }.tint(Color.muted) }
                    }
                }
            } header: {
                Text("\(slot.taughtBy ?? slot.teacher ?? "") · desliza a la derecha: llegó; a la izquierda: no llegó o quitar")
            }

            if slot.cancelled != 1 {
                Section("Registrar la clase") {
                    if let n = recordedPeople ?? (slot.recorded ? slot.people : nil) {
                        Text("Registrada con \(Plural.people(n)).").foregroundStyle(Color.ok)
                    } else {
                        Stepper("Personas: \(people)", value: $people, in: 0...30)
                        Button("Registrar clase") { Task { await record() } }.font(.headline)
                    }
                }
            }
            if let message { Text(message).foregroundStyle(failed ? Color.danger : Color.ok) }
        }
        .scrollContentBackground(.hidden).background(Color.page)
        .navigationTitle("\(Fmt.time(slot.time))")
        .refreshable { await load() }
        .task { await load() }
    }

    private func load() async {
        do {
            roster = try await API.shared.get("/staff/bookings/roster?date=\(date)&time=\(slot.time)", as: Roster.self)
            if recordedPeople == nil { people = rows.filter { $0.status == "attended" || $0.status == "booked" }.count }
        } catch { message = error.localizedDescription; failed = true }
    }

    private func act(_ r: Roster.Row, _ action: String) async {
        do {
            try await API.shared.post("/staff/bookings/\(r.id)/\(action)", body: [String: String]())
            UIImpactFeedbackGenerator(style: .light).impactOccurred()
            await load()
        } catch { message = error.localizedDescription; failed = true }
    }

    private struct RecordBody: Encodable { let scheduleId: String?; let planId: String?; let teacherId: String?; let date: String; let people: Int }

    private func record() async {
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
    @State private var reward: Product?
    @State private var pay = "card"
    @State private var busy = false
    @State private var saleId = UUID().uuidString.lowercased()
    @State private var receipt: String?
    @State private var error: String?

    private static let sectionName = ["smoothie": "Smoothies", "merch": "Tienda", "other": "Otros"]
    private var sections: [(String, [Product])] {
        Dictionary(grouping: staff.products) { $0.group ?? Self.sectionName[$0.category] ?? $0.category.capitalized }
            .map { ($0.key, $0.value.sorted { $0.name < $1.name }) }
            .sorted { $0.0 < $1.0 }
    }
    private var total: Int { staff.products.reduce(0) { $0 + (cart[$1.id] ?? 0) * $1.priceCents } }
    private var smoothies: [Product] { staff.products.filter { $0.category == "smoothie" } }

    var body: some View {
        NavigationStack {
            List {
                if let receipt { Section { Label(receipt, systemImage: "checkmark.circle.fill").foregroundStyle(Color.ok) } }
                Section("Clienta") {
                    if let m = staff.saleMember {
                        HStack {
                            VStack(alignment: .leading) {
                                Text(m.displayName).font(.headline)
                                Text("\(m.card.progress) de \(m.card.stampsPerReward) sellos").font(.caption).foregroundStyle(Color.muted)
                            }
                            Spacer()
                            Button("Quitar") { staff.saleMember = nil; reward = nil }.font(.subheadline)
                        }
                    } else {
                        Text("Venta de mostrador, sin clienta.").foregroundStyle(Color.muted)
                        Button("Escanear su tarjeta") { staff.tab = "escanear" }
                    }
                }
                if let m = staff.saleMember, m.card.rewardsAvailable > 0 {
                    Section("Smoothie gratis (\(m.card.rewardsAvailable) disponible)") {
                        Picker("Canjear", selection: $reward) {
                            Text("No canjear").tag(Product?.none)
                            ForEach(smoothies) { p in Text(p.name).tag(Product?.some(p)) }
                        }
                    }
                }
                ForEach(sections, id: \.0) { name, products in
                    Section(name) {
                        ForEach(products) { p in ProductLine(product: p, qty: Binding(get: { cart[p.id] ?? 0 }, set: { cart[p.id] = $0 == 0 ? nil : $0 })) }
                    }
                }
                Section {
                    LabeledContent("Total", value: Money.mxn(total)).font(.headline)
                    if total > 0 {
                        Picker("Pago", selection: $pay) {
                            Text("Tarjeta").tag("card")
                            Text("Efectivo").tag("cash")
                        }
                        .pickerStyle(.segmented)
                    }
                    Button(busy ? "Cobrando…" : total == 0 && reward != nil ? "Registrar canje" : "Cobrar \(Money.mxn(total))") { Task { await charge() } }
                        .font(.headline)
                        .disabled(busy || (cart.isEmpty && reward == nil))
                }
                if let error { Section { Text(error).foregroundStyle(Color.danger) } }
            }
            .scrollContentBackground(.hidden).background(Color.page)
            .navigationTitle("Nueva venta")
            .staffAccountMenu()
            .task { if staff.products.isEmpty { await staff.loadProducts() } }
            .refreshable { await staff.loadProducts() }
        }
    }

    private struct SaleBody: Encodable {
        struct Item: Encodable { let productId: String; let qty: Int }
        let saleId: String; let customerPublicId: String?; let items: [Item]; let rewardProductId: String?; let paymentMethod: String?
    }

    private func charge() async {
        busy = true; error = nil; receipt = nil
        do {
            let body = SaleBody(saleId: saleId, customerPublicId: staff.saleMember?.publicId, items: cart.map { .init(productId: $0.key, qty: $0.value) },
                                rewardProductId: reward?.id, paymentMethod: total > 0 ? pay : nil)
            let r = try await API.shared.post("/staff/sales", body: body, as: SaleResult.self)
            let method = ["card": "Tarjeta", "cash": "Efectivo", "free": "Gratis"][r.sale.paymentMethod] ?? r.sale.paymentMethod
            let stamps = (r.stampsAdded ?? 0) > 0 ? " · +\(r.stampsAdded!) sellos" : ""
            receipt = "Venta registrada: \(Money.mxn(r.sale.totalCents)) · \(method)\(stamps)."
            UINotificationFeedbackGenerator().notificationOccurred(.success)
            if let m = r.member { staff.saleMember = m }
            cart = [:]; reward = nil; saleId = UUID().uuidString.lowercased()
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
                    if product.earnsStamp { Image(systemName: "seal") }
                }
                .font(.caption).foregroundStyle(Color.muted)
            }
            Spacer()
            if qty > 0 {
                Button { qty -= 1 } label: { Image(systemName: "minus.circle") }.buttonStyle(.plain)
                Text("\(qty)").font(.headline.monospacedDigit()).frame(minWidth: 22)
            }
            Button { qty += 1 } label: { Image(systemName: "plus.circle.fill") }.buttonStyle(.plain)
                .disabled(product.trackStock && (product.stock ?? 0) <= qty)
        }
        .font(.title3)
        .foregroundStyle(Color.ink)
    }
}

// MARK: - Clientas

struct ClientsView: View {
    @State private var query = ""
    @State private var results: [Member] = []
    @State private var searched = false

    var body: some View {
        NavigationStack {
            List(results) { m in
                NavigationLink { ClientDetail(member: m) } label: {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(m.displayName).font(.headline).foregroundStyle(Color.ink)
                        Text([m.email, m.phoneLast4.map { "···\($0)" }].compactMap { $0 }.joined(separator: " · ")).font(.caption).foregroundStyle(Color.muted)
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
            .navigationTitle("Clientas")
            .staffAccountMenu()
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
    }
}

// One client: card, packages, classes and purchases, plus selling to her and
// the one-time code that signs her back in on a new phone.
struct ClientDetail: View {
    @EnvironmentObject var staff: StaffModel
    let member: Member
    @State private var profile: Profile?
    @State private var recovery: Recovery?
    @State private var error: String?

    var body: some View {
        List {
            Section {
                VStack(alignment: .leading, spacing: 8) {
                    Text(member.displayName).font(.title3.weight(.bold)).foregroundStyle(Color.ink)
                    Text([member.email, member.phoneLast4.map { "Tel. ···\($0)" }].compactMap { $0 }.joined(separator: " · ")).font(.subheadline).foregroundStyle(Color.muted)
                    StampRow(card: member.card)
                }
                .padding(.vertical, 4)
                Button("Nueva venta") { staff.sell(to: member) }
                Button("Código para entrar en un celular nuevo") { Task { await makeRecovery() } }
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
                        Text("Reservada: \(Fmt.long(b.date)) · \(Fmt.time(b.time))\(b.bed.map { " · cama \($0)" } ?? "")").foregroundStyle(Color.bodyText)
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
        .sheet(item: $recovery) { r in RecoverySheet(recovery: r, name: member.displayName).presentationDetents([.medium]) }
    }

    private func load() async {
        do { profile = try await API.shared.get("/staff/customers/\(member.id)/profile", as: Profile.self) }
        catch { self.error = error.localizedDescription }
    }

    private func makeRecovery() async {
        do { recovery = try await API.shared.post("/staff/recovery", body: ["publicId": member.publicId], as: Recovery.self) }
        catch { self.error = error.localizedDescription }
    }
}

extension Recovery: Identifiable { var id: String { url } }

struct RecoverySheet: View {
    let recovery: Recovery
    let name: String
    var body: some View {
        VStack(spacing: 14) {
            Text("Que \(name.split(separator: " ").first.map(String.init) ?? "ella") lo escanee").font(.headline)
            if let qr = QR.image(recovery.url) {
                Image(uiImage: qr).interpolation(.none).resizable().scaledToFit().frame(width: 220, height: 220)
            }
            Text("En la app: Ya soy clienta → entrar con mi código. Sirve una vez.").font(.subheadline).foregroundStyle(Color.muted).multilineTextAlignment(.center)
        }
        .padding(24)
    }
}

// MARK: - Resumen (admins)

struct SummaryView: View {
    @EnvironmentObject var staff: StaffModel
    @Environment(\.openURL) private var openURL
    @State private var home: StaffHome?
    @State private var error: String?

    var body: some View {
        NavigationStack {
            List {
                if let h = home {
                    Section("Hoy") {
                        LabeledContent("Ventas", value: "\(h.sales.sales) · \(Money.mxn(h.sales.cents))")
                        LabeledContent("Clases registradas", value: "\(h.classes.recorded) de \(h.classes.scheduled)")
                    }
                    if !h.alerts.isEmpty {
                        Section("Pendientes") {
                            ForEach(h.alerts, id: \.self) { a in
                                Button { route(a.href) } label: {
                                    HStack(alignment: .top) {
                                        Image(systemName: a.tone == "warn" ? "exclamationmark.circle.fill" : "info.circle").foregroundStyle(a.tone == "warn" ? Color.danger : Color.muted)
                                        Text(a.text).foregroundStyle(Color.ink)
                                        Spacer()
                                        if let action = a.action { Text(action).font(.subheadline.weight(.semibold)).foregroundStyle(Color.brand) }
                                    }
                                }
                            }
                        }
                    }
                    if let f = h.finance {
                        Section("El mes") {
                            LabeledContent("Ingresos", value: Money.mxn(f.income))
                            LabeledContent("Gastos", value: Money.mxn(f.expenses))
                            LabeledContent("Resultado", value: Money.mxn(f.result)).font(.headline)
                            if f.owed > 0 { LabeledContent("Por pagar a maestras", value: Money.mxn(f.owed)) }
                        }
                    }
                }
                Section { Link("Finanzas, nómina y catálogo en la web", destination: APIConfig.base.appending(path: "admin")) }
                if let error { Text(error).foregroundStyle(Color.danger) }
            }
            .scrollContentBackground(.hidden).background(Color.page)
            .navigationTitle("Resumen")
            .staffAccountMenu()
            .refreshable { await load() }
            .task { await load() }
        }
    }

    private func load() async {
        do { home = try await API.shared.get("/staff/home", as: StaffHome.self); error = nil }
        catch { self.error = error.localizedDescription }
    }

    // Alerts point at web pages; the ones the app has go to their tab.
    private func route(_ href: String?) {
        guard let href else { return }
        if href.hasPrefix("/staff/clases") { staff.tab = "hoy" }
        else if href == "/staff" { staff.tab = "venta" }
        else if href.contains("clientas") { staff.tab = "clientas" }
        else if let url = URL(string: href, relativeTo: APIConfig.base) { openURL(url.absoluteURL) }
    }
}
