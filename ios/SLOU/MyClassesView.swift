import SwiftUI
import CoreImage.CIFilterBuiltins

// Mis clases: upcoming bookings, with cancel (the server decides if it is late).
struct MyClassesView: View {
    @EnvironmentObject var model: AppModel
    @State private var confirm: Schedule.Booking?
    @State private var message: String?
    @State private var buying = false

    private var upcoming: [Schedule.Booking] {
        (model.schedule?.bookings ?? []).filter { $0.status == "booked" || $0.status == "waitlist" }.sorted { ($0.date, $0.time) < ($1.date, $1.time) }
    }

    var body: some View {
            List {
                if let message { Section { Text(message).foregroundStyle(Color.ok) } }
                if upcoming.isEmpty {
                    Section { Text("No tienes clases reservadas.").foregroundStyle(Color.bodyText) }
                }
                ForEach(upcoming) { b in
                    VStack(alignment: .leading, spacing: 4) {
                        Text(model.schedule?.classes.first { $0.date == b.date && $0.time == b.time }?.name ?? "Clase").font(.headline).foregroundStyle(Color.ink)
                        Text("\(Fmt.long(b.date)) · \(Fmt.time(b.time))").foregroundStyle(Color.bodyText)
                        Text(b.status == "waitlist" ? "Lista de espera" : "Lugar reservado").font(.subheadline).foregroundStyle(Color.muted)
                    }
                    .swipeActions { Button("Cancelar", role: .destructive) { confirm = b }.tint(Color.danger) }
                    .listRowBackground(Color.surface)
                }
                Section {
                    Button { buying = true } label: { Label("Comprar paquete", systemImage: "bag") }
                        .foregroundStyle(Color.ink)
                        .listRowBackground(Color.surface)
                }
            }
            .scrollContentBackground(.hidden).background(Color.page)
            .refreshable { await model.refreshSchedule() }
            .sheet(isPresented: $buying) { BuyPackagesView() }
            .confirmationDialog("¿Cancelar esta clase?", isPresented: Binding(get: { confirm != nil }, set: { if !$0 { confirm = nil } }), titleVisibility: .visible) {
                Button("Cancelar clase", role: .destructive) { if let b = confirm { Task { await cancel(b) } } }
            } message: {
                Text("Si faltan menos de \(model.schedule?.cancelHours ?? 12) horas, la clase se descuenta de tu paquete.")
            }
    }

    private func cancel(_ b: Schedule.Booking) async {
        do {
            try await API.shared.post("/me/bookings/\(b.id)/cancel", body: Optional<[String: String]>.none)
            message = "Clase cancelada."
            await model.refreshSchedule()
        } catch { message = error.localizedDescription }
    }
}

// Mi código: the QR reception scans to find her and check her in.
struct CardView: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.dismiss) private var dismiss
    @State private var brightness: CGFloat?

    var body: some View {
        NavigationStack {
            VStack(spacing: 20) {
                if let me = model.me {
                    VStack(spacing: 16) {
                        Logo(height: 30)
                        if let qr = QR.image("SLOU:\(me.user.publicId)") {
                            Image(uiImage: qr).interpolation(.none).resizable().scaledToFit().frame(width: 220, height: 220)
                                .accessibilityLabel("Tu código QR")
                        }
                        Text(me.user.name ?? "").font(.headline).foregroundStyle(Color.ink)
                        Text("Muéstralo en recepción al llegar a tu clase.").font(.subheadline).foregroundStyle(Color.muted)
                    }
                    .padding(24)
                    .frame(maxWidth: .infinity)
                    .background(LinearGradient(colors: [Color(hex: 0xE8E0D5), Color.passMid, Color(hex: 0xE6DDD2)], startPoint: .top, endPoint: .bottom),
                                in: RoundedRectangle(cornerRadius: 26, style: .continuous))
                }
                Spacer()
            }
            .padding(16)
            .background(Color.page)
            .navigationTitle("Mi código")
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Cerrar") { dismiss() } } }
            .onAppear { brightness = UIScreen.main.brightness; UIScreen.main.brightness = max(UIScreen.main.brightness, 0.8) }
            .onDisappear { if let brightness { UIScreen.main.brightness = brightness } }
        }
    }
}

enum QR {
    static func image(_ text: String) -> UIImage? {
        let f = CIFilter.qrCodeGenerator()
        f.message = Data(text.utf8)
        f.correctionLevel = "M"
        guard let out = f.outputImage?.transformed(by: CGAffineTransform(scaleX: 10, y: 10)),
              let cg = CIContext().createCGImage(out, from: out.extent) else { return nil }
        return UIImage(cgImage: cg)
    }
}

// Cuenta: who she is, buying packages, and signing out.
struct AccountView: View {
    @EnvironmentObject var model: AppModel
    @ObservedObject private var reminders = Reminders.shared
    @ObservedObject private var near = NearStudio.shared
    @State private var buying = false

