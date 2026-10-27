import Foundation

// The same API the web app uses (worker/), with the same session cookie: the
// app is one more client of the studio's backend, not a copy of its data.
enum APIConfig {
    static let base = URL(string: override ?? "https://slou-loyalty.slou-loyalty.workers.dev")!

    // Debug builds can point at a local server: SLOU_API_BASE in the launch
    // environment, or saved in the app's defaults so it survives launches the
    // system makes (a tapped notification):
    // xcrun simctl spawn booted defaults write mx.com.sloustudio.app SLOU_API_BASE http://localhost:5173
    #if DEBUG
    private static let override = ProcessInfo.processInfo.environment["SLOU_API_BASE"] ?? UserDefaults.standard.string(forKey: "SLOU_API_BASE")
    #else
    private static let override: String? = nil
    #endif
}

struct APIError: LocalizedError {
    let status: Int
    let code: String
    var errorDescription: String? { APIError.messages[code] ?? "Algo salió mal (\(code)). Intenta de nuevo." }

    static let messages: [String: String] = [
        "no_credits": "No tienes clases disponibles en tu paquete para ese día.",
        "class_full": "La clase está llena.",
        "bed_taken": "Alguien acaba de tomar esa cama. Elige otra.",
        "already_booked": "Ya estás en esta clase.",
        "booking_closed": "Por ahora las reservas se hacen en recepción o en Fitune.",
        "too_far_ahead": "Esa clase todavía no abre reservas.",
        "class_started": "Esa clase ya empezó.",
        "weekly_limit": "Llegaste a tu límite de clases de la semana.",
        "platform_full": "Ya no hay lugares para tu plataforma en esta clase.",
        "invalid_phone": "Revisa tu teléfono: 10 dígitos.",
        "invalid_email": "Revisa tu correo.",
        "invalid_name": "Escribe tu nombre y apellido.",
        "privacy_required": "Necesitamos que aceptes el aviso de privacidad.",
        "phone_taken": "Ese teléfono ya tiene una cuenta. Pide en recepción tu código para entrar.",
        "email_taken": "Ese correo ya tiene una cuenta. Pide en recepción tu código para entrar.",
        "invalid_token": "Ese código no es válido o ya se usó. Pide uno nuevo en recepción.",
        "bot_check_failed": "No pudimos verificar el registro. Regístrate en recepción.",
        "attest_unsupported": "Este dispositivo no puede verificar la app. Crea tu cuenta en recepción.",
        "attest_failed": "No pudimos verificar la app con Apple. Intenta de nuevo en un momento.",
        "offline": "Sin conexión. Revisa tu internet.",
    ]
}

actor API {
    static let shared = API()

    private let session: URLSession = {
        let config = URLSessionConfiguration.default
        config.httpCookieStorage = .shared          // the session cookie survives app restarts
        config.httpCookieAcceptPolicy = .always
        config.timeoutIntervalForRequest = 20
        return URLSession(configuration: config)
    }()

    private let decoder = JSONDecoder()

    func get<T: Decodable>(_ path: String, as: T.Type = T.self) async throws -> T {
        try await send(path, method: "GET", body: Optional<[String: String]>.none)
    }

    func post<T: Decodable, B: Encodable>(_ path: String, body: B?, as: T.Type = T.self) async throws -> T {
        try await send(path, method: "POST", body: body)
    }

    @discardableResult
    func post<B: Encodable>(_ path: String, body: B?) async throws -> Empty {
        try await send(path, method: "POST", body: body)
    }

    struct Empty: Decodable {}

    private func send<T: Decodable, B: Encodable>(_ path: String, method: String, body: B?) async throws -> T {
        var request = URLRequest(url: APIConfig.base.appending(path: "api" + path))
        request.httpMethod = method
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        // The server only accepts writes from its own origin (CSRF guard for browsers).
        request.setValue(APIConfig.base.absoluteString, forHTTPHeaderField: "Origin")
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONEncoder().encode(body)
        }
        let data: Data, response: URLResponse
        do { (data, response) = try await session.data(for: request) }
        catch { throw APIError(status: 0, code: "offline") }
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else {
            let code = (try? decoder.decode([String: String].self, from: data))?["error"] ?? "http_\(status)"
            throw APIError(status: status, code: code)
        }
        if T.self == Empty.self { return Empty() as! T }
        return try decoder.decode(T.self, from: data)
    }

    func clearSession() {
        HTTPCookieStorage.shared.cookies(for: APIConfig.base)?.forEach { HTTPCookieStorage.shared.deleteCookie($0) }
    }
}
