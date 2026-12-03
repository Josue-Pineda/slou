import Foundation

// The same API the web app uses (worker/), with the same session cookie: the
// app is one more client of the studio's backend, not a copy of its data.
enum APIConfig {
    static let base = URL(string: override ?? "https://slou.jpblabs.workers.dev")!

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
        "bed_taken": "La disponibilidad cambió. Intenta reservar de nuevo.",
        "already_booked": "Ya estás en esta clase.",
        "booking_closed": "Por ahora las reservas se hacen en recepción o en Fitune.",
        "first_time_used": "El First Time es solo una vez por persona. Elige otro paquete.",
        "product_not_for_sale": "Ese paquete ya no se vende en línea.",
        "payment_provider_error": "No pudimos abrir el pago. Intenta de nuevo en un momento.",
        "online_sales_off": "La compra en línea no está disponible por ahora.",
        "too_far_ahead": "Esa clase todavía no abre reservas.",
        "class_started": "Esa clase ya empezó.",
        "weekly_limit": "Llegaste a tu límite de clases de la semana.",
        "platform_full": "Ya no hay lugares para tu plataforma en esta clase.",
        "invalid_phone": "Revisa tu teléfono: 10 dígitos.",
        "invalid_email": "Revisa tu correo.",
        "catalog_not_found": "Este registro ya no está disponible. Actualiza la lista.",
        "catalog_name_exists": "Ese nombre ya corresponde a otro registro. Elige uno distinto.",
        "invalid_scheme": "Elige cómo se le paga.",
        "invalid_rate": "Escribe el monto de la tarifa.",
        "teacher_exists": "Ya hay una maestra con ese nombre.",
        "teacher_linked": "Esta maestra tiene historial o asignaciones. Desactívala para conservar sus datos.",
        "teacher_not_found": "Esta maestra ya no está disponible.",
        "invalid_class_type": "Selecciona un tipo de clase activo del catálogo.",
        "catalog_exists": "Ese nombre ya está en uso. Elige otro.",
        "default_required": "Esta opción predeterminada debe permanecer activa.",
        "invalid_name": "Escribe tu nombre y apellido.",
        "privacy_required": "Necesitamos que aceptes el aviso de privacidad.",
        "phone_taken": "Ese teléfono ya tiene una cuenta. Entra con tu correo.",
        "email_taken": "Ese correo ya tiene una cuenta. Entra con un código por correo o recupera tu contraseña.",
        "invalid_token": "El token no es válido. Vuelve a intentarlo.",
        "bot_check_failed": "No pudimos verificar el registro. Regístrate en recepción.",
        "attest_unsupported": "Este dispositivo no puede verificar la app. Crea tu cuenta en recepción.",
        "attest_failed": "No pudimos verificar la app con Apple. Intenta de nuevo en un momento.",
        "no_booking_now": "No tiene una clase reservada en este momento.",
        "member_not_found": "No encontramos esa clienta.",
        "not_staff": "Esa cuenta de Google no es del equipo SLOU.",
        "invalid_credential": "Google no confirmó la cuenta. Intenta de nuevo.",
        "google_failed": "No se pudo entrar con Google. Intenta de nuevo.",
        "empty_sale": "Agrega al menos un producto.",
        "payment_required": "Elige cómo pagó.",
        "not_enough_stamps": "Ya no tiene smoothie gratis disponible.",
        "reward_needs_customer": "Elige a la clienta para canjear su premio.",
        "package_needs_customer": "Elige a la clienta para venderle un paquete.",
        "cannot_stamp_self": "No puedes venderte a ti misma con sellos.",
        "forbidden": "Tu cuenta no tiene permiso para esto.",
        "comment_blocked": "Tu comentario tiene palabras que no van con la comunidad.",
        "community_banned": "Tu cuenta ya no puede comentar. Escríbenos si crees que es un error.",
        "too_many_comments": "Vas muy rápido. Intenta comentar en un rato.",
        "invalid_comment": "Escribe un comentario de hasta 500 caracteres.",
        "cannot_change": "Esa reserva ya no se puede cambiar.",
        "invalid_image": "Esa imagen no se pudo leer. Prueba con otra foto.",
        "image_too_large": "La foto es muy pesada. Prueba con otra.",
        "too_many_images": "Máximo 4 fotos por publicación.",
        "invalid_password_login": "El correo o la contraseña no son correctos.",
        "invalid_new_password": "Usa una contraseña de entre 15 y 128 caracteres.",
        "invalid_code": "Ese código no es correcto. Revisa el correo e intenta de nuevo.",
        "code_expired": "Ese código venció o ya se usó. Pide uno nuevo.",
        "too_many_attempts": "Demasiados intentos. Espera unos minutos antes de volver a intentar.",
        "too_many_codes": "Has pedido varios códigos. Espera unos minutos antes de pedir otro.",
        "send_failed": "No pudimos enviar el código. Intenta de nuevo en un momento.",
        "channel_off": "Esta opción de acceso no está disponible por ahora.",
        "invalid_passkey": "No se pudo leer la Passkey. Intenta de nuevo.",
        "challenge_expired": "La verificación venció. Intenta de nuevo.",
        "passkey_verify_failed": "No se pudo verificar tu Passkey. Intenta de nuevo.",
        "passkey_not_found": "Esa Passkey ya no está registrada en SLOU.",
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

    @discardableResult
    func put<B: Encodable>(_ path: String, body: B) async throws -> Empty {
        try await send(path, method: "PUT", body: body)
    }

    @discardableResult
    func patch<B: Encodable>(_ path: String, body: B) async throws -> Empty {
        try await send(path, method: "PATCH", body: body)
    }

    @discardableResult
    func delete(_ path: String) async throws -> Empty {
        try await send(path, method: "DELETE", body: Optional<[String: String]>.none)
    }

    /// Sends raw bytes (a photo) and decodes the JSON answer.
    func upload<T: Decodable>(_ path: String, data: Data, mime: String, as: T.Type) async throws -> T {
        var request = URLRequest(url: URL(string: "api" + path, relativeTo: APIConfig.base)!.absoluteURL)
        request.httpMethod = "POST"
        request.setValue(mime, forHTTPHeaderField: "Content-Type")
        request.setValue(APIConfig.base.absoluteString, forHTTPHeaderField: "Origin")
        request.httpBody = data
        let (body, response): (Data, URLResponse)
        do { (body, response) = try await session.data(for: request) } catch { throw APIError(status: 0, code: "offline") }
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else {
            throw APIError(status: status, code: (try? decoder.decode([String: String].self, from: body))?["error"] ?? "http_\(status)")
        }
        return try decoder.decode(T.self, from: body)
    }

    struct Empty: Decodable {}

    private func send<T: Decodable, B: Encodable>(_ path: String, method: String, body: B?) async throws -> T {
        // Resolved as a string so a query ("?date=…") stays a query.
        var request = URLRequest(url: URL(string: "api" + path, relativeTo: APIConfig.base)!.absoluteURL)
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
