import SwiftUI
import UserNotifications

// Class reminders on the iPhone (APNs). The server decides when to send them;
// the app asks permission, hands over its device token, and opens Mis clases
// when she taps one.
final class AppDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        UNUserNotificationCenter.current().delegate = self
        return true
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        let token = deviceToken.map { String(format: "%02x", $0) }.joined()
        Task { await Reminders.shared.registered(token) }
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        Task { @MainActor in Reminders.shared.failed(error) }
    }

    // A reminder that arrives with the app open still shows as a banner.
    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        [.banner, .sound]
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
        let tab = response.notification.request.content.userInfo["tab"] as? String
        await MainActor.run { Reminders.shared.openTab = tab ?? "clases" }
    }
}

@MainActor
final class Reminders: ObservableObject {
    static let shared = Reminders()

    @Published private(set) var on = UserDefaults.standard.string(forKey: tokenKey) != nil
    @Published var status: String?
    @Published var openTab: String?

    private static let tokenKey = "apnsToken"
    private var token: String? {
        get { UserDefaults.standard.string(forKey: Self.tokenKey) }
        set { UserDefaults.standard.set(newValue, forKey: Self.tokenKey); on = newValue != nil }
    }
    private var waiting: CheckedContinuation<String, Error>?

    // Xcode builds talk to the APNs sandbox; TestFlight and the App Store to production.
    #if DEBUG
    private static let sandbox = true
    #else
    private static let sandbox = false
    #endif

    private struct TokenBody: Encodable { let token: String; let sandbox: Bool }
    private struct TestResult: Decodable { let sent: Int; let apns: Bool }

    func enable() async {
        status = nil
        do {
            guard try await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) else {
                status = "Activa las notificaciones de SLOU en Ajustes del iPhone."
                return
            }
            let fresh = try await withCheckedThrowingContinuation { (c: CheckedContinuation<String, Error>) in
                waiting = c
                UIApplication.shared.registerForRemoteNotifications()
            }
            try await API.shared.post("/me/push/ios", body: TokenBody(token: fresh, sandbox: Self.sandbox))
            token = fresh
        } catch let e as APIError {
            status = e.localizedDescription
        } catch {
            status = "Este iPhone no pudo activar las notificaciones (\(error.localizedDescription))."
        }
    }

    func disable() async {
        if let t = token { _ = try? await API.shared.post("/me/push/ios/off", body: ["token": t]) }
        token = nil
        status = nil
    }

    func test() async {
        do {
            let r = try await API.shared.post("/me/push/test", body: Optional<[String: String]>.none, as: TestResult.self)
            status = !r.apns ? "Las notificaciones del iPhone se activan cuando el estudio conecte su cuenta de Apple."
                : r.sent > 0 ? "Enviada. Debe llegar en unos segundos." : "No se pudo enviar. Apaga y vuelve a prender los recordatorios."
        } catch { status = error.localizedDescription }
    }

    // On every launch: Apple can hand out a new token (restore, reinstall); if
    // she turned notifications off in Settings, stop sending to this phone.
    func refreshOnLaunch() async {
        guard on else { return }
        let settings = await UNUserNotificationCenter.current().notificationSettings()
        if settings.authorizationStatus == .denied { await disable() }
        else { UIApplication.shared.registerForRemoteNotifications() }
    }

    func registered(_ fresh: String) async {
        if let w = waiting { waiting = nil; w.resume(returning: fresh); return }
        guard on, fresh != token else { return }
        if (try? await API.shared.post("/me/push/ios", body: TokenBody(token: fresh, sandbox: Self.sandbox))) != nil { token = fresh }
    }

    func failed(_ error: Error) {
        waiting?.resume(throwing: error)
        waiting = nil
    }
}
