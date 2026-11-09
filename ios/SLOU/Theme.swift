import SwiftUI

// The studio's brand (BRAND.md in the repo), design v2 like the web work area:
// a warm canvas with white rounded cards on it, ink for emphasis and navigation,
// tan for "you are here". The app is light only, like the brand: in dark mode
// the system colors turned lists black and titles white over the cream page.
extension Color {
    init(hex: UInt32) {
        self.init(red: Double((hex >> 16) & 0xFF) / 255, green: Double((hex >> 8) & 0xFF) / 255, blue: Double(hex & 0xFF) / 255)
    }
    static let page = Color(hex: 0xEBE4DA) // the canvas behind the cards
    static let ink = Color(hex: 0x282313)
    static let brand = Color(hex: 0xB79E81)
    static let bodyText = Color(hex: 0x3B3129)
    static let muted = Color(hex: 0x6F6357) // 4.6:1 on the canvas, 5.7:1 on a card (WCAG AA)
    static let surface = Color(hex: 0xFFFDF9)
    static let practice = Color(hex: 0xE0E8DE)
    static let passMid = Color(hex: 0xF5F0E8) // wells inside a card
    static let warnBg = Color(hex: 0xF7E7D3)
    static let warnText = Color(hex: 0x6B4320)
    static let ok = Color(hex: 0x3D6B4F)
    static let danger = Color(hex: 0xA5331F)
}

extension Font {
    /// Small labels over a value or a group: sentence case, like the web.
    static let tag = Font.footnote.weight(.semibold)
}

struct TagText: View {
    let text: String
    var color: Color = .muted
    init(_ text: String, color: Color = .muted) { self.text = text; self.color = color }
    var body: some View {
        Text(text).font(.tag).foregroundStyle(color)
    }
}

/// A page section; only an explicitly dark tool receives a framed surface.
struct Panel<Content: View>: View {
    var dark = false
    @ViewBuilder var content: Content
    var body: some View {
        VStack(alignment: .leading, spacing: 10) { content }
            .padding(.vertical, 16)
            .padding(.horizontal, dark ? 18 : 0)
            .frame(maxWidth: .infinity, alignment: .leading)
            .foregroundStyle(dark ? Color.surface : Color.ink)
            .background(dark ? Color.ink : Color.clear, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
    }
}

/// A heading in the page flow, sized for operational screens.
struct SectionTitle: View {
    let text: String
    init(_ text: String) { self.text = text }
    var body: some View {
        Text(text).font(.headline).foregroundStyle(Color.ink).padding(.top, 6)
            .accessibilityAddTraits(.isHeader)
    }
}

extension View {
    /// Match the scroll start of Statistics without changing the safe area.
    func tabContentStart() -> some View {
        contentMargins(.top, 0, for: .scrollContent)
    }

    /// Give main screens a stronger title without reserving a large-title row.
    func screenHeading(_ title: String) -> some View {
        navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .principal) {
                    Text(title)
                        .font(.title3.weight(.bold))
                        .foregroundStyle(Color.ink)
                        .lineLimit(1)
                        .minimumScaleFactor(0.8)
                        .accessibilityAddTraits(.isHeader)
                }
            }
    }
}

