import Foundation

// Shapes returned by the API (see src/api.ts and src/Book.tsx in the web app).

struct User: Decodable, Equatable {
    let id: String
    let publicId: String
    let email: String
    let firstName: String?
    let lastName: String?
    let name: String?
    let role: String
}

struct LoyaltyCard: Decodable, Equatable {
    let balance: Int
    let rewardsAvailable: Int
    let progress: Int
    let stampsPerReward: Int
}

struct Me: Decodable {
    let user: User
    let card: LoyaltyCard
}

struct Schedule: Decodable {
    struct Waiver: Decodable { let accepted: Bool; let text: String }
    struct Pack: Decodable, Identifiable { let id: String; let name: String; let credits: Int?; let left: Int?; let expiresOn: String? }
    struct Mine: Decodable { let id: String; let bed: Int?; let status: String }
    struct Klass: Decodable, Identifiable {
        let date: String; let time: String; let name: String; let teacher: String
        let takenBeds: [Int]; let free: Int; let waitlist: Int; let started: Bool; let mine: Mine?
        var id: String { "\(date) \(time)" }
    }
    struct Booking: Decodable, Identifiable { let id: String; let date: String; let time: String; let bed: Int?; let status: String }

    let open: Bool
    let cancelHours: Int
    let beds: Int
    let waiver: Waiver
    let packages: [Pack]
    let classes: [Klass]
    let bookings: [Booking]
}

// Dates arrive as plain "YYYY-MM-DD" and "HH:MM" in the studio's time.
enum Fmt {
    private static let mx = Locale(identifier: "es_MX")
    static func day(_ iso: String) -> Date {
        let f = DateFormatter(); f.locale = mx; f.dateFormat = "yyyy-MM-dd"; f.timeZone = .current
        return f.date(from: iso) ?? .now
    }
    static func weekday(_ iso: String) -> String { day(iso).formatted(.dateTime.weekday(.abbreviated).locale(mx)).firstUpper }
    static func dayNumber(_ iso: String) -> String { day(iso).formatted(.dateTime.day().locale(mx)) }
    static func long(_ iso: String) -> String { day(iso).formatted(.dateTime.weekday(.wide).day().month(.wide).locale(mx)).replacingOccurrences(of: ",", with: "").firstUpper }
    static func time(_ hhmm: String) -> String {
        let h = Int(hhmm.prefix(2)) ?? 0
        return "\(h % 12 == 0 ? 12 : h % 12):\(hhmm.suffix(2)) \(h < 12 ? "am" : "pm")"
    }
}

extension String {
    /// "jueves 26 de noviembre" → "Jueves 26 de noviembre" (Spanish keeps the rest lowercase).
    var firstUpper: String { prefix(1).uppercased() + dropFirst() }
}
