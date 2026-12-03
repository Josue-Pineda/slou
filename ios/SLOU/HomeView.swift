import SwiftUI

// A client's home follows her practice: identity, consistency, routine shortcut,
// onboarding progress, milestones, next visit and credits.
struct HomeView: View {
    @EnvironmentObject var model: AppModel
    @State private var stats: MyStats?
    @State private var error: String?
    @State private var buying = false
    @State private var shareMilestone: Int?

    private struct MilestoneItem: Identifiable { let value: Int; var id: Int { value } }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 22) {
                    HStack(spacing: 14) {
                        ClientAvatar(user: model.me?.user, size: 56)
                        VStack(alignment: .leading, spacing: 3) {
                            Logo(height: 18)
                            Text("Hola, \(model.me?.user.firstName ?? "")").font(.title2.weight(.semibold)).tracking(0)
                        }
                        Spacer(minLength: 0)
                    }
                    Text("Muévete con intención.").font(.title3).foregroundStyle(Color.muted)
                    if let error {
                        Panel {
                            Text(error).foregroundStyle(Color.danger)
                            Button("Volver a intentar") { Task { await reload() } }
                        }
                    }
                    PackageCard { buying = true }
                    NextClassCard()
                    if model.nextBooking == nil,
                       let routine = model.schedule?.routineSuggestion,
                       let klass = model.schedule?.classes.first(where: { $0.date == routine.date && $0.time == routine.time }) {
                        VStack(alignment: .leading, spacing: 8) {
                            Label(routine.reason, systemImage: "calendar.badge.plus").font(.tag).foregroundStyle(Color.ink)
                            Text("\(routine.name) · \(Fmt.time(routine.time))").font(.headline).foregroundStyle(Color.ink)
                            Text("\(Fmt.long(routine.date)) · con \(routine.teacher)").font(.subheadline).foregroundStyle(Color.bodyText)
                            Button("Reservar este horario") {
                                model.pendingClassToBook = klass
                                model.showMine = false
                                model.tab = "reservar"
                            }.font(.subheadline.weight(.semibold)).foregroundStyle(Color.ink)
                        }
                        .padding(18).frame(maxWidth: .infinity, alignment: .leading)
                        .background(Color.surface, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
                    }
                    if let stage = stats?.welcomeStage {
                        WelcomeGuideCard(stage: stage) {
                            model.showMine = false
                            model.tab = "reservar"
                        }
                    }
                    if let stats, stats.total > 0 {
                        MilestoneProgressCard(
                            stats: stats,
                            onBook: { model.showMine = false; model.tab = "reservar" },
                            onShare: { shareMilestone = $0 }
                        )
                    }
                    if let stats {
                        MonthlyPractice(stats: stats) { goal in
                            Task {
                                try? await model.updatePreferences(weeklyGoal: goal)
                                await reload()
                            }
                        }
                    }
                    HStack {
                        SectionTitle("Tu práctica en números")
                        Spacer()
                    }
                    if let stats { StatsGrid(stats: stats) }
                    else if error == nil { SkeletonList(rows: 2) }
                    VStack(alignment: .leading, spacing: 12) {
                        Image("Studio").resizable().scaledToFill().frame(height: 160).clipped()
                            .accessibilityLabel("El estudio SLOU y sus equipos de Reformer")
                        HStack {
                            VStack(alignment: .leading, spacing: 4) {
                                Text("SLOU Studio").font(.title2.weight(.semibold))
                                Text("Reformer Pilates").font(.subheadline).foregroundStyle(Color.muted)
                            }
                            Spacer()
                            Button { model.showMine = false; model.tab = "reservar" } label: {
                                Image(systemName: "arrow.up.right").frame(width: 48, height: 48)
                                    .background(Color.ink, in: Circle()).foregroundStyle(Color.surface)
                            }.accessibilityLabel("Explorar horarios")
                        }
                    }

                }
                .padding(.horizontal, 20).padding(.top, 8).padding(.bottom, 20)
            }
            .background(Color.page)
            .toolbar(.hidden, for: .navigationBar)
            .navigationBarTitleDisplayMode(.inline)
            .refreshable { await reload() }
            .task { await reload() }
            .sheet(isPresented: $buying) { BuyPackagesView() }
            .sheet(item: Binding(
                get: { shareMilestone.map(MilestoneItem.init) },
                set: { shareMilestone = $0?.value }
            )) { item in
                MilestoneCelebrationSheet(milestone: item.value, clientName: model.me?.user.name ?? "")
            }
        }
    }

    private func reload() async {
        error = nil
        await model.refresh()
        do {
            let loaded = try await API.shared.get("/me/stats", as: MyStats.self)
            stats = loaded
            if let hit = loaded.justHitMilestone {
                let last = UserDefaults.standard.integer(forKey: "slouLastCelebratedMilestone")
                if hit > last {
                    UserDefaults.standard.set(hit, forKey: "slouLastCelebratedMilestone")
                    shareMilestone = hit
                }
            }
        } catch { self.error = error.localizedDescription }
        if let issue = model.error { error = issue }
    }
}

