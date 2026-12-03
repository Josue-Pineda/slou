import SwiftUI

// Who is signed in and the data every tab shares. One place loads it so the
// tabs stay in sync after a booking or a cancellation.
@MainActor
final class AppModel: ObservableObject {
    enum Phase { case loading, signedOut, signedIn, kiosk }

    @Published var phase: Phase = .loading
    @Published var me: Me?
    @Published var schedule: Schedule?
    @Published var forSale: ForSale?
    @Published var pendingClassToBook: Schedule.Klass?
    @Published var notifyNudges = true
    @Published var error: String?
    @Published var tab = "inicio"
    @Published var showMine = false
    /// Ask "¿Entrar con Face ID la próxima vez?" once she is in.
    @Published var offerFaceID = false
    #if DEBUG
    private static var debugHooksDone = false   // the launch hooks run once, not on every start()
    #endif

    func start() async {
        #if DEBUG
        defer { Self.debugHooksDone = true }
        // Unattended checks in the simulator, against a server with dev login:
        // SIMCTL_CHILD_SLOU_DEV_LOGIN=admin@slou.test SIMCTL_CHILD_SLOU_TAB=nomina xcrun simctl launch booted mx.com.sloustudio.app
        let env = Self.debugHooksDone ? [:] : ProcessInfo.processInfo.environment
        // SLOU_CLEAR_SESSION=1 drops the cookie (to land on the welcome screen, e.g. for Face ID);
        // SLOU_CODE_LOGIN=<email> signs in with an email code the dev server hands back.
        if env["SLOU_CLEAR_SESSION"] == "1" { await API.shared.clearSession() }
        if let email = env["SLOU_DEV_LOGIN"] { _ = try? await API.shared.post("/auth/dev", body: ["email": email]) }
        if let email = env["SLOU_CODE_LOGIN"], let sent = try? await API.shared.post("/auth/code/send", body: ["channel": "email", "to": email], as: DevCode.self),
           let code = sent.devCode {
            _ = try? await API.shared.post("/auth/code/verify", body: ["channel": "email", "to": email, "code": code], as: SignInResult.self)
            offerFaceID = FaceID.available && !FaceID.saved
        }
        if let t = env["SLOU_TAB"] { tab = t }
        #endif
        // A shared device must never fall back into a cached staff account.
        if UserDefaults.standard.bool(forKey: "slouKioskActive") {
            me = nil; schedule = nil; offerFaceID = false; phase = .kiosk
            return
        }
        if (try? await API.shared.get("/kiosk", as: KioskInfo.self)) != nil {
            UserDefaults.standard.set(true, forKey: "slouKioskActive")
            me = nil; schedule = nil; offerFaceID = false; phase = .kiosk
            return
        }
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
        do {
            let loaded = try await API.shared.get("/me/schedule", as: Schedule.self)
            schedule = loaded
            if let nudges = loaded.notifyNudges { notifyNudges = nudges }
            error = nil
        } catch { self.error = error.localizedDescription }
        if let sale = try? await API.shared.get("/me/packages/for-sale", as: ForSale.self) { forSale = sale }
        await NearStudio.shared.schedule(next: todaysClass)
    }

    private struct PreferencesBody: Encodable { let weeklyGoal: Int?; let notifyNudges: Bool? }

    func updatePreferences(weeklyGoal: Int? = nil, notifyNudges: Bool? = nil) async throws {
        try await API.shared.patch("/me/preferences", body: PreferencesBody(weeklyGoal: weeklyGoal, notifyNudges: notifyNudges))
        if let notifyNudges { self.notifyNudges = notifyNudges }
    }

    func signOut() async {
        await Reminders.shared.disable()   // this phone stops getting her reminders
        // Signing out also drops this iPhone's Face ID token, here and on the server.
        _ = try? await API.shared.post("/auth/logout", body: ["deviceId": FaceID.deviceId])
        FaceID.remove()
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

#if DEBUG
private struct DevCode: Decodable { let devCode: String? }
#endif
