import SwiftUI

// Inicio: what she needs at a glance — her next class, her package, her stamps.
struct HomeView: View {
    @EnvironmentObject var model: AppModel

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    Text("Hola, \(model.me?.user.firstName ?? "")").font(.largeTitle.weight(.bold)).foregroundStyle(Color.ink)

                    Panel {
                        TagText("Tu próxima clase")
                        if let b = model.nextBooking, let k = model.schedule?.classes.first(where: { $0.date == b.date && $0.time == b.time }) {
                            Text(k.name).font(.title2.weight(.semibold)).foregroundStyle(Color.ink)
                            Text("\(Fmt.long(b.date)) · \(Fmt.time(b.time))").foregroundStyle(Color.bodyText)
                            Text("Cama \(b.bed.map(String.init) ?? "—") · con \(k.teacher)").foregroundStyle(Color.muted)
                        } else if let b = model.nextBooking {
                            Text("\(Fmt.long(b.date)) · \(Fmt.time(b.time))").font(.title3.weight(.semibold))
                        } else {
                            Text("No tienes clases reservadas.").foregroundStyle(Color.bodyText)
                        }
                    }

                    Panel {
                        TagText("Tu paquete")
                        if let p = model.currentPack {
                            Text(p.name).font(.title3.weight(.semibold)).foregroundStyle(Color.ink)
                            Text(p.left.map { "Te quedan \($0) de \(p.credits ?? $0)" } ?? "Clases ilimitadas").foregroundStyle(Color.bodyText)
                            if let e = p.expiresOn { Text("Vence el \(Fmt.long(e))").foregroundStyle(Color.muted) }
                        } else {
                            Text("No tienes un paquete vigente.").foregroundStyle(Color.bodyText)
                            Link("Ver paquetes", destination: APIConfig.base.appending(path: "sitio/comprar")).font(.body.weight(.semibold))
                        }
                    }

                    if let card = model.me?.card {
                        Panel {
                            TagText("Smoothies")
                            StampRow(card: card)
                            Text(card.rewardsAvailable > 0 ? "Tienes \(card.rewardsAvailable) gratis. Muéstralo en recepción." : "Te faltan \(card.stampsPerReward - card.progress) para el gratis.")
                                .foregroundStyle(Color.bodyText)
                        }
                    }
                }
                .padding(16)
            }
            .background(Color.page)
            .refreshable { await model.refresh() }
            .toolbar { ToolbarItem(placement: .principal) { Logo(height: 20) } }
            .navigationBarTitleDisplayMode(.inline)
        }
    }
}

struct StampRow: View {
    let card: LoyaltyCard
    var body: some View {
        HStack(spacing: 8) {
            ForEach(0..<card.stampsPerReward, id: \.self) { i in
                Circle()
                    .fill(i < card.progress ? Color.brand : Color.passMid)
                    .overlay(Circle().stroke(Color.ink.opacity(0.15)))
                    .frame(width: 26, height: 26)
            }
        }
        .accessibilityElement().accessibilityLabel("\(card.progress) de \(card.stampsPerReward) sellos")
    }
}