/// Two or three choices as segments: ink for the chosen one, like the web's page tabs.
/// Used in toolbars, where iOS 26 glass ignores the segmented control's tint.
struct PillSwitch<Value: Hashable>: View {
    @Binding var selection: Value
    let options: [(Value, String)]
    /// Spoken name of the group ("Forma de pago"); optional when a visible title sits above.
    var label: String? = nil
    // Every option is an outlined capsule so it reads as "pick one"; the chosen one is
    // filled with ink and carries a check (as on the web). The dark pill slides with a light tick.
    @Namespace private var pill
    @Environment(\.dynamicTypeSize) private var typeSize
    var body: some View {
        let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(spacing: 8)) : AnyLayout(HStackLayout(spacing: 8))
        layout {
            ForEach(options, id: \.0) { value, text in
                let on = selection == value
                Button { withAnimation(Motion.snappy) { selection = value } } label: {
                    HStack(spacing: 6) {
                        if on { Image(systemName: "checkmark").font(.caption.weight(.bold)).accessibilityHidden(true) }
                        Text(text).font(.subheadline.weight(on ? .bold : .semibold)).multilineTextAlignment(.center)
                    }
                    .foregroundStyle(on ? Color.surface : Color.ink)
                    .padding(.horizontal, 14).padding(.vertical, 6).frame(maxWidth: .infinity, minHeight: 44)
                    .background {
                        if on {
                            Capsule().fill(Color.ink).matchedGeometryEffect(id: "on", in: pill)
                        } else {
                            Capsule().fill(Color.surface).overlay(Capsule().strokeBorder(Color.ink.opacity(0.26), lineWidth: 1.5))
                        }
                    }
                    .contentShape(Capsule())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(label ?? "")
        .sensoryFeedback(.selection, trigger: selection)
    }
}

// MARK: - Motion

/// The app's motion, short like the web's (150–280 ms). Every helper here
/// stands still when "Reducir movimiento" is on.
enum Motion {
    static let snappy = Animation.snappy(duration: 0.25)
    static let rise = Animation.easeOut(duration: 0.28)
}

/// Cards come in one after another: fade and a small rise, `index` steps later.
struct RiseIn: ViewModifier {
    let index: Int
    @Environment(\.accessibilityReduceMotion) private var still
    @State private var shown = false
    func body(content: Content) -> some View {
        content
            .opacity(shown || still ? 1 : 0)
            .offset(y: shown || still ? 0 : 8)
            .onAppear {
                guard !shown, !still else { return }
                withAnimation(Motion.rise.delay(Double(min(index, 8)) * 0.035)) { shown = true }
            }
    }
}

extension View {
    func riseIn(_ index: Int = 0) -> some View { modifier(RiseIn(index: index)) }
}

/// A tap answers right away: the button gives a little under the finger.
struct Pressable: ButtonStyle {
    @Environment(\.accessibilityReduceMotion) private var still
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed && !still ? 0.96 : 1)
            .animation(.easeOut(duration: 0.12), value: configuration.isPressed)
    }
}

/// A grey outline of the content while it loads, instead of a spinner, so the
/// screen does not jump when the data lands. A soft shimmer runs across it.
struct SkeletonList: View {
    var rows = 3
    @Environment(\.accessibilityReduceMotion) private var still
    @State private var phase: CGFloat = -1
    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            ForEach(0..<rows, id: \.self) { i in
                RoundedRectangle(cornerRadius: 14, style: .continuous)
                    .fill(Color.ink.opacity(0.06))
                    .frame(height: i == 0 ? 96 : 56)
                    .frame(maxWidth: i == rows - 1 ? 220 : .infinity, alignment: .leading)
            }
        }
        .overlay {
            if !still {
                GeometryReader { g in
                    LinearGradient(colors: [.clear, Color.white.opacity(0.45), .clear], startPoint: .leading, endPoint: .trailing)
                        .frame(width: g.size.width * 0.5)
                        .offset(x: phase * g.size.width)
                }
                .mask { VStack(alignment: .leading, spacing: 12) { ForEach(0..<rows, id: \.self) { i in RoundedRectangle(cornerRadius: 14, style: .continuous).frame(height: i == 0 ? 96 : 56).frame(maxWidth: i == rows - 1 ? 220 : .infinity, alignment: .leading) } } }
            }
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .top)
        .onAppear { if !still { withAnimation(.linear(duration: 1.4).repeatForever(autoreverses: false)) { phase = 1.5 } } }
        .accessibilityElement().accessibilityLabel("Cargando")
        .transition(.opacity)
    }
}

