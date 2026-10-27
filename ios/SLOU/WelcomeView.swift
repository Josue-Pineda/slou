import SwiftUI
import VisionKit

// First screen without a session: create an account, or come back with the
// one-time code reception gives (the same QR as "Recuperar tarjeta" on the web).
struct WelcomeView: View {
    @EnvironmentObject var model: AppModel
    @State private var sheet: Sheet?
    @State private var faceID = FaceID.saved
    @State private var error: String?
    enum Sheet: String, Identifiable { case entrar, register, recover; var id: String { rawValue } }

    var body: some View {
        ZStack {
            Color.page.ignoresSafeArea()
            VStack(spacing: 24) {
                Spacer()
                Logo(height: 64)
                Text("Reformer Pilates").font(.title3).foregroundStyle(Color.bodyText)
                Text("Breathe. Align. Move SLOU").font(.tag).tracking(1).foregroundStyle(Color.muted)
                Spacer()
                VStack(spacing: 12) {
                    if faceID {
                        Button { Task { await faceIDSignIn() } } label: { Label("Entrar con Face ID", systemImage: "faceid") }
                            .buttonStyle(PrimaryButtonStyle())
                    }
                    Button("Entrar") { sheet = .entrar }.buttonStyle(PrimaryButtonStyle(tint: faceID ? .brand : .ink))
                    Button("Crear mi cuenta") { sheet = .register }.buttonStyle(PrimaryButtonStyle(tint: .brand))
                    if let error { Text(error).font(.footnote).foregroundStyle(Color.danger) }
                    Button("Tengo el código de recepción") { sheet = .recover }
                        .font(.subheadline).foregroundStyle(Color.bodyText).padding(.top, 4)
                    Link("Ver paquetes y horario", destination: APIConfig.base.appending(path: "sitio"))
                        .font(.footnote).foregroundStyle(Color.muted)
                }
            }
            .padding(24)
        }
        .sheet(item: $sheet) { s in
            NavigationStack {
                switch s {
                case .entrar: EntrarView()
                case .register: RegisterView()
                case .recover: RecoverView()
                }
            }
                .environmentObject(model)
        }
        #if DEBUG
        .task {
            let env = ProcessInfo.processInfo.environment
            if let s = env["SLOU_SHEET"] { sheet = Sheet(rawValue: s) }
            if faceID, env["SLOU_FACEID"] == "login" { await faceIDSignIn() }
        }
        #endif
    }

    private func faceIDSignIn() async {
        error = nil
        do {
            if try await FaceID.signIn() { await model.start() }
        } catch {
            faceID = FaceID.saved
            self.error = "Tu acceso con Face ID venció. Entra de nuevo."
        }
    }
}

