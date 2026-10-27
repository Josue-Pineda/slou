import AuthenticationServices
import CryptoKit
import SwiftUI

// Reception and admins sign in with their Google account, as on the web.
// OAuth with PKCE in the system browser sheet (no Google SDK): the app's own
// "iOS" client in Google Cloud returns a code, the code buys an ID token, and
// /auth/google turns the token into the same session the web uses.
@MainActor
final class GoogleSignIn: NSObject, ASWebAuthenticationPresentationContextProviding {
    private var session: ASWebAuthenticationSession?

    nonisolated func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        MainActor.assumeIsolated {
            UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow }.first ?? ASPresentationAnchor()
        }
    }

    /// Returns nil when she closes the sheet.
    func idToken(clientId: String) async throws -> String? {
        // "123-abc.apps.googleusercontent.com" → "com.googleusercontent.apps.123-abc"
        let scheme = clientId.split(separator: ".").reversed().joined(separator: ".")
        let redirect = "\(scheme):/oauth2redirect"
        let verifier = Self.base64url(Data((0..<32).map { _ in UInt8.random(in: 0...255) }))
        let challenge = Self.base64url(Data(SHA256.hash(data: Data(verifier.utf8))))
        let state = UUID().uuidString

        var auth = URLComponents(string: "https://accounts.google.com/o/oauth2/v2/auth")!
        auth.queryItems = [
            .init(name: "client_id", value: clientId), .init(name: "redirect_uri", value: redirect),
            .init(name: "response_type", value: "code"), .init(name: "scope", value: "openid email profile"),
            .init(name: "code_challenge", value: challenge), .init(name: "code_challenge_method", value: "S256"),
            .init(name: "state", value: state), .init(name: "prompt", value: "select_account"),
        ]

        let callback: URL
        do {
            callback = try await withCheckedThrowingContinuation { (c: CheckedContinuation<URL, Error>) in
                let s = ASWebAuthenticationSession(url: auth.url!, callbackURLScheme: scheme) { url, error in
                    if let url { c.resume(returning: url) } else { c.resume(throwing: error ?? URLError(.cancelled)) }
                }
                s.presentationContextProvider = self
                session = s
                s.start()
            }
        } catch let e as ASWebAuthenticationSessionError where e.code == .canceledLogin {
            return nil
        }
        session = nil

        let items = URLComponents(url: callback, resolvingAgainstBaseURL: false)?.queryItems ?? []
        guard items.first(where: { $0.name == "state" })?.value == state,
              let code = items.first(where: { $0.name == "code" })?.value else { throw APIError(status: 0, code: "google_failed") }

        var request = URLRequest(url: URL(string: "https://oauth2.googleapis.com/token")!)
        request.httpMethod = "POST"
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        var form = URLComponents()
        form.queryItems = [
            .init(name: "code", value: code), .init(name: "client_id", value: clientId), .init(name: "redirect_uri", value: redirect),
            .init(name: "grant_type", value: "authorization_code"), .init(name: "code_verifier", value: verifier),
        ]
        request.httpBody = form.percentEncodedQuery?.data(using: .utf8)
        let (data, _) = try await URLSession.shared.data(for: request)
        guard let token = (try? JSONDecoder().decode([String: String?].self, from: data))?["id_token"] ?? nil else {
            throw APIError(status: 0, code: "google_failed")
        }
        return token
    }

    private static func base64url(_ d: Data) -> String {
        d.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }
}

struct StaffConfig: Decodable { let googleIosClientId: String?; let devLogin: Bool? }

struct StaffLoginView: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.dismiss) private var dismiss
    @State private var config: StaffConfig?
    @State private var busy = false
    @State private var error: String?
    @State private var devEmail = "admin@slou.test"
    @State private var google = GoogleSignIn()

    var body: some View {
        Form {
            Section {
                Text("Para recepción y administración. Entra con la cuenta de Google que el estudio dio de alta.")
                    .foregroundStyle(Color.bodyText)
            }
            if let id = config?.googleIosClientId {
                Section {
                    Button(busy ? "Entrando…" : "Entrar con Google") { Task { await signIn(clientId: id) } }.disabled(busy)
                }
            } else if config != nil {
                Section { Text("El acceso del equipo desde la app todavía no está activado. Usa la administración web.").foregroundStyle(Color.muted) }
            }
            #if DEBUG
            if config?.devLogin == true {
                Section("Servidor de desarrollo") {
                    TextField("Correo", text: $devEmail).textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.emailAddress)
                    Button("Entrar sin Google") { Task { await devSignIn() } }
                }
            }
            #endif
            if let error { Section { Text(error).foregroundStyle(Color.danger) } }
        }
        .scrollContentBackground(.hidden).background(Color.page)
        .navigationTitle("Equipo SLOU")
        .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cerrar") { dismiss() } } }
        .task { config = try? await API.shared.get("/config", as: StaffConfig.self) }
    }

    private func signIn(clientId: String) async {
        busy = true; error = nil
        do {
            if let token = try await google.idToken(clientId: clientId) {
                try await API.shared.post("/auth/google", body: ["credential": token])
                await model.start()
            }
        } catch { self.error = error.localizedDescription }
        busy = false
    }

    private func devSignIn() async {
        do {
            try await API.shared.post("/auth/dev", body: ["email": devEmail])
            await model.start()
        } catch { self.error = error.localizedDescription }
    }
}
