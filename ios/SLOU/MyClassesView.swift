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
                        Text(b.status == "waitlist" ? "Lista de espera" : "Cama \(b.bed.map(String.init) ?? "—")").font(.subheadline).foregroundStyle(Color.muted)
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
            .onAppear { UIScreen.main.brightness = max(UIScreen.main.brightness, 0.8) }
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
                        Text(u.name ?? "").font(.headline)
                        Text(u.email).foregroundStyle(Color.muted)
                    }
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
                } header: { Text("Notificaciones") } footer: { Text("Te avisamos antes de cada clase y, si quieres, al llegar al estudio con tu clase y tu cama. Tu ubicación no sale del iPhone.") }
                Section {
                    FaceIDToggle()
                    Link("Aviso de privacidad", destination: APIConfig.base.appending(path: "privacidad"))
                    Button("Cerrar sesión", role: .destructive) { Task { await model.signOut() } }
                }
            }
            .scrollContentBackground(.hidden).background(Color.page)
            .navigationTitle("Cuenta")
            .sheet(isPresented: $buying) { BuyPackagesView() }
        }
    }
}
