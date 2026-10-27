import SwiftUI

// Who is signed in and the data every tab shares. One place loads it so the
// tabs stay in sync after a booking or a cancellation.
@MainActor
final class AppModel: ObservableObject {
    enum Phase { case loading, signedOut, signedIn }

    @Published var phase: Phase = .loading
    @Published var me: Me?
    @Published var schedule: Schedule?
    @Published var error: String?
    @Published var tab = "inicio"
    @Published var showMine = false

    func start() async {
        #if DEBUG
        // Unattended checks in the simulator, against a server with dev login:
        // SIMCTL_CHILD_SLOU_DEV_LOGIN=admin@slou.test SIMCTL_CHILD_SLOU_TAB=nomina xcrun simctl launch booted mx.com.sloustudio.app
        let env = ProcessInfo.processInfo.environment
        if let email = env["SLOU_DEV_LOGIN"] { _ = try? await API.shared.post("/auth/dev", body: ["email": email]) }
        if let t = env["SLOU_TAB"] { tab = t }
        #endif
        do {
            me = try await API.shared.get("/me", as: Me.self)
            phase = .signedIn
            if !isStaff { await refreshSchedule() }
        } catch let e as APIError where e.status == 401 || e.status == 403 {
            phase = .signedOut
        } catch {
            self.error = error.localizedDescription
            phase = me == nil ? .signedOut : .signedIn
        }
    }

    func refresh() async {
        if let fresh = try? await API.shared.get("/me", as: Me.self) { me = fresh }
        await refreshSchedule()
    }

    func refreshSchedule() async {
        do { schedule = try await API.shared.get("/me/schedule", as: Schedule.self) }
        catch { self.error = error.localizedDescription }
        await NearStudio.shared.schedule(next: todaysClass)
    }

    func signOut() async {
        await Reminders.shared.disable()   // this phone stops getting her reminders
        _ = try? await API.shared.post("/auth/logout", body: Optional<[String: String]>.none)
        await API.shared.clearSession()
        me = nil; schedule = nil
        phase = .signedOut
    }

    /// Reception and admins get the staff app; everyone else the client app.
    var isStaff: Bool { me?.user.role == "staff" || me?.user.role == "admin" }

    /// Her class today, for the "Llegaste a SLOU" notification.
    var todaysClass: (time: String, bed: Int?)? {
        let f = DateFormatter(); f.dateFormat = "yyyy-MM-dd"; f.locale = Locale(identifier: "en_US_POSIX")
        return nextBooking.flatMap { $0.date == f.string(from: .now) ? ($0.time, $0.bed) : nil }
    }

    /// The next class she has a bed in.
    var nextBooking: Schedule.Booking? {
        schedule?.bookings.filter { $0.status == "booked" }.sorted { ($0.date, $0.time) < ($1.date, $1.time) }.first
    }

    /// The package her next booking would use: valid and with classes left.
    var currentPack: Schedule.Pack? {
        schedule?.packages.first { $0.left == nil || ($0.left ?? 0) > 0 }
    }
}