enum Appearance {
    /// UIKit chrome in brand colors: titles in ink, the tab bar and segmented
    /// pickers in ink and cream, list backgrounds see-through to the canvas.
    @MainActor static func apply() {
        let ink = UIColor(Color.ink), page = UIColor(Color.page), surface = UIColor(Color.surface), muted = UIColor(Color.muted)

        let nav = UINavigationBarAppearance()
        nav.configureWithTransparentBackground()
        nav.largeTitleTextAttributes = [.foregroundColor: ink, .font: UIFont.systemFont(ofSize: 34, weight: .semibold)]
        nav.titleTextAttributes = [.foregroundColor: ink, .font: UIFont.systemFont(ofSize: 17, weight: .semibold)]
        let scrolled = UINavigationBarAppearance()
        scrolled.configureWithDefaultBackground()
        scrolled.backgroundColor = page.withAlphaComponent(0.92)
        scrolled.shadowColor = .clear
        scrolled.titleTextAttributes = nav.titleTextAttributes
        scrolled.largeTitleTextAttributes = nav.largeTitleTextAttributes
        UINavigationBar.appearance().standardAppearance = scrolled
        UINavigationBar.appearance().compactAppearance = scrolled
        UINavigationBar.appearance().scrollEdgeAppearance = nav
        UINavigationBar.appearance().tintColor = ink

        let tab = UITabBarAppearance()
        tab.configureWithDefaultBackground()
        tab.backgroundColor = page.withAlphaComponent(0.92)
        tab.shadowColor = UIColor(Color.ink.opacity(0.08))
        for item in [tab.stackedLayoutAppearance, tab.inlineLayoutAppearance, tab.compactInlineLayoutAppearance] {
            item.normal.iconColor = muted
            item.normal.titleTextAttributes = [.foregroundColor: muted]
            item.selected.iconColor = ink
            item.selected.titleTextAttributes = [.foregroundColor: ink]
        }
        UITabBar.appearance().standardAppearance = tab
        UITabBar.appearance().scrollEdgeAppearance = tab

        UISegmentedControl.appearance().selectedSegmentTintColor = ink
        UISegmentedControl.appearance().setTitleTextAttributes([.foregroundColor: surface], for: .selected)
        UISegmentedControl.appearance().setTitleTextAttributes([.foregroundColor: ink], for: .normal)
        UISegmentedControl.appearance().backgroundColor = UIColor(Color.ink.opacity(0.06))
    }
}

struct PrimaryButtonStyle: ButtonStyle {
    var tint: Color = .ink
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.body.weight(.semibold))
            .frame(maxWidth: .infinity, minHeight: 50)
            .foregroundStyle(tint == .ink ? Color.surface : Color.ink)
            .background(tint.opacity(configuration.isPressed ? 0.8 : 1), in: Capsule())
    }
}

