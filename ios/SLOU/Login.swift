import AuthenticationServices
import LocalAuthentication
import SwiftUI

// "Entrar", the same doors as the web: a 6-digit code by email or phone,
// Google, and Sign in with Apple. Only the ones the server has on show
// (/config.login). Each proves an email or a phone and opens the account it
// belongs to; someone new completes her profile once. Staff use the same screen:
// the server gives the role.

struct LoginConfig: Decodable {
    struct Doors: Decodable { let password: Bool?; let email: Bool; let phone: String?; let google: Bool; let apple: Bool }
    let appSignup: String?
    let googleIosClientId: String?
    let devLogin: Bool?
    let login: Doors?
}

struct SignInResult: Decodable {
    struct Profile: Decodable { let email: String?; let emailVerified: Bool; let phone: String?; let phoneVerified: Bool; let firstName: String?; let lastName: String? }
    let needsProfile: Bool?
    let ticket: String?
    let profile: Profile?
}

struct EntrarView: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.dismiss) private var dismiss
    @State private var config: LoginConfig?
    @State private var channel = "email"
    @State private var to = ""
    @State private var code = ""
    @State private var passwordMode = false
    @State private var resetPassword = false
    @State private var password = ""
    @State private var showPassword = false
    @State private var sent = false
    @State private var busy = false
    @State private var error: String?
    @State private var complete: SignInResult?
    @State private var devEmail = "admin@slou.test"
    private let google = GoogleSignIn()

    private var doors: LoginConfig.Doors? { config?.login }
    // Sending a code passes the same check as sign-up; with Turnstile on and App Attest off the app can't.
    private var codes: Bool { config?.appSignup != "closed" && (doors?.email == true || doors?.phone != nil) }

    var body: some View {
        Form {
            if let complete, let ticket = complete.ticket, let profile = complete.profile {
                CompleteProfileSection(ticket: ticket, profile: profile)
            } else if config == nil {
                ProgressView().frame(maxWidth: .infinity)
            } else {
                if passwordMode {
                    Section("Correo y contraseña") {
                        TextField("Correo", text: $to).keyboardType(.emailAddress).textContentType(.username).textInputAutocapitalization(.never).autocorrectionDisabled()
                        Group {
                            if showPassword { TextField("Contraseña", text: $password).textInputAutocapitalization(.never).autocorrectionDisabled() }
                            else { SecureField("Contraseña", text: $password) }
                        }.textContentType(.password)
                        Toggle("Mostrar contraseña", isOn: $showPassword)
                        Button(busy ? "Entrando…" : "Entrar con contraseña") { Task { await run { try await handle(API.shared.post("/auth/password", body: ["email": to, "password": password], as: SignInResult.self)) } } }.disabled(busy || to.isEmpty || password.isEmpty)
                        Button("Crear o recuperar contraseña") { passwordMode = false; resetPassword = true; channel = "email"; sent = false; password = ""; error = nil }.disabled(busy)
                        Button("Usar código por correo") { passwordMode = false; resetPassword = false; password = ""; error = nil }.disabled(busy)
                    }
                } else {
                    if codes { codeSection }
                    if doors?.password == true && !sent {
                        Section { Button("Usar correo y contraseña") { passwordMode = true; resetPassword = false; error = nil } }
                    }
                }
                if doors?.apple == true {
                    Section {
                        SignInWithAppleButton(.continue) { $0.requestedScopes = [.fullName, .email] } onCompletion: { r in Task { await apple(r) } }
                            .signInWithAppleButtonStyle(.black).frame(height: 48)
                            .listRowInsets(EdgeInsets()).listRowBackground(Color.clear)
                    }
                }
                if doors?.google == true, let id = config?.googleIosClientId {
                    Section {
                        Button { Task { await googleSignIn(id) } } label: {
                            Label("Continuar con Google", systemImage: "g.circle").frame(maxWidth: .infinity)
                        }.disabled(busy)
                    }
                }
                #if DEBUG
                if config?.devLogin == true {
                    Section("Servidor de desarrollo (equipo)") {
                        TextField("Correo", text: $devEmail).textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.emailAddress)
                        Button("Entrar sin Google") { Task { await run { try await API.shared.post("/auth/dev", body: ["email": devEmail]); await signedIn() } } }
                    }
                }
                #endif
                if !codes && doors?.apple != true && config?.googleIosClientId == nil && config?.devLogin != true {
                    Section { Text("Todavía no hay forma de entrar desde la app. Pide en recepción tu código para entrar.").foregroundStyle(Color.bodyText) }
                }
            }
            if let error { Section { Text(error).foregroundStyle(Color.danger) } }
        }
        .scrollContentBackground(.hidden).background(Color.page)
        .navigationTitle(complete == nil ? "Entrar" : "Tu perfil")
        .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cerrar") { dismiss() } } }
        .task {
            config = try? await API.shared.get("/config", as: LoginConfig.self)
            if doors?.email != true, doors?.phone != nil { channel = "phone" }
        }
    }

    @ViewBuilder private var codeSection: some View {
        if !sent {
            Section {
                if resetPassword { Text("Confirma tu correo con un código para crear o recuperar tu contraseña. Se cerrarán las otras sesiones.").foregroundStyle(Color.bodyText) }
                if !resetPassword && doors?.email == true && doors?.phone != nil {
                    Picker("Recibir el código por", selection: $channel) {
                        Text("Correo").tag("email")
                        Text("Celular").tag("phone")
                    }.pickerStyle(.segmented).onChange(of: channel) { to = "" }
                }
                if channel == "email" {
                    TextField("tu@correo.com", text: $to).keyboardType(.emailAddress).textContentType(.emailAddress)
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                } else {
                    TextField("Celular, 10 dígitos", text: $to).keyboardType(.phonePad).textContentType(.telephoneNumber).autocorrectionDisabled()
                }
                Button(busy ? "Enviando…" : "Enviarme un código") { Task { await send() } }.disabled(busy || to.count < 6)
            } footer: {
                Text(channel == "phone" ? (doors?.phone == "sms" ? "Te llega por SMS." : doors?.phone == "whatsapp" ? "Te llega por WhatsApp." : "") : "Si es tu primera vez, con eso creas tu cuenta.")
            }
        } else {
            Section {
                TextField("000000", text: $code).keyboardType(.numberPad).textContentType(.oneTimeCode).autocorrectionDisabled()
                    .font(.system(size: 28, weight: .semibold, design: .monospaced)).multilineTextAlignment(.center)
                    .onChange(of: code) { code = String(code.filter(\.isNumber).prefix(6)) }
                if resetPassword {
                    Group {
                        if showPassword { TextField("Nueva contraseña (15 a 128 caracteres)", text: $password).textInputAutocapitalization(.never).autocorrectionDisabled() }
                        else { SecureField("Nueva contraseña (15 a 128 caracteres)", text: $password) }
                    }.textContentType(.newPassword)
                    Toggle("Mostrar contraseña", isOn: $showPassword)
                }
                Button(busy ? "Revisando…" : "Entrar") { Task { await verify() } }.disabled(busy || code.count != 6 || (resetPassword && (password.count < 15 || password.count > 128)))
                Button("Mandar otro código") { Task { await send() } }.disabled(busy).font(.subheadline)
                Button("Cambiar \(channel == "email" ? "correo" : "celular")") { sent = false; code = "" }.font(.subheadline)
            } header: { Text("Código de 6 dígitos") } footer: { Text("Lo mandamos a \(to). Vence en 10 minutos.") }
        }
    }

    private struct SendBody: Encodable { let channel: String; let to: String; let appAttest: AppAttest.Proof? }
    private struct Sent: Decodable { let devCode: String? }

    private func send() async {
        await run {
            let proof = config?.appSignup == "attest" ? try await AppAttest.proof() : nil
            let r = try await API.shared.post("/auth/code/send", body: SendBody(channel: channel, to: to, appAttest: proof), as: Sent.self)
            if let dev = r.devCode { code = dev }   // local server only
            sent = true
        }
    }

    private func verify() async {
        await run { try await handle(API.shared.post("/auth/code/verify", body: ["channel": channel, "to": to, "code": code].merging(resetPassword ? ["newPassword": password] : [:]) { _, new in new }, as: SignInResult.self)) }
    }

    private func googleSignIn(_ clientId: String) async {
        await run {
            guard let token = try await google.idToken(clientId: clientId) else { return }
            try await handle(API.shared.post("/auth/google", body: ["credential": token], as: SignInResult.self))
        }
    }

    private struct AppleBody: Encodable { let identityToken: String; let firstName: String?; let lastName: String? }

    private func apple(_ result: Result<ASAuthorization, Error>) async {
        await run {
            switch result {
            case .failure(let e as ASAuthorizationError) where e.code == .canceled: return
            case .failure(let e): throw e
            case .success(let auth):
                guard let c = auth.credential as? ASAuthorizationAppleIDCredential, let data = c.identityToken, let token = String(data: data, encoding: .utf8) else {
                    throw APIError(status: 0, code: "invalid_credential")
                }
                // Apple gives the name only the first time.
                try await handle(API.shared.post("/auth/apple", body: AppleBody(identityToken: token, firstName: c.fullName?.givenName, lastName: c.fullName?.familyName), as: SignInResult.self))
            }
        }
    }

    private func handle(_ r: SignInResult) async {
        if r.needsProfile == true { complete = r } else { await signedIn() }
    }

    private func signedIn() async {
        model.offerFaceID = FaceID.available && !FaceID.saved
        await model.start()
    }

    private func run(_ f: () async throws -> Void) async {
        busy = true; error = nil
        do { try await f() } catch { self.error = error.localizedDescription }
        busy = false
    }
}