    var body: some View {
        NavigationStack {
            List {
                if let u = model.me?.user {
                    Section {
                        VStack(spacing: 12) {
                            ClientAvatar(user: u, size: 88)
                            Text(u.name ?? "").font(.title2.weight(.semibold)).multilineTextAlignment(.center)
                            Text(u.email).foregroundStyle(Color.muted)
                            Text("Tu espacio para moverte con intención.").font(.subheadline).foregroundStyle(Color.muted)
                        }.frame(maxWidth: .infinity).padding(.vertical, 16)
                    }
                }
                Section("Mi práctica") {
                    NavigationLink { ClientHistoryView(purchases: false) } label: { Label { Text("Historial de reservas") } icon: { Image(uiImage: PilatesSymbol.booking.image).renderingMode(.template) } }
                    NavigationLink { ClientHistoryView(purchases: true) } label: { Label("Historial de compras", systemImage: "bag") }
                    NavigationLink { ClientPackagesView() } label: { Label { Text("Membresías y créditos") } icon: { Image(uiImage: PilatesSymbol.packages.image).renderingMode(.template) } }
                    Button { model.showCode = true } label: { Label("Mi código de acceso", systemImage: "qrcode") }
                }
                Section("Mi cuenta") {
                    NavigationLink {
                        List {
                            Section("Datos de tu cuenta") {
                                LabeledContent("Nombre", value: model.me?.user.name ?? "—")
                                LabeledContent("Correo", value: model.me?.user.email ?? "—")
                            }
                            Section { Text("Para actualizar tus datos, acércate a recepción. Tu foto es la asociada a tu cuenta de Google.").foregroundStyle(Color.muted) }
                        }.scrollContentBackground(.hidden).background(Color.page).navigationTitle("Datos personales")
                    } label: { Label("Datos personales y foto", systemImage: "person.crop.circle") }
                    NavigationLink {
                        ScrollView {
                            Panel {
                                Image(systemName: "creditcard").font(.largeTitle)
                                Text("Métodos de pago").font(.title2.weight(.semibold))
                                Text("Por ahora no puedes guardar ni administrar tarjetas desde SLOU. Al comprar un paquete verás los medios de pago disponibles en el proceso de compra.").foregroundStyle(Color.bodyText)
                            }.padding(20)
                        }.background(Color.page).navigationTitle("Métodos de pago")
                    } label: { Label("Métodos de pago", systemImage: "creditcard") }
                }
                Section("Paquetes") {
                    Button("Comprar paquete") { buying = true }
                    Link("Horario de la semana", destination: APIConfig.base.appending(path: "sitio/horario"))
                }
                Section {
                    Toggle(isOn: Binding(get: { reminders.on }, set: { want in Task { want ? await reminders.enable() : await reminders.disable() } })) {
                        Label("Recordatorios de clase", systemImage: "bell")
                    }
                    if reminders.on { Button("Probar notificación") { Task { await reminders.test() } } }
                    if let s = reminders.status { Text(s).font(.footnote).foregroundStyle(Color.muted) }
                    Toggle(isOn: Binding(get: { near.on }, set: { want in Task { want ? await near.enable(next: model.todaysClass) : near.disable() } })) {
                        Label("Avisarme al llegar a SLOU", systemImage: "location")
                    }
                    if let s = near.status { Text(s).font(.footnote).foregroundStyle(Color.muted) }
                } header: { Text("Notificaciones") } footer: { Text("Te avisamos antes de cada clase y, si quieres, al llegar al estudio con los datos de tu clase. Tu ubicación no sale del iPhone.") }
                Section {
                    FaceIDToggle()
                    Link("Aviso de privacidad", destination: APIConfig.base.appending(path: "privacidad"))
                    Button("Cerrar sesión", role: .destructive) { Task { await model.signOut() } }
                }
            }
            .scrollContentBackground(.hidden).background(Color.page)
            .navigationTitle("Perfil")
            .task { await model.refresh() }
            .refreshable { await model.refresh() }
            .sheet(isPresented: $buying) { BuyPackagesView() }
        }
    }
}


struct ClientHistoryView: View {
    @EnvironmentObject var model: AppModel
    let purchases: Bool
    var body: some View {
        List {
            Section {
                Text(purchases ? "Tus últimas 15 compras registradas en SLOU." : "Tus últimas 100 reservas en SLOU, incluidas próximas clases y cancelaciones.")
                    .font(.subheadline).foregroundStyle(Color.muted)
            }
            if purchases {
                if model.me?.history?.visits.isEmpty != false { Text("Todavía no hay compras registradas.") }
                ForEach(model.me?.history?.visits ?? []) { purchase in
                    VStack(alignment: .leading, spacing: 8) {
                        Text(Fmt.purchaseDate(purchase.createdAt)).font(.headline)
                        ForEach(Array(purchase.items.enumerated()), id: \.offset) { _, item in Text("\(item.qty) × \(item.name)") }
                    }.padding(.vertical, 6).listRowBackground(Color.surface)
                }
            } else {
                if model.me?.history?.bookings == nil { Text("El historial de reservas todavía no está disponible.") }
                else if model.me?.history?.bookings?.isEmpty == true { Text("Todavía no hay reservas en tu historial.") }
                ForEach(model.me?.history?.bookings ?? []) { b in
                    VStack(alignment: .leading, spacing: 6) {
                        Text(Fmt.long(b.date)).font(.headline)
                        Text(Fmt.time(b.time))
                        Text(Self.status(b.status)).font(.caption.weight(.semibold)).foregroundStyle(Color.muted)
                    }.padding(.vertical, 6).listRowBackground(Color.surface)
                }
            }
        }.scrollContentBackground(.hidden).background(Color.page)
            .navigationTitle(purchases ? "Mis compras" : "Mis reservas")
            .refreshable { await model.refresh() }
    }
    static func status(_ value: String) -> String {
        switch value {
        case "booked": "Reservada"
        case "attended": "Asististe"
        case "waitlist": "Lista de espera"
        case "cancelled": "Cancelada"
        case "late_cancel": "Cancelación fuera de tiempo"
        case "no_show": "No asististe"
        default: "Sin estado disponible"
        }
    }
}