// The SLOU wordmark, drawn from the same vector as the web logo (public/logo.svg).
struct LogoShape: Shape {
    static let viewBox = CGSize(width: 1170.4, height: 344.5)
    private static let pathData = "M755.5 181.1C755.5 192.1 746.6 200.9 735.6 200.9L728.3 200.9C717.4 200.9 708.5 192.1 708.5 181.1L708.5 163.3C708.5 152.4 717.4 143.5 728.3 143.5L735.6 143.5C746.6 143.5 755.5 152.4 755.5 163.3L755.5 181.1M749.1 0L714.8 0C646.5 0 591.1 55.4 591.1 123.7L591.1 220.7C591.1 289.1 646.5 344.5 714.8 344.5L749.1 344.5C817.5 344.5 872.9 289.1 872.9 220.7L872.9 123.7C872.9 55.4 817.5 0 749.1 0ZM1052.9 46.7L1052.9 96.4C1052.9 105.6 1045.5 113.1 1036.2 113.1L1022.4 113.1C1013.3 113.1 1006 105.7 1006 96.7L1006 46.7C1006 20.9 985.1 0 959.3 0L935.3 0C909.5 0 888.5 20.9 888.5 46.7L888.5 218.7C888.5 288.2 944.8 344.5 1014.3 344.5L1044.7 344.5C1114.1 344.5 1170.4 288.2 1170.4 218.7L1170.4 46.7C1170.4 20.9 1149.5 0 1123.7 0L1099.7 0C1073.9 0 1052.9 20.9 1052.9 46.7ZM414.8 153.3L414.8 46.3C414.8 20.7 394.1 0 368.5 0L343.7 0C318.1 0 297.4 20.7 297.4 46.3L297.4 199.6L297.4 263.8C297.4 308.3 333.5 344.5 378 344.5L414.8 344.5L519.1 344.5C552.3 344.5 579.2 317.5 579.2 284.3L579.2 259.8C579.2 226.6 552.3 199.6 519.1 199.6L461.1 199.6C435.5 199.6 414.8 178.9 414.8 153.3ZM0 133.1C0 174.1 33.3 191.6 74.3 191.6L199.5 191.6C204.6 191.7 208.9 195 210.5 199.6L59.3 199.6C26.7 199.6 0.2 226.1 0.2 258.7L0.2 285.4C0.2 318 26.7 344.5 59.3 344.5L222.8 344.5C255.3 344.5 281.6 318.2 281.8 285.7L281.8 285.7L281.8 285.4L281.8 211.5L281.8 211.4L281.8 211.4C281.8 170.3 248.5 152.6 207.4 152.6L82.4 152.6C77.3 152.6 72.9 149.4 71.3 144.8L222.8 144.8C255.4 144.8 281.8 118.4 281.8 85.8L281.8 59.1C281.8 26.4 255.4 0 222.8 0L59.3 0C26.7 0 0.2 26.4 0.2 59.1L0 133.1Z"

    func path(in rect: CGRect) -> Path {
        let scale = min(rect.width / Self.viewBox.width, rect.height / Self.viewBox.height)
        return Self.parsed.applying(CGAffineTransform(scaleX: scale, y: scale))
    }

    // Only M, L, C and Z appear in the logo, all absolute.
    private static let parsed: Path = {
        var path = Path()
        let tokens = pathData.replacingOccurrences(of: ",", with: " ")
            .map { "MLCZ".contains($0) ? " \($0) " : String($0) }.joined()
            .split(separator: " ").map(String.init)
        var i = 0, command = "M"
        func number() -> CGFloat { defer { i += 1 }; return CGFloat(Double(tokens[i]) ?? 0) }
        while i < tokens.count {
            if "MLCZ".contains(tokens[i]) { command = tokens[i]; i += 1; if command == "Z" { path.closeSubpath() }; continue }
            switch command {
            case "M": path.move(to: CGPoint(x: number(), y: number())); command = "L"
            case "L": path.addLine(to: CGPoint(x: number(), y: number()))
            case "C":
                let c1 = CGPoint(x: number(), y: number()), c2 = CGPoint(x: number(), y: number())
                path.addCurve(to: CGPoint(x: number(), y: number()), control1: c1, control2: c2)
            default: i += 1
            }
        }
        return path
    }()
}

struct Logo: View {
    var height: CGFloat = 28
    var color: Color = .ink
    var body: some View {
        LogoShape().fill(color)
            .frame(width: height * LogoShape.viewBox.width / LogoShape.viewBox.height, height: height)
            .accessibilityLabel("SLOU")
    }
}


// Shared 24-point silhouettes: the equipment, the class calendar and class passes.
// Template rendering lets the native controls keep their selected/disabled colors.
enum PilatesSymbol: CaseIterable, Hashable {
    case home, booking, packages

    var image: UIImage { Self.images[self]! }
    private static let images = Dictionary(uniqueKeysWithValues: allCases.map { ($0, render($0)) })