struct ClientAvatar: View {
    let user: User?
    var size: CGFloat = 64
    var body: some View {
        AsyncImage(url: user?.photoUrl.flatMap(URL.init(string:))) { image in image.resizable().scaledToFill() } placeholder: {
            Text(String((user?.firstName ?? "S").prefix(1)).uppercased()).font(.title2.weight(.semibold))
                .frame(maxWidth: .infinity, maxHeight: .infinity).background(Color.passMid)
        }
        .frame(width: size, height: size).clipShape(Circle())
        .accessibilityLabel("Foto de perfil")
    }
}

struct PackageCard: View {
    @EnvironmentObject var model: AppModel
    var showDetails = true
    var buy: () -> Void
    var body: some View {
        let p = model.currentPack
        let urgent = p?.urgency == "expiring" || p?.urgency == "low"
        let accent: Color = urgent ? .warnText : .muted
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 8) {
                TagText("TU PAQUETE", color: accent)
                if p?.urgency == "expiring", let d = p?.daysLeft {
                    Text(d == 0 ? "Vence hoy" : d == 1 ? "Vence en 1 día" : "Vence en \(d) días")
                        .font(.caption2.weight(.semibold)).foregroundStyle(Color.surface)
                        .padding(.horizontal, 10).padding(.vertical, 4)
                        .background(Color.warnText, in: Capsule())
                } else if p?.urgency == "low" {
                    Text("Última clase")
                        .font(.caption2.weight(.semibold)).foregroundStyle(Color.surface)
                        .padding(.horizontal, 10).padding(.vertical, 4)
                        .background(Color.warnText, in: Capsule())
                }
                Spacer()
                Image(uiImage: PilatesSymbol.packages.image).renderingMode(.template).foregroundStyle(accent).accessibilityHidden(true)
            }
            if let p {
                Text(p.name).font(.title2.weight(.semibold))
                if let left = p.left, let total = p.credits, total > 0 {
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        Text("\(left)").font(.largeTitle.weight(.semibold)).monospacedDigit()
                        Text("de \(total) clases disponibles").foregroundStyle(Color.bodyText)
                    }
                    ProgressView(value: Double(max(0, min(left, total))), total: Double(total)).tint(urgent ? Color.warnText : Color.ink)
                } else { Text("Clases ilimitadas").font(.title3.weight(.medium)) }
                if p.urgency == "expiring" {
                    Text(p.expiresOn.map { "Aprovecha tus clases antes del \(Fmt.long($0).lowercased())." } ?? "Aprovecha tus clases antes del vencimiento.")
                        .font(.subheadline).foregroundStyle(Color.warnText)
                    Button("Reservar ahora") { model.showMine = false; model.tab = "reservar" }
                        .font(.subheadline.weight(.semibold)).foregroundStyle(Color.warnText)
                } else if p.urgency == "low" {
                    Text("Te queda 1 clase disponible en este paquete.").font(.subheadline).foregroundStyle(Color.warnText)
                    Button("Renovar paquete", action: buy)
                        .font(.subheadline.weight(.semibold)).foregroundStyle(Color.warnText)
                } else {
                    if let expires = p.expiresOn { Label("Vigente hasta el \(Fmt.long(expires).lowercased())", systemImage: "calendar").font(.subheadline).foregroundStyle(Color.muted) }
                    if showDetails { Button("Ver mis paquetes") { model.tab = "paquetes" }.font(.subheadline.weight(.semibold)) }
                }
            } else if model.schedule == nil {
                Text("Consultando tus créditos…").foregroundStyle(Color.muted)
            } else {
                Text("Tu próxima clase empieza aquí").font(.title2.weight(.semibold))
                Text("Necesitas créditos o una membresía vigente para reservar una clase.").foregroundStyle(Color.bodyText)
                Button("Explorar paquetes", action: buy).buttonStyle(PrimaryButtonStyle())
            }
        }
        .padding(20).frame(maxWidth: .infinity, alignment: .leading)
        .background(urgent ? Color.warnBg : Color.practice, in: RoundedRectangle(cornerRadius: 20))
    }
}

