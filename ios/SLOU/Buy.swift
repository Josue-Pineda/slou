import SafariServices
import SwiftUI

// Comprar paquete: the packages sold online (worker/stripe.ts). The server
// prices the package and opens a Stripe Checkout page; it shows in Safari's
// sheet, so Apple Pay works and card data never touches the app.
struct ForSale: Decodable {
    let enabled: Bool
    let url: String?
    let recommendedId: String?
    let packages: [Pack]

    struct Pack: Decodable, Identifiable {
        let id: String
        let name: String
        let priceCents: Int
        let credits: Int?
        let days: Int?
        let description: String?
        let firstTime: Bool
        let pricePerClassCents: Int?
        let savingsPct: Int?
        let badge: String?
        let rulesTags: [String]?

        var terms: String {
            let classes = credits.map { $0 == 1 ? "1 clase" : "\($0) clases" } ?? "Clases ilimitadas"
            return days.map { "\(classes) · vigencia \($0) días" } ?? classes
        }
    }
}

struct CheckoutLink: Decodable { let url: String }

struct BuyPackagesView: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.dismiss) private var dismiss
    @State private var forSale: ForSale?
    @State private var busy: String?
    @State private var message: String?
    @State private var page: WebPage?

    var body: some View {
        NavigationStack {
            List {
                if let message { Section { Text(message).foregroundStyle(Color.bodyText) } }
                if let s = forSale {
                    if s.enabled {
                        if s.packages.isEmpty {
                            Section { Text("Por ahora no hay paquetes a la venta en línea. Cómpralo en recepción.").foregroundStyle(Color.bodyText) }
                        }
                        ForEach(s.packages) { p in
                            VStack(alignment: .leading, spacing: 8) {
                                HStack(spacing: 8) {
                                    Text(p.name).font(.headline).foregroundStyle(Color.ink)
                                    if let badge = p.badge, !badge.isEmpty {
                                        Text(badge).font(.caption2.weight(.semibold))
                                            .foregroundStyle(Color.surface)
                                            .padding(.horizontal, 8).padding(.vertical, 3)
                                            .background(Color.ink, in: Capsule())
                                    }
                                }
                                Text(p.terms).font(.subheadline).foregroundStyle(Color.bodyText)
                                if let perClass = p.pricePerClassCents, let credits = p.credits, credits > 1 {
                                    let saveText = p.savingsPct.map { " · ahorras \($0) %" } ?? ""
                                    Text("\(Money.mxn(perClass)) por clase\(saveText)")
                                        .font(.caption.weight(.semibold)).foregroundStyle(Color.ok)
                                }
                                if let tags = p.rulesTags, !tags.isEmpty {
                                    Text(tags.joined(separator: " · "))
                                        .font(.caption).foregroundStyle(Color.muted)
                                } else if let description = p.description, !description.isEmpty {
                                    Text(description).font(.subheadline).foregroundStyle(Color.bodyText)
                                }
                                HStack {
                                    Text(Money.mxn(p.priceCents)).font(.title3.weight(.semibold)).foregroundStyle(Color.ink)
                                    Spacer()
                                    Button(busy == p.id ? "Abriendo…" : (p.id == s.recommendedId ? "Renovar" : "Comprar")) { Task { await buy(p) } }
                                        .buttonStyle(.borderedProminent).tint(Color.ink).disabled(busy != nil)
                                }
                            }
                            .padding(.vertical, 4)
                            .listRowBackground(Color.surface)
                        }
                        Section { Text("Pagas con Apple Pay o tarjeta en la página segura de Stripe. Los paquetes son individuales.").font(.footnote).foregroundStyle(Color.muted) }
                    } else if let url = s.url.flatMap(URL.init(string:)) {
                        Section {
                            Text("La compra en línea abre pronto. Mientras tanto, compra tu paquete en la página del estudio.").foregroundStyle(Color.bodyText)
                            Button("Ver paquetes") { page = WebPage(url: url) }
                        }
                    }
                } else {
                    ProgressView().frame(maxWidth: .infinity)
                }
            }
            .scrollContentBackground(.hidden).background(Color.page)
            .navigationTitle("Comprar paquete")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cerrar") { dismiss() } } }
            .task { await load() }
            .sheet(item: $page, onDismiss: { Task { await back() } }) { SafariSheet(url: $0.url).ignoresSafeArea() }
        }
    }

    private func load() async {
        do { forSale = try await API.shared.get("/me/packages/for-sale") }
        catch { message = error.localizedDescription }
    }

    private func buy(_ p: ForSale.Pack) async {
        busy = p.id; message = nil
        defer { busy = nil }
        do {
            let r: CheckoutLink = try await API.shared.post("/me/checkout", body: ["productId": p.id, "from": "app"])
            if let url = URL(string: r.url) { page = WebPage(url: url) }
        } catch { message = error.localizedDescription }
    }

    // Back from Stripe (paid or not): the webhook may land a moment later, so look twice.
    private func back() async {
        let before = model.schedule?.packages.count ?? 0
        await model.refreshSchedule()
        if (model.schedule?.packages.count ?? 0) == before {
            try? await Task.sleep(for: .seconds(2.5))
            await model.refreshSchedule()
        }
        if (model.schedule?.packages.count ?? 0) > before {
            message = "¡Listo! Tu paquete ya está en tu cuenta."
            await load()
        }
    }
}

