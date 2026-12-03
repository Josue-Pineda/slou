import SwiftUI

// Reception and admin data, shaped like the API's answers (worker/). The
// rules (stamps, rewards, stock, who may do what) stay on the server.

struct Member: Decodable, Identifiable, Equatable {
    let id: String
    let publicId: String
    let name: String?
    let email: String?
    let phoneLast4: String?
    let card: LoyaltyCard
    var displayName: String { name ?? email ?? "Clienta" }
}

struct MemberList: Decodable { let members: [Member] }

struct Product: Decodable, Identifiable, Hashable {
    let id: String
    let name: String
    let category: String
    let group: String?
    let priceCents: Int
    let earnsStamp: Bool
    let trackStock: Bool
    let active: Bool
    let stock: Int?
}
struct ProductList: Decodable { let products: [Product] }

struct SaleItemView: Decodable { let name: String; let qty: Int; let isReward: Bool? }
struct SaleRecord: Decodable { let id: String; let paymentMethod: String; let totalCents: Int; let items: [SaleItemView] }
struct SaleResult: Decodable { let sale: SaleRecord; let member: Member?; let stampsAdded: Int? }

struct DayClasses: Decodable {
    struct Slot: Decodable, Identifiable {
        let slotId: String?
        let planId: String?
        let time: String
        let teacherId: String?
        let teacher: String?
        let client: String?
        let className: String?
        let classId: String?
        let people: Int?
        let cancelled: Int?
        let taughtBy: String?
        var id: String { slotId ?? planId ?? time }
        var recorded: Bool { classId != nil && cancelled != 1 }
    }
    let date: String
    let today: String
    let beds: Int
    let slots: [Slot]
    struct Extra: Decodable, Identifiable {
        let classId: String
        let time: String?
        let people: Int?
        let cancelled: Int?
        let taughtBy: String
        var id: String { classId }
    }
    let extras: [Extra]?
}

struct Roster: Decodable {
    struct Klass: Decodable { let date: String; let time: String; let name: String; let teacher: String? }
    struct Row: Decodable, Identifiable {
        let id: String
        let userId: String
        let bed: Int?
        let via: String?
        let platform: String?
        let status: String
        let source: String?
        let name: String
        let phone: String?
        let healthNotes: String?
        let packageName: String?
        let firstVisit: Int?
        let milestoneTag: String?
        /// Set when she already used every paid visit of the month on a capped platform (TotalPass: 12).
        let platformCap: PlatformCap?
    }
    struct PlatformCap: Decodable, Hashable { let platform: String; let visits: Int; let cap: Int }
    let `class`: Klass
    let beds: Int
    let bookings: [Row]
}


struct StaffHome: Decodable {
    struct Sales: Decodable { let sales: Int; let cents: Int }
    struct Classes: Decodable { let scheduled: Int; let recorded: Int; let overdue: Int }
    struct Alert: Decodable, Hashable { let tone: String; let text: String; let href: String?; let action: String? }
    struct Finance: Decodable { let month: String; let income: Int; let expenses: Int; let result: Int; let owed: Int }
    let today: String
    let sales: Sales
    let classes: Classes
    let alerts: [Alert]
    let finance: Finance?
    let insights: Insights?

    /// Admins only: what the charts on Resumen draw, and the sentences that read them.
    struct Insights: Decodable {
        struct Slice: Decodable, Hashable { let label: String; let cents: Int }
        struct Day: Decodable, Hashable { let date: String; let visits: Int }
        struct Visits: Decodable, Hashable { let label: String; let visits: Int }
        struct Hour: Decodable, Hashable { let label: String; let classes: Int; let avg: Double }
        struct WinBack: Decodable { let count: Int; let names: [String] }
        let incomeMix: [Slice]
        let expenseMix: [Slice]
        let week: [Day]
        let thisWeek: Int
        let lastWeek: Int
        let visitsMix: [Visits]
        let occupancy: [Hour]
        let beds: Int
        let winBack: WinBack
        let highlights: [String]
    }
}

