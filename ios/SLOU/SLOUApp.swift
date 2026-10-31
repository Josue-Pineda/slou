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
            HomeView().tabItem { Label { Text("Inicio") } icon: { Image(uiImage: ReformerIcon.image).renderingMode(.template) } }.tag("inicio")
            BookView().tabItem { Label("Reservar", systemImage: "calendar.badge.plus") }.tag("reservar")
            NavigationStack { ClientPackagesView() }.tabItem { Label("Paquetes", systemImage: "ticket") }.tag("paquetes")
            NavigationStack { CommunityView() }.tabItem { Label("Comunidad", systemImage: "bubble.left.and.bubble.right") }.tag("comunidad")
            AccountView().tabItem { Label("Perfil", systemImage: "person.crop.circle") }.tag("cuenta")
        }
        // A tapped reminder opens its tab (Mis clases), even from a cold start.
        .onChange(of: reminders.openTab, initial: true) { _, open in
            guard let open else { return }
            // "clases" (a class reminder) opens Mis clases inside Reservar.
            if open == "clases" { model.tab = "reservar"; model.showMine = true }
            else if open == "tarjeta" { model.tab = "cuenta"; model.showCode = true }
            else { model.tab = open }
            reminders.openTab = nil
            Task { await model.refreshSchedule() }
        }
        .sheet(isPresented: $model.showCode) { CardView() }
        .task { await reminders.refreshOnLaunch() }
    }
}


// A small side-view Reformer keeps the tab recognizable at native icon size.
enum ReformerIcon {
    static let image: UIImage = UIGraphicsImageRenderer(size: CGSize(width: 28, height: 24)).image { context in
        let c = context.cgContext
        c.setStrokeColor(UIColor.black.cgColor)
        c.setLineWidth(1.8)
        c.setLineCap(.round)
        c.setLineJoin(.round)
        c.stroke(CGRect(x: 3, y: 10, width: 21, height: 5))
        c.stroke(CGRect(x: 8, y: 7, width: 10, height: 3))
        c.move(to: CGPoint(x: 5, y: 15)); c.addLine(to: CGPoint(x: 4, y: 20))
        c.move(to: CGPoint(x: 22, y: 15)); c.addLine(to: CGPoint(x: 23, y: 20))
        c.move(to: CGPoint(x: 24, y: 10)); c.addLine(to: CGPoint(x: 25, y: 4)); c.addLine(to: CGPoint(x: 22, y: 4))
        c.move(to: CGPoint(x: 3, y: 10)); c.addLine(to: CGPoint(x: 2, y: 7))
        c.strokePath()
    }
}