// Once, for someone new: what her door didn't prove, and the privacy notice.
private struct CompleteProfileSection: View {
    @EnvironmentObject var model: AppModel
    let ticket: String
    let profile: SignInResult.Profile
    @State private var firstName = ""
    @State private var lastName = ""
    @State private var phone = ""
    @State private var email = ""
    @State private var privacy = false
    @State private var marketing = false
    @State private var busy = false
    @State private var error: String?

    private struct CompleteBody: Encodable { let ticket, firstName, lastName, phone, email: String; let privacyAccepted, marketingOptIn: Bool }

    var body: some View {
        Section {
            TextField("Nombre", text: $firstName).textContentType(.givenName)
            TextField("Apellido", text: $lastName).textContentType(.familyName)
            if profile.phoneVerified { LabeledContent("Celular", value: profile.phone ?? "") }
            else { TextField("Celular (10 dígitos)", text: $phone).keyboardType(.phonePad).textContentType(.telephoneNumber).autocorrectionDisabled() }
            if profile.emailVerified { LabeledContent("Correo", value: profile.email ?? "") }
            else { TextField("Correo", text: $email).keyboardType(.emailAddress).textContentType(.emailAddress).textInputAutocapitalization(.never).autocorrectionDisabled() }
        } header: { Text("Completa tu perfil una sola vez") }
        Section {
            Toggle(isOn: $privacy) { Text("Acepto el [aviso de privacidad](\(APIConfig.base.appending(path: "privacidad").absoluteString))") }
            Toggle("Quiero recibir promociones de SLOU", isOn: $marketing)
        }
        if let error { Section { Text(error).foregroundStyle(Color.danger) } }
        Section {
            Button(busy ? "Guardando…" : "Listo, entrar") { Task { await submit() } }
                .disabled(busy || firstName.isEmpty || lastName.isEmpty || !privacy || (!profile.phoneVerified && phone.count < 10) || (!profile.emailVerified && email.isEmpty))
        }
        .onAppear {
            if firstName.isEmpty { firstName = profile.firstName ?? "" }
            if lastName.isEmpty { lastName = profile.lastName ?? "" }
            if phone.isEmpty { phone = profile.phone ?? "" }
            if email.isEmpty { email = profile.email ?? "" }
        }
    }