struct MonthlyPractice: View {
    let stats: MyStats
    var onChangeGoal: ((Int) -> Void)? = nil
    private var days: [MyStats.Day] { stats.monthDays ?? [] }
    private var offset: Int { days.first.map { (Calendar.current.component(.weekday, from: Fmt.day($0.date)) + 5) % 7 } ?? 0 }
    var body: some View {
        let goal = stats.weeklyGoal ?? 2
        let weekCount = stats.thisWeekCount ?? 0
        Panel {
            HStack(alignment: .top) {
                VStack(alignment: .leading, spacing: 3) {
                    TagText("TU CONSTANCIA")
                    Text(stats.returnedAfterBreak == true ? "Qué gusto tenerte de vuelta" : (days.first.map { Fmt.monthYear($0.date).firstUpper } ?? "Este mes")).font(.title3.weight(.semibold))
                }
                Spacer()
                Text("\(stats.thisMonth) clases").font(.headline)
            }
            HStack {
                Label(stats.streakWeeks > 0 ? "\(stats.streakWeeks) \(stats.streakWeeks == 1 ? "semana" : "semanas") de racha" : "Cada visita cuenta", systemImage: "flame")
                Spacer()
            }.font(.subheadline).foregroundStyle(Color.bodyText)
            if let onChangeGoal {
                VStack(alignment: .leading, spacing: 6) {
                    Text("Meta semanal: \(weekCount) de \(goal) \(goal == 1 ? "clase" : "clases")").font(.caption).foregroundStyle(Color.muted)
                    HStack(spacing: 6) {
                        ForEach(1...5, id: \.self) { n in
                            Button("\(n)/sem") { onChangeGoal(n) }
                                .font(.caption.weight(.semibold))
                                .padding(.horizontal, 10).padding(.vertical, 6)
                                .background(goal == n ? Color.ink : Color.passMid, in: Capsule())
                                .foregroundStyle(goal == n ? Color.surface : Color.ink)
                                .buttonStyle(.plain)
                        }
                    }
                }
            }
            if !days.isEmpty {
                DisclosureGroup("Ver mis visitas del mes") {
                LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 4), count: 7), spacing: 7) {
                    ForEach(Array(["L", "M", "M", "J", "V", "S", "D"].enumerated()), id: \.offset) { _, letter in
                        Text(letter).font(.caption2.weight(.semibold)).foregroundStyle(Color.muted)
                    }
                    ForEach(0..<offset, id: \.self) { _ in Color.clear.frame(height: 30) }
                    ForEach(days, id: \.date) { day in
                        Text(Fmt.dayNumber(day.date)).font(.caption.weight(day.attended ? .bold : .regular))
                            .frame(maxWidth: .infinity, minHeight: 30)
                            .background(day.attended ? Color.ink : Color.passMid, in: Circle())
                            .foregroundStyle(day.attended ? Color.surface : Color.muted)
                            .accessibilityLabel("\(Fmt.long(day.date)): \(day.attended ? "asististe" : "sin asistencia registrada")")
                    }
                }
                Label("Días que viniste al estudio", systemImage: "circle.fill").font(.caption).foregroundStyle(Color.muted)
                }.font(.subheadline)
            }
            Text("Tu mejor racha: \(stats.bestStreakWeeks) semanas. Cada visita cuenta.").font(.caption).foregroundStyle(Color.muted)
        }
    }
}

struct NextClassCard: View {
    @EnvironmentObject var model: AppModel
    var body: some View {
        let b = model.nextBooking
        let k = b.flatMap { b in model.schedule?.classes.first { $0.date == b.date && $0.time == b.time } }
        Panel(dark: true) {
            Text(b?.date == AgendaView.iso(.now) ? "HOY EN SLOU" : "TU PRÓXIMA CLASE").font(.tag).foregroundStyle(Color.brand)
            if let b {
                HStack(alignment: .firstTextBaseline) {
                    Text(Fmt.time(b.time)).font(.largeTitle.weight(.semibold)).tracking(0)
                    Spacer()
                    Label("Lugar reservado", systemImage: "checkmark.circle").font(.subheadline.weight(.medium))
                }
                Text(k?.name ?? "Pilates Reformer").font(.title3.weight(.semibold))
                Text(Fmt.long(b.date)).font(.subheadline)
                if let teacher = k?.teacher { Text("Con \(teacher)").font(.subheadline) }
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: 20) { reservationButton }
                    VStack(alignment: .leading, spacing: 12) { reservationButton }
                }.padding(.top, 6)
            } else {
                Text(model.schedule == nil ? "Consultando tus reservas…" : "Haz espacio para ti").font(.title2.weight(.semibold))
                Text("Elige tu clase y el horario que va contigo.").font(.subheadline)
                Button("Reservar una clase") { model.tab = "reservar"; model.showMine = false }
                    .font(.headline).foregroundStyle(Color.surface).padding(.top, 6)
            }
        }
    }
    private var reservationButton: some View {
        Button("Ver mi reserva") { model.tab = "reservar"; model.showMine = true }
            .font(.headline).foregroundStyle(Color.surface)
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
        .background(Color.surface, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
        if let url { Link(destination: url) { label }.buttonStyle(Pressable()) } else { Button { action?() } label: { label }.buttonStyle(Pressable()) }
    }
}
