import SwiftUI

struct KioskInfo: Decodable { let today: String; let studioName: String }
struct KioskBooking: Decodable, Identifiable {
    let id: String
    let name: String
    let time: String
    let className: String
    let teacher: String
    let status: String
}
private struct KioskResults: Decodable { let bookings: [KioskBooking] }

struct KioskSetupView: View {
    @EnvironmentObject var model: AppModel
    @State private var busy = false
    @State private var error: String?
    var body: some View {
        VStack(alignment: .leading, spacing: 24) {
            Text("Kiosco de check-in").font(.largeTitle.bold())
            Text("Las clientas buscan su nombre y confirman su reserva de hoy. No se muestran teléfonos, saldos ni datos de salud.")
            Text("Al activarlo se cierra tu sesión en este dispositivo y se quita el acceso con Face ID guardado. Para volver a administración deberás entrar de nuevo. El kiosco dura hasta 12 horas.")
            Button(busy ? "Abriendo…" : "Activar kiosco") {
                busy = true
                Task {
                    do {
                        let _: API.Empty = try await API.shared.post("/staff/kiosk", body: ["deviceId": FaceID.deviceId])
                        FaceID.remove()
                        model.me = nil; model.schedule = nil; model.offerFaceID = false
                        UserDefaults.standard.set(true, forKey: "slouKioskActive")
                        model.phase = .kiosk
                    } catch { self.error = error.localizedDescription; busy = false }
                }
            }.buttonStyle(PrimaryButtonStyle()).disabled(busy)
            if let error { Text(error).foregroundStyle(.red).accessibilityAddTraits(.updatesFrequently) }
            Spacer()
        }.padding(28).background(Color.page).navigationTitle("Kiosco")
    }
}

struct KioskView: View {
    @EnvironmentObject var model: AppModel
    @State private var studio = "SLOU"
    @State private var query = ""
    @State private var results: [KioskBooking]?
    @State private var selected: KioskBooking?
    @State private var done = false
    @State private var busy = false
    @State private var expired = false
    @State private var error: String?
    @State private var revision = 0
    @FocusState private var nameFocused: Bool

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                Text(studio).font(.largeTitle.bold()).tracking(0)
                Text("Bienvenida al estudio").foregroundStyle(.secondary)
                VStack(alignment: .leading, spacing: 24) {
                    if expired {
                        Text("Abre el kiosco con recepción").font(.title.bold())
                        Text("La sesión terminó. El equipo puede volver a activarlo desde su menú de cuenta.")
                    } else if done {
                        Image(systemName: "checkmark.circle").font(.system(size: 60))
                        Text("¡Ya registramos tu llegada!").font(.title.bold())
                        Text("Disfruta tu clase.")
                        Button("Siguiente clienta", action: reset).buttonStyle(PrimaryButtonStyle())
                    } else if let selected {
                        Text("CONFIRMA TU CLASE").font(.caption.bold())
                        Text(selected.name).font(.title.bold())
                        Text("\(selected.className) · \(Fmt.time(selected.time))").font(.title3)
                        Text("Con \(selected.teacher)")
                        if selected.status == "attended" { Text("Tu llegada ya está registrada.") }
                        else {
                            Button(busy ? "Registrando…" : "Sí, soy yo. Registrar llegada") { Task { await confirm(selected) } }
                                .buttonStyle(PrimaryButtonStyle()).disabled(busy)
                        }
                        Button(selected.status == "attended" ? "Siguiente clienta" : "Buscar otro nombre", action: reset).disabled(busy)
                    } else {
                        Text("Tu clase empieza aquí").font(.largeTitle.bold())
                        Text("Busca tu nombre y confirma tu clase de hoy.")
                        TextField("Nombre y apellido", text: $query)
                            .textFieldStyle(.roundedBorder).font(.title3).focused($nameFocused)
                            .textContentType(nil).autocorrectionDisabled().submitLabel(.search)
                            .onSubmit { if !busy && query.trimmingCharacters(in: .whitespaces).count >= 2 { Task { await search() } } }
                            .onChange(of: query) { _, _ in revision += 1; results = nil; error = nil }
                        Button(busy ? "Buscando…" : "Buscar") { Task { await search() } }
                            .buttonStyle(PrimaryButtonStyle()).disabled(busy || query.trimmingCharacters(in: .whitespaces).count < 2)
                        if let results {
                            if results.isEmpty { Text("No encontramos una reserva de hoy con ese nombre. Acércate a recepción para ayudarte.") }
                            ForEach(results) { b in
                                Button {
                                    selected = b; query = ""; self.results = nil; nameFocused = false
                                } label: {
                                    VStack(alignment: .leading, spacing: 8) {
                                        Text(b.name).font(.title3.bold())
                                        Text("\(b.className) · \(Fmt.time(b.time)) · \(b.teacher)")
                                        if b.status == "attended" { Text("Llegada registrada") }
                                    }.frame(maxWidth: .infinity, minHeight: 64, alignment: .leading).padding()
                                        .background(Color.page, in: RoundedRectangle(cornerRadius: 20))
                                }.buttonStyle(.plain)
                            }
                        }
                    }
                    if let error { Text(error).foregroundStyle(.red) }
                }.padding(28).frame(maxWidth: .infinity, alignment: .leading)
                    .background(Color.surface, in: RoundedRectangle(cornerRadius: 28))
                Text("¿No tienes reserva o estás en lista de espera? Te ayudamos en recepción.").foregroundStyle(.secondary)
                Button("Cerrar kiosco · equipo") { Task { await close() } }.disabled(busy)
            }.frame(maxWidth: 760).padding(24).frame(maxWidth: .infinity)
        }.background(Color.page.ignoresSafeArea())
            .task {
                do { let info = try await API.shared.get("/kiosk", as: KioskInfo.self); studio = info.studioName }
                catch { failed(error) }
            }
            .task(id: "\(query)|\(selected?.id ?? "")|\(done)") {
                guard !query.isEmpty || selected != nil || done else { return }
                do { try await Task.sleep(for: .seconds(done ? 8 : 60)); reset() } catch { }
            }
    }
    private func reset() {
        revision += 1; query = ""; results = nil; selected = nil; done = false; error = nil; nameFocused = false
    }
    private func failed(_ error: Error) {
        if let e = error as? APIError, e.status == 401 { reset(); expired = true }
        else { self.error = error.localizedDescription }
    }
    private func search() async {
        revision += 1; let r = revision
        busy = true; error = nil; results = nil; nameFocused = false
        defer { busy = false }
        do {
            let encoded = query.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed.subtracting(CharacterSet(charactersIn: "+&=?#"))) ?? ""
            let list = try await API.shared.get("/kiosk/search?q=\(encoded)", as: KioskResults.self)
            if revision == r { results = list.bookings }
        } catch { if revision == r { failed(error) } }
    }
    private func confirm(_ booking: KioskBooking) async {
        revision += 1; let r = revision
        busy = true; error = nil
        defer { busy = false }
        do {
            let _: API.Empty = try await API.shared.post("/kiosk/bookings/\(booking.id)/checkin", body: [String: String]())
            if revision == r { done = true; query = ""; results = nil; selected = nil }
        } catch { if revision == r { failed(error) } }
    }
    private func close() async {
        busy = true
        do {
            let _: API.Empty = try await API.shared.post("/kiosk/close", body: [String: String]())
            UserDefaults.standard.removeObject(forKey: "slouKioskActive")
            model.phase = .signedOut
        } catch { failed(error); busy = false }
    }
}