    private func submit() async {
        busy = true; error = nil
        do {
            try await API.shared.post("/auth/complete", body: CompleteBody(ticket: ticket, firstName: firstName, lastName: lastName, phone: phone, email: email, privacyAccepted: privacy, marketingOptIn: marketing))
            model.offerFaceID = FaceID.available && !FaceID.saved
            await model.start()
        } catch { self.error = error.localizedDescription }
        busy = false
    }
}

// MARK: - Face ID

// The device token lives in the Keychain behind Face ID (.biometryCurrentSet:
// a new face enrolled on the phone drops it). Only this device, never synced.
enum FaceID {
    private static let service = "mx.com.sloustudio.app.device"
    private static let account = "device-token"

    static var available: Bool { LAContext().canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil) }

    /// One id per install, sent with the token so the server keeps one per device.
    static var deviceId: String {
        if let id = UserDefaults.standard.string(forKey: "SLOU_DEVICE_ID") { return id }
        let id = UUID().uuidString
        UserDefaults.standard.set(id, forKey: "SLOU_DEVICE_ID")
        return id
    }

    /// Whether a token is saved, without asking for the face.
    static var saved: Bool {
        let ctx = LAContext()
        ctx.interactionNotAllowed = true
        let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: account, kSecUseAuthenticationContext as String: ctx]
        let status = SecItemCopyMatching(q as CFDictionary, nil)
        return status == errSecSuccess || status == errSecInteractionNotAllowed
    }

    static func save(_ token: String) throws {
        remove()
        guard let access = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly, .biometryCurrentSet, nil) else {
            throw APIError(status: 0, code: "faceid_unavailable")
        }
        let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: account,
                                kSecAttrAccessControl as String: access, kSecValueData as String: Data(token.utf8)]
        let status = SecItemAdd(q as CFDictionary, nil)
        guard status == errSecSuccess else { throw APIError(status: Int(status), code: "faceid_unavailable") }
    }

    /// Asks for her face; nil if she cancels. The face is checked first with
    /// LAContext and that context opens the item, so the prompt always shows
    /// (the simulator's keychain does not enforce the access control by itself).
    static func read() async -> String? {
        let ctx = LAContext()
        guard (try? await ctx.evaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, localizedReason: "Entrar a SLOU")) == true else { return nil }
        return await Task.detached {
            let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: account,
                                    kSecReturnData as String: true, kSecUseAuthenticationContext as String: ctx]
            var out: AnyObject?
            guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let data = out as? Data else { return nil }
            return String(data: data, encoding: .utf8)
        }.value
    }

    static func remove() {
        SecItemDelete([kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: account] as CFDictionary)
    }

    private struct Issued: Decodable { let token: String }

    /// After she says yes: the server issues a 90-day token for this device.
    static func enroll() async throws {
        let r = try await API.shared.post("/auth/device/register", body: ["deviceId": deviceId, "name": UIDevice.current.name], as: Issued.self)
        try save(r.token)
    }

    /// Off: forget it here and on the server.
    static func forget() async throws {
        remove()
        try await API.shared.post("/auth/device/forget", body: ["deviceId": deviceId])
    }

    /// Face ID passed: trade the token for a session. A token the server no longer knows is dropped.
    static func signIn() async throws -> Bool {
        guard let token = await read() else { return false }
        do {
            try await API.shared.post("/auth/device", body: ["token": token])
            return true
        } catch let e as APIError where e.status == 401 {
            remove()
            throw e
        }
    }
}

