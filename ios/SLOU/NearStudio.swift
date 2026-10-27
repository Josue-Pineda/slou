import CoreLocation
import UserNotifications

// "Llegaste a SLOU": a notification when she arrives at the studio, with her
// class and bed, so the card is ready at the counter. iOS watches the area
// itself (a location trigger); the app never tracks or sends her location, and
// it only needs "while using the app" permission.
@MainActor
final class NearStudio: NSObject, ObservableObject, CLLocationManagerDelegate {
    static let shared = NearStudio()
    // SLOU Studio, from the map on the public site (src/site/content.ts).
    static let studio = CLLocationCoordinate2D(latitude: 19.3763924, longitude: -99.178091)
    private static let requestId = "near-slou"
    private static let key = "nearStudio"

    @Published private(set) var on = UserDefaults.standard.bool(forKey: key)
    @Published var status: String?
    private let manager = CLLocationManager()
    private var waiting: CheckedContinuation<CLAuthorizationStatus, Never>?

    override init() {
        super.init()
        manager.delegate = self
    }

    func enable(next: (time: String, bed: Int?)?) async {
        status = nil
        let notifications = try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound])
        guard notifications == true else { status = "Activa las notificaciones de SLOU en Ajustes del iPhone."; return }
        var auth = manager.authorizationStatus
        if auth == .notDetermined {
            auth = await withCheckedContinuation { c in waiting = c; manager.requestWhenInUseAuthorization() }
        }
        guard auth == .authorizedWhenInUse || auth == .authorizedAlways else {
            status = "Permite la ubicación de SLOU en Ajustes para avisarte al llegar."
            return
        }
        UserDefaults.standard.set(true, forKey: Self.key)
        on = true
        await schedule(next: next)
    }

    func disable() {
        UNUserNotificationCenter.current().removePendingNotificationRequests(withIdentifiers: [Self.requestId])
        UserDefaults.standard.set(false, forKey: Self.key)
        on = false
        status = nil
    }

    /// Rewrites the message with her next class; called whenever her bookings change.
    func schedule(next: (time: String, bed: Int?)?) async {
        guard on else { return }
        let content = UNMutableNotificationContent()
        content.title = "Llegaste a SLOU"
        if let next {
            content.body = "Tu clase es a las \(Fmt.time(next.time))\(next.bed.map { ", cama \($0)" } ?? ""). Muestra tu tarjeta en recepción."
        } else {
            content.body = "Muestra tu tarjeta en recepción para sumar tus sellos."
        }
        content.sound = .default
        content.userInfo = ["tab": "tarjeta"]
        let region = CLCircularRegion(center: Self.studio, radius: 150, identifier: Self.requestId)
        region.notifyOnEntry = true
        region.notifyOnExit = false
        let request = UNNotificationRequest(identifier: Self.requestId, content: content, trigger: UNLocationNotificationTrigger(region: region, repeats: true))
        try? await UNUserNotificationCenter.current().add(request)
    }

    nonisolated func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        let s = manager.authorizationStatus
        Task { @MainActor in
            guard s != .notDetermined, let w = waiting else { return }
            waiting = nil
            w.resume(returning: s)
        }
    }
}