struct Profile: Decodable {
    struct Pack: Decodable, Identifiable { let id: String; let name: String; let credits: Int?; let left: Int?; let expiresOn: String?; let state: String }
    struct Totals: Decodable { let attended: Int; let last30: Int; let noShow: Int; let nextBooking: String?; let spentCents: Int; let sales: Int }
    struct SaleRow: Decodable, Identifiable { let id: String; let createdAt: String; let totalCents: Int; let method: String; let items: String }
    struct Booking: Decodable, Identifiable { let id: String; let date: String; let time: String; let bed: Int?; let status: String }
    let packages: [Pack]
    let totals: Totals
    let sales: [SaleRow]
    let bookings: [Booking]?
    let healthNotes: String?
    // Her contact data, to edit it from the app (same PATCH as the web).
    let firstName: String?
    let lastName: String?
    let phone: String?
    let email: String?
    let marketingOptIn: Int?
}


enum Money {
    /// "$1,250" — centavos only when there are any ("$22,480.80").
    static func mxn(_ cents: Int) -> String {
        let f = NumberFormatter()
        f.numberStyle = .currency
        f.locale = Locale(identifier: "es_MX")
        f.currencySymbol = "$"
        f.minimumFractionDigits = cents % 100 == 0 ? 0 : 2
        f.maximumFractionDigits = f.minimumFractionDigits
        return f.string(from: NSNumber(value: Double(cents) / 100)) ?? "$\(cents / 100)"
    }
}

enum BookingStatus {
    static let label: [String: String] = [
        "booked": "Reservada", "attended": "Llegó", "no_show": "No llegó",
        "cancelled": "Canceló", "late_cancel": "Canceló tarde", "waitlist": "Lista de espera",
    ]
}

enum Plural {
    static func people(_ n: Int) -> String { n == 1 ? "1 persona" : "\(n) personas" }
}

struct Agenda: Decodable {
    struct Booking: Decodable, Identifiable {
        let id: String
        let userId: String
        let bed: Int?
        let via: String
        let platform: String?
        let status: String
        let source: String?
        let name: String
        var firstName: String { name.split(separator: " ").first.map(String.init) ?? name }
    }
    struct Klass: Decodable, Identifiable {
        let date: String
        let time: String
        let name: String
        let teacher: String
        let client: String?
        let started: Bool
        let bookings: [Booking]
        // Two classes can share an hour (timetable + an extra), so the hour alone is not an id.
        var id: String { "\(date) \(time) \(teacher) \(name)" }
        var inBeds: [Booking] { bookings.filter { $0.status != "waitlist" } }
        var waitlist: Int { bookings.filter { $0.status == "waitlist" }.count }
        /// One entry per bed. Bookings without a bed (most platform ones) take the
        /// free beds in order, so the tiles add up to the count, as on the web.
        func seats(_ beds: Int) -> [Booking?] {
            var map: [Booking?] = (1...max(beds, 1)).map { n in inBeds.first { $0.bed == n } }
            for b in inBeds where b.bed == nil || !(1...max(beds, 1)).contains(b.bed!) {
                guard let free = map.firstIndex(where: { $0 == nil }) else { break }
                map[free] = b
            }
            return map
        }
    }
    let from: String
    let to: String
    let beds: Int
    let today: String
    let classes: [Klass]
}

/// How a booking is paid, with the color the agenda gives it (Fitune-style).
enum Platform: String, CaseIterable {
    case package, fitpass, totalpass, wellhub, courtesy
    var label: String {
        switch self {
        case .package: "Paquete SLOU"
        case .fitpass: "Fitpass"
        case .totalpass: "TotalPass"
        case .wellhub: "Wellhub"
        case .courtesy: "Cortesía"
        }
    }
    var short: String { self == .package ? "SLOU" : label }
    var color: Color {
        switch self {
        case .package: Color.brand
        case .fitpass: Color(hex: 0x3F6FB5)
        case .totalpass: Color(hex: 0x2E8B6F)
        case .wellhub: Color(hex: 0xD2553F)
        case .courtesy: Color(hex: 0x8C8577)
        }
    }
    static func of(_ via: String) -> Platform { Platform(rawValue: via) ?? .package }
    /// What reception reads: the booking's own platform when `via` cannot hold it
    /// (ClassPass and Koltin count as courtesy), else the via's name.
    static func label(via: String, platform: String?) -> String {
        switch platform { case "classpass": "ClassPass"; case "koltin": "Koltin"; default: of(via).label }
    }
}
