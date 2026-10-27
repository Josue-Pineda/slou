import SwiftUI

@main
struct SLOUApp: App {
    @StateObject private var model = AppModel()

    var body: some Scene {
        WindowGroup {
            Group {
                switch model.phase {
                case .loading: SplashView()
                case .signedOut: WelcomeView()
                case .signedIn: MainTabs()
                }
            }
            .environmentObject(model)
            .tint(.ink)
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
    var body: some View {
        TabView {
            HomeView().tabItem { Label("Inicio", systemImage: "house") }
            BookView().tabItem { Label("Reservar", systemImage: "calendar.badge.plus") }
            MyClassesView().tabItem { Label("Mis clases", systemImage: "figure.pilates") }
            CardView().tabItem { Label("Tarjeta", systemImage: "qrcode") }
            AccountView().tabItem { Label("Cuenta", systemImage: "person.crop.circle") }
        }
    }
}