// Cuenta (and the staff menu): switch Face ID on or off for this iPhone.
struct FaceIDToggle: View {
    @State private var on = FaceID.saved
    @State private var error: String?
    var body: some View {
        if FaceID.available {
            Toggle(isOn: Binding(get: { on }, set: { want in Task { await set(want) } })) { Label("Entrar con Face ID", systemImage: "faceid") }
            if let error { Text(error).font(.footnote).foregroundStyle(Color.danger) }
        }
    }
    private func set(_ want: Bool) async {
        do {
            if want { try await FaceID.enroll() } else { try? await FaceID.forget() }
            on = FaceID.saved; error = nil
        } catch { self.error = "No se pudo activar Face ID."; on = FaceID.saved }
    }
}

// The question after signing in, once per device.
struct FaceIDOffer: ViewModifier {
    @EnvironmentObject var model: AppModel
    @State private var error: String?

    func body(content: Content) -> some View {
        content
            .alert("¿Entrar con Face ID la próxima vez?", isPresented: $model.offerFaceID) {
                Button("Sí, usar Face ID") { Task { await enroll() } }
                Button("Ahora no", role: .cancel) {}
            } message: { Text("Tu sesión queda guardada en este iPhone y solo se abre con tu cara.") }
            .alert("Face ID", isPresented: Binding(get: { error != nil }, set: { if !$0 { error = nil } })) {
                Button("OK", role: .cancel) {}
            } message: { Text(error ?? "") }
            #if DEBUG
            .task(id: model.offerFaceID) {
                // Changing the id cancels this task, so the enrollment runs on its own.
                if model.offerFaceID, ProcessInfo.processInfo.environment["SLOU_FACEID"] == "enroll" { model.offerFaceID = false; Task { await enroll() } }
            }
            #endif
    }

    private func enroll() async {
        do { try await FaceID.enroll() } catch {
            self.error = "No se pudo activar Face ID. Intenta desde Cuenta más tarde."
            NSLog("SLOU Face ID enroll failed: %@", String(describing: error))
        }
    }
}
extension View { func faceIDOffer() -> some View { modifier(FaceIDOffer()) } }