struct RegisterView: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.dismiss) private var dismiss
    @State private var firstName = ""
    @State private var lastName = ""
    @State private var phone = ""
    @State private var email = ""
    @State private var privacy = false
    @State private var marketing = false
    @State private var busy = false
    @State private var error: String?
    @State private var signup: String?

    struct RegisterBody: Encodable {
        let firstName, lastName, phone, email: String
        let privacyAccepted, marketingOptIn: Bool
        let appAttest: AppAttest.Proof?
    }

    var body: some View {
        Form {
            if signup == "closed" {
                Section {
                    Text("Por ahora las cuentas nuevas se crean en recepción o en el sitio. Después entras aquí con el código que te dan.")
                        .foregroundStyle(Color.bodyText)
                }
            }
            Section {
                TextField("Nombre", text: $firstName).textContentType(.givenName)
                TextField("Apellido", text: $lastName).textContentType(.familyName)
                TextField("Teléfono (10 dígitos)", text: $phone).keyboardType(.phonePad).textContentType(.telephoneNumber)
                TextField("Correo", text: $email).keyboardType(.emailAddress).textContentType(.emailAddress).textInputAutocapitalization(.never).autocorrectionDisabled()
            }
            Section {
                Toggle(isOn: $privacy) {
                    Text("Acepto el [aviso de privacidad](\(APIConfig.base.appending(path: "privacidad").absoluteString))")
                }
                Toggle("Quiero recibir promociones de SLOU", isOn: $marketing)
            }
            if let error { Section { Text(error).foregroundStyle(Color.danger) } }
            Section {
                Button(busy ? "Creando…" : "Crear mi cuenta") { Task { await submit() } }
                    .disabled(busy || signup == "closed" || firstName.isEmpty || lastName.isEmpty || phone.count < 10 || email.isEmpty || !privacy)
            }
        }
        .scrollContentBackground(.hidden).background(Color.page)
        .navigationTitle("Crear cuenta")
        .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cerrar") { dismiss() } } }
        .task { signup = (try? await API.shared.get("/config", as: AppConfig.self))?.appSignup }
    }

    private func submit() async {
        busy = true; error = nil
        do {
            let proof = signup == "attest" ? try await AppAttest.proof() : nil
            try await API.shared.post("/register", body: RegisterBody(firstName: firstName, lastName: lastName, phone: phone, email: email, privacyAccepted: privacy, marketingOptIn: marketing, appAttest: proof))
            await model.start()
        } catch { self.error = error.localizedDescription }
        busy = false
    }
}

struct RecoverView: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.dismiss) private var dismiss
    @State private var scanning = DataScannerViewController.isSupported && DataScannerViewController.isAvailable
    @State private var pasted = ""
    @State private var error: String?
    @State private var busy = false

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("Pide en recepción tu código para entrar. Escanéalo con la cámara o pega la liga que te mandaron.")
                .foregroundStyle(Color.bodyText)
            if scanning {
                QRScanner { code in Task { await claim(code) } }
                    .frame(height: 300).clipShape(RoundedRectangle(cornerRadius: 20))
            }
            TextField("Liga o código", text: $pasted).textFieldStyle(.roundedBorder).textInputAutocapitalization(.never).autocorrectionDisabled()
            Button(busy ? "Entrando…" : "Entrar") { Task { await claim(pasted) } }
                .buttonStyle(PrimaryButtonStyle()).disabled(pasted.isEmpty || busy)
            if let error { Text(error).foregroundStyle(Color.danger) }
            Spacer()
        }
        .padding(20)
        .background(Color.page)
        .navigationTitle("Entrar")
        .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cerrar") { dismiss() } } }
    }

    // The QR holds ".../recuperar#<token>"; a bare token works too.
    private func claim(_ raw: String) async {
        guard !busy else { return }
        let token = raw.split(separator: "#").last.map(String.init)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        guard !token.isEmpty else { return }
        busy = true; error = nil
        do {
            try await API.shared.post("/recover", body: ["token": token])
            await model.start()
        } catch { self.error = error.localizedDescription }
        busy = false
    }
}

/// VisionKit's live scanner, reporting the first QR it reads.
struct QRScanner: UIViewControllerRepresentable {
    let onCode: (String) -> Void

    func makeUIViewController(context: Context) -> DataScannerViewController {
        let vc = DataScannerViewController(recognizedDataTypes: [.barcode(symbologies: [.qr])], isHighlightingEnabled: true)
        vc.delegate = context.coordinator
        try? vc.startScanning()
        return vc
    }
    func updateUIViewController(_ vc: DataScannerViewController, context: Context) {}
    func makeCoordinator() -> Coordinator { Coordinator(onCode: onCode) }

    final class Coordinator: NSObject, DataScannerViewControllerDelegate {
        let onCode: (String) -> Void
        private var done = false
        init(onCode: @escaping (String) -> Void) { self.onCode = onCode }
        func dataScanner(_ scanner: DataScannerViewController, didAdd items: [RecognizedItem], allItems: [RecognizedItem]) {
            guard !done else { return }
            for case let .barcode(code) in items { if let value = code.payloadStringValue { done = true; onCode(value); return } }
        }
    }
}