struct WebPage: Identifiable {
    let url: URL
    var id: String { url.absoluteString }
}

struct SafariSheet: UIViewControllerRepresentable {
    let url: URL
    func makeUIViewController(context: Context) -> SFSafariViewController {
        let vc = SFSafariViewController(url: url)
        vc.preferredControlTintColor = UIColor(Color.ink)
        vc.dismissButtonStyle = .close
        return vc
    }
    func updateUIViewController(_ vc: SFSafariViewController, context: Context) {}
}


struct ClientPackagesView: View {
    @EnvironmentObject var model: AppModel
    @State private var buying = false
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                Text("Sigue encontrando tu ritmo.").font(.title2.weight(.semibold))
                Text("Tus membresías, tus clases y tu próximo paso en SLOU.").foregroundStyle(Color.muted)
                if let error = model.error {
                    Panel { Text(error).foregroundStyle(Color.danger); Button("Volver a intentar") { Task { await model.refresh() } } }
                }
                PackageCard(showDetails: false) { buying = true }
                ForEach(model.schedule?.packages.filter { $0.id != model.currentPack?.id } ?? []) { p in
                    Panel {
                        TagText("TAMBIÉN EN TU CUENTA")
                        Text(p.name).font(.title3.weight(.semibold))
                        Text(p.left.map { "\($0) clases disponibles" } ?? "Clases ilimitadas").font(.headline)
                        if let e = p.expiresOn { Text("Vigente hasta el \(Fmt.long(e).lowercased())").font(.subheadline).foregroundStyle(Color.muted) }
                    }
                }
                Panel(dark: true) {
                    Text("TU SIGUIENTE PASO").font(.tag).foregroundStyle(Color.brand)
                    Text("Una práctica que va contigo").font(.title2.weight(.semibold))
                    Text("Consulta los paquetes disponibles y encuentra cómo continuar tu práctica.").font(.subheadline)
                    Button("Explorar paquetes") { buying = true }
                        .font(.headline).foregroundStyle(Color.surface).padding(.top, 6)
                }
                Text("La disponibilidad para cada fecha se confirma al reservar.")
                    .font(.footnote).foregroundStyle(Color.muted)
                NavigationLink { ClientHistoryView(purchases: true) } label: { Label("Ver mis compras", systemImage: "bag") }.font(.headline)
            }.padding([.horizontal, .bottom], 20)
        }
        .background(Color.page).screenHeading("Paquetes y membresías")
        .refreshable { await model.refresh() }
        .task { await model.refresh() }
        .sheet(isPresented: $buying) { BuyPackagesView() }
    }
}