    // The reformer silhouette of Inicio; the Clases calendar draws it scaled inside.
    private static func reformer(_ c: CGContext) {
        c.setFillColor(UIColor.black.cgColor)
        c.move(to: CGPoint(x: 3, y: 13))
        c.addLine(to: CGPoint(x: 17.8, y: 13))
        c.addCurve(to: CGPoint(x: 19.8, y: 15.4), control1: CGPoint(x: 17.1, y: 14.6), control2: CGPoint(x: 18.4, y: 16))
        c.addCurve(to: CGPoint(x: 21.3, y: 13), control1: CGPoint(x: 20.5, y: 15.1), control2: CGPoint(x: 20.8, y: 14))
        c.addLine(to: CGPoint(x: 21.6, y: 13))
        c.addCurve(to: CGPoint(x: 22.8, y: 14.3), control1: CGPoint(x: 22.4, y: 13), control2: CGPoint(x: 22.8, y: 13.5))
        c.addLine(to: CGPoint(x: 22.8, y: 17.6))
        c.addCurve(to: CGPoint(x: 21.9, y: 18.5), control1: CGPoint(x: 22.8, y: 18.2), control2: CGPoint(x: 22.5, y: 18.5))
        c.addLine(to: CGPoint(x: 21.1, y: 18.5))
        c.addCurve(to: CGPoint(x: 20.2, y: 17.6), control1: CGPoint(x: 20.5, y: 18.5), control2: CGPoint(x: 20.2, y: 18.2))
        c.addLine(to: CGPoint(x: 20.2, y: 17.3))
        c.addCurve(to: CGPoint(x: 19.4, y: 16.5), control1: CGPoint(x: 20.2, y: 16.8), control2: CGPoint(x: 19.9, y: 16.5))
        c.addLine(to: CGPoint(x: 5, y: 16.5))
        c.addCurve(to: CGPoint(x: 4.2, y: 17.3), control1: CGPoint(x: 4.5, y: 16.5), control2: CGPoint(x: 4.2, y: 16.8))
        c.addLine(to: CGPoint(x: 4.2, y: 17.6))
        c.addCurve(to: CGPoint(x: 3.3, y: 18.5), control1: CGPoint(x: 4.2, y: 18.2), control2: CGPoint(x: 3.9, y: 18.5))
        c.addLine(to: CGPoint(x: 2.5, y: 18.5))
        c.addCurve(to: CGPoint(x: 1.6, y: 17.6), control1: CGPoint(x: 1.9, y: 18.5), control2: CGPoint(x: 1.6, y: 18.2))
        c.addLine(to: CGPoint(x: 1.6, y: 14.4))
        c.addCurve(to: CGPoint(x: 3, y: 13), control1: CGPoint(x: 1.6, y: 13.5), control2: CGPoint(x: 2.1, y: 13))
        c.closePath()
        c.move(to: CGPoint(x: 8.3, y: 11.1))
        c.addLine(to: CGPoint(x: 8.3, y: 10))
        c.addCurve(to: CGPoint(x: 9.5, y: 10), control1: CGPoint(x: 8.3, y: 9.2), control2: CGPoint(x: 9.5, y: 9.2))
        c.addLine(to: CGPoint(x: 9.5, y: 11.1))
        c.addLine(to: CGPoint(x: 10.1, y: 11.1))
        c.addLine(to: CGPoint(x: 10.1, y: 8.6))
        c.addCurve(to: CGPoint(x: 11.9, y: 8.6), control1: CGPoint(x: 10.1, y: 7.2), control2: CGPoint(x: 11.9, y: 7.2))
        c.addLine(to: CGPoint(x: 11.9, y: 11.1))
        c.addLine(to: CGPoint(x: 17.7, y: 11.1))
        c.addCurve(to: CGPoint(x: 18.7, y: 12.2), control1: CGPoint(x: 18.4, y: 11.1), control2: CGPoint(x: 18.7, y: 11.5))
        c.addLine(to: CGPoint(x: 7.5, y: 12.2))
        c.addCurve(to: CGPoint(x: 3.1, y: 9.8), control1: CGPoint(x: 5.9, y: 12.2), control2: CGPoint(x: 4.3, y: 10.9))
        c.addLine(to: CGPoint(x: 3.1, y: 12.2))
        c.addLine(to: CGPoint(x: 2, y: 12.2))
        c.addLine(to: CGPoint(x: 2, y: 7.5))
        c.addCurve(to: CGPoint(x: 3.1, y: 7.5), control1: CGPoint(x: 2, y: 6.7), control2: CGPoint(x: 3.1, y: 6.7))
        c.addLine(to: CGPoint(x: 3.1, y: 8.3))
        c.addCurve(to: CGPoint(x: 8.3, y: 11.1), control1: CGPoint(x: 4.6, y: 9.8), control2: CGPoint(x: 6.4, y: 11.1))
        c.closePath()
        c.move(to: CGPoint(x: 18.2, y: 13.4))
        c.addLine(to: CGPoint(x: 20.9, y: 7.9))
        c.addCurve(to: CGPoint(x: 22.4, y: 8.7), control1: CGPoint(x: 21.5, y: 6.7), control2: CGPoint(x: 23, y: 7.5))
        c.addLine(to: CGPoint(x: 19.7, y: 14.2))
        c.addCurve(to: CGPoint(x: 18.2, y: 13.4), control1: CGPoint(x: 19.1, y: 15.4), control2: CGPoint(x: 17.6, y: 14.6))
        c.closePath()
        c.fillPath()
    }

