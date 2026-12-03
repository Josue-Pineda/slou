import SwiftUI

@main
struct SLOUApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var delegate
    @StateObject private var model = AppModel()

    init() { Appearance.apply() }

    var body: some Scene {
        WindowGroup {
            Group {
                switch model.phase {
                case .loading: SplashView()
                case .kiosk: KioskView()
                case .signedOut: WelcomeView()
                case .signedIn: if model.isStaff { StaffTabs() } else { MainTabs() }
                }
            }
            .faceIDOffer()
            .environmentObject(model)
            .tint(.ink)
            .preferredColorScheme(.light)
            .task { await model.start() }
        }
    }
}

struct SplashView: View {
    var body: some View {
        ZStack { Color.page.ignoresSafeArea(); Logo(height: 44) }
    }
}

struct MainTabs: View {
    @EnvironmentObject var model: AppModel
    @ObservedObject private var reminders = Reminders.shared

    var body: some View {
        TabView(selection: $model.tab) {
            HomeView().tabItem { Label { Text("Inicio") } icon: { Image(uiImage: PilatesSymbol.home.image).renderingMode(.template) } }.tag("inicio")
            BookView().tabItem { Label { Text("Reservar") } icon: { Image(uiImage: PilatesSymbol.booking.image).renderingMode(.template) } }.tag("reservar")
            NavigationStack { ClientPackagesView() }.tabItem { Label { Text("Paquetes") } icon: { Image(uiImage: PilatesSymbol.packages.image).renderingMode(.template) } }.tag("paquetes")
            NavigationStack { CommunityView() }.tabItem { Label("Comunidad", systemImage: "bubble.left.and.bubble.right") }.tag("comunidad")
            AccountView().tabItem { Label("Perfil", systemImage: "person.crop.circle") }.tag("cuenta")
        }
        // A tapped reminder opens its tab (Mis clases), even from a cold start.
        .onChange(of: reminders.openTab, initial: true) { _, open in
            guard let open else { return }
            // "clases" (a class reminder) opens Mis clases inside Reservar.
            if open == "clases" || open == "tarjeta" { model.tab = "reservar"; model.showMine = true }
            else if open == "reservar" { model.tab = "reservar"; model.showMine = false }
            else { model.tab = open }
            reminders.openTab = nil
            Task { await model.refreshSchedule() }
        }
        .task { await reminders.refreshOnLaunch() }
    }
}
