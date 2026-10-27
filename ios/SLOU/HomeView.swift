import SwiftUI

// Inicio: what she needs at a glance — her next class, her package, her
// stamps, and what is new in the community.
struct HomeView: View {
    @EnvironmentObject var model: AppModel
    @State private var latest: Post?
    @State private var stats: MyStats?

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    VStack(alignment: .leading, spacing: 4) {
                        TagText(Date.now.formatted(.dateTime.weekday(.wide).day().month(.wide).locale(Locale(identifier: "es_MX"))))
                        Text("Hola, \(model.me?.user.firstName ?? "")").font(.largeTitle.weight(.bold)).foregroundStyle(Color.ink)
                    }

                    NextClassCard()

                    if let stats { StreakCard(stats: stats) }

                    HStack(spacing: 12) {
                        QuickAction(title: "Reservar", icon: "calendar.badge.plus") { model.tab = "reservar"; model.showMine = false }
                        QuickAction(title: "Mi tarjeta", icon: "qrcode") { model.tab = "tarjeta" }
                        QuickAction(title: "Paquetes", icon: "bag", url: APIConfig.base.appending(path: "sitio/comprar"))
                    }

                    Panel {
                        TagText("Tu paquete")
                        if let p = model.currentPack {
                            Text(p.name).font(.title3.weight(.semibold)).foregroundStyle(Color.ink)
                            if let credits = p.credits, let left = p.left, credits > 0 {
                                ProgressView(value: Double(left), total: Double(credits)).tint(Color.brand)
                                Text("Te quedan \(left) de \(credits) clases").foregroundStyle(Color.bodyText)
                            } else {
                                Text("Clases ilimitadas").foregroundStyle(Color.bodyText)
                            }
                            if let e = p.expiresOn { Text("Vence el \(Fmt.long(e).lowercased())").font(.subheadline).foregroundStyle(Color.muted) }
                        } else {
                            Text("No tienes un paquete vigente.").foregroundStyle(Color.bodyText)
                            Link("Ver paquetes", destination: APIConfig.base.appending(path: "sitio/comprar")).font(.body.weight(.semibold)).foregroundStyle(Color.ink)
                        }
                    }

                    if let stats { StatsGrid(stats: stats) }

                    if let card = model.me?.card {
                        Panel {
                            TagText("Smoothies")
                            StampRow(card: card)
                            Text(card.rewardsAvailable > 0 ? "Tienes \(card.rewardsAvailable) gratis. Muéstralo en recepción." : "Te faltan \(card.stampsPerReward - card.progress) para el gratis.")
                                .foregroundStyle(Color.bodyText)
                        }
                    }

                    if let p = latest {
                        Button { model.tab = "comunidad" } label: {
                            Panel {
                                HStack { TagText("Comunidad"); Spacer(); Image(systemName: "chevron.right").foregroundStyle(Color.muted) }
                                if let t = p.title { Text(t).font(.headline).foregroundStyle(Color.ink) }
                                Text(p.body).lineLimit(2).foregroundStyle(Color.bodyText).multilineTextAlignment(.leading)
                            }
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(16)
            }
            .background(Color.page)
            .refreshable { await model.refresh(); await loadLatest() }
            .task(id: model.schedule?.bookings.count) { stats = try? await API.shared.get("/me/stats", as: MyStats.self) }
            .toolbar { ToolbarItem(placement: .principal) { Logo(height: 20) } }
            .navigationBarTitleDisplayMode(.inline)
            .task { await loadLatest() }
        }
    }

    private func loadLatest() async {
        latest = (try? await API.shared.get("/community/posts", as: PostList.self))?.posts.first
    }
}

// Her next class as the hero of the screen: ink card, big time, bed.
struct NextClassCard: View {
    @EnvironmentObject var model: AppModel

    var body: some View {
        let b = model.nextBooking
        let k = b.flatMap { b in model.schedule?.classes.first { $0.date == b.date && $0.time == b.time } }
        VStack(alignment: .leading, spacing: 10) {
            Text("TU PRÓXIMA CLASE").font(.tag).tracking(0.8).foregroundStyle(Color.page.opacity(0.7))
            if let b {
                HStack(alignment: .firstTextBaseline) {
                    Text(Fmt.time(b.time)).font(.system(size: 40, weight: .bold, design: .rounded))
                    Spacer()
                    if let bed = b.bed {
                        VStack(spacing: 0) {
                            Text("CAMA").font(.system(size: 10, weight: .semibold, design: .monospaced))
                            Text("\(bed)").font(.title.weight(.bold))
                        }
                        .frame(width: 58, height: 58)
                        .background(Color.brand, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                        .foregroundStyle(Color.ink)
                    }
                }
                Text("\(k?.name ?? "Pilates") · \(Fmt.long(b.date))").font(.headline)
                if let t = k?.teacher { Text("con \(t)").foregroundStyle(Color.page.opacity(0.75)) }
                Button("Ver mis clases") { model.tab = "reservar"; model.showMine = true }
                    .font(.subheadline.weight(.semibold)).foregroundStyle(Color.brand).padding(.top, 2)
            } else {
                Text("No tienes clases reservadas.").font(.headline)
                Button("Reservar una clase") { model.tab = "reservar"; model.showMine = false }
                    .font(.subheadline.weight(.semibold)).foregroundStyle(Color.brand)
            }
        }
        .foregroundStyle(Color.page)
        .padding(18)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.ink, in: RoundedRectangle(cornerRadius: 24, style: .continuous))
    }
}

struct QuickAction: View {
    let title: String
    let icon: String
    var url: URL?
    var action: (() -> Void)?

    init(title: String, icon: String, action: @escaping () -> Void) { self.title = title; self.icon = icon; self.action = action }
    init(title: String, icon: String, url: URL) { self.title = title; self.icon = icon; self.url = url }

    var body: some View {
        let label = VStack(spacing: 6) {
            Image(systemName: icon).font(.title3)
            Text(title).font(.caption.weight(.semibold))
        }
        .frame(maxWidth: .infinity, minHeight: 68)
        .foregroundStyle(Color.ink)
        .background(Color.surface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).stroke(Color.ink.opacity(0.08)))
        if let url { Link(destination: url) { label } } else { Button { action?() } label: { label }.buttonStyle(.plain) }
    }
}

struct StampRow: View {
    let card: LoyaltyCard
    var body: some View {
        HStack(spacing: 8) {
            ForEach(0..<card.stampsPerReward, id: \.self) { i in
                ZStack {
                    Circle().fill(i < card.progress ? Color.brand : Color.passMid)
                    Circle().stroke(Color.ink.opacity(0.15))
                    if i < card.progress { Image(systemName: "checkmark").font(.system(size: 11, weight: .bold)).foregroundStyle(Color.ink) }
                }
                .frame(width: 26, height: 26)
            }
        }
        .accessibilityElement().accessibilityLabel("\(card.progress) de \(card.stampsPerReward) sellos")
    }
}