    private static func render(_ symbol: PilatesSymbol) -> UIImage {
        UIGraphicsImageRenderer(size: CGSize(width: 24, height: 24)).image { context in
            let c = context.cgContext
            c.setStrokeColor(UIColor.black.cgColor)
            c.setLineWidth(1.8)
            c.setLineCap(.round)
            c.setLineJoin(.round)
            func line(_ points: [CGPoint]) {
                guard let first = points.first else { return }
                c.move(to: first)
                for point in points.dropFirst() { c.addLine(to: point) }
                c.strokePath()
            }
            switch symbol {
            case .home:
                reformer(c)
            case .booking:
                c.addPath(UIBezierPath(roundedRect: CGRect(x: 3, y: 5, width: 18, height: 17), cornerRadius: 3).cgPath)
                c.strokePath()
                line([CGPoint(x: 7, y: 3), CGPoint(x: 7, y: 7)])
                line([CGPoint(x: 17, y: 3), CGPoint(x: 17, y: 7)])
                line([CGPoint(x: 3, y: 10), CGPoint(x: 21, y: 10)])
                c.saveGState()
                c.translateBy(x: 3.95, y: 7.6)
                c.scaleBy(x: 0.654, y: 0.654)
                reformer(c)
                c.restoreGState()
            case .packages:
                let back = UIBezierPath()
                back.move(to: CGPoint(x: 6, y: 18)); back.addLine(to: CGPoint(x: 5, y: 18))
                back.addQuadCurve(to: CGPoint(x: 3, y: 16), controlPoint: CGPoint(x: 3, y: 18))
                back.addLine(to: CGPoint(x: 3, y: 5))
                back.addQuadCurve(to: CGPoint(x: 5, y: 3), controlPoint: CGPoint(x: 3, y: 3))
                back.addLine(to: CGPoint(x: 16, y: 3))
                back.addQuadCurve(to: CGPoint(x: 18, y: 5), controlPoint: CGPoint(x: 18, y: 3))
                c.addPath(back.cgPath)
                c.addPath(UIBezierPath(roundedRect: CGRect(x: 7, y: 7, width: 14, height: 15), cornerRadius: 2.5).cgPath)
                c.strokePath()
                line([CGPoint(x: 11, y: 12), CGPoint(x: 17, y: 12)])
                line([CGPoint(x: 11, y: 15), CGPoint(x: 17, y: 15)])
                line([CGPoint(x: 11, y: 19), CGPoint(x: 12, y: 19)])
                line([CGPoint(x: 16, y: 19), CGPoint(x: 17, y: 19)])
            }
        }
    }
}
