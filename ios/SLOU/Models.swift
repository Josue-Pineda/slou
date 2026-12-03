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
    let photoUrl: String?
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
    let history: PurchaseHistory?
}

struct Schedule: Decodable {
    struct Waiver: Decodable { let accepted: Bool; let text: String }
    struct Pack: Decodable, Identifiable {
        let id: String; let name: String; let credits: Int?; let left: Int?; let expiresOn: String?
        let productId: String?; let used: Int?; let daysLeft: Int?; let urgency: String?
    }
    struct Mine: Decodable { let id: String; let bed: Int?; let status: String; let position: Int? }
    struct Klass: Decodable, Identifiable {
        struct Details: Decodable { let description: String?; let durationMinutes: Int?; let level: String?; let imageUrl: String? }
        let date: String; let time: String; let name: String; let teacher: String
        let teacherId: String?; let classTypeId: String?; let details: Details?
        let takenBeds: [Int]; let free: Int; let waitlist: Int; let started: Bool; let mine: Mine?
        let waitlistCount: Int?; let freeCancelUntil: String?; let freeCancelLocal: String?
        var id: String { "\(date) \(time)" }
    }
    struct Booking: Decodable, Identifiable { let id: String; let date: String; let time: String; let bed: Int?; let status: String; let position: Int? }
    struct RoutineSuggestion: Decodable { let date: String; let time: String; let name: String; let teacher: String; let free: Int; let reason: String }

    let cancellationPolicy: String?
    let open: Bool
    let cancelHours: Int
    let beds: Int
    let notifyNudges: Bool?
    let waiver: Waiver
    let packages: [Pack]
    let classes: [Klass]
    let bookings: [Booking]
    let routineSuggestion: RoutineSuggestion?
}

// Dates arrive as plain "YYYY-MM-DD" and "HH:MM" in the studio's time.
enum Fmt {
    private static let mx = Locale(identifier: "es_MX")
    static func day(_ iso: String) -> Date {
        let f = DateFormatter(); f.locale = mx; f.dateFormat = "yyyy-MM-dd"; f.timeZone = .current
        return f.date(from: iso) ?? .now
    }
    // Purchases arrive in UTC; their calendar day belongs to the studio.
    static func purchaseDate(_ timestamp: String) -> String {
        let parser = ISO8601DateFormatter()
        parser.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        var date = parser.date(from: timestamp)
        if date == nil { parser.formatOptions = [.withInternetDateTime]; date = parser.date(from: timestamp) }
        guard let date else { return long(String(timestamp.prefix(10))) }
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(identifier: "America/Mexico_City")
        formatter.dateFormat = "yyyy-MM-dd"
        return long(formatter.string(from: date))
    }
    static func weekday(_ iso: String) -> String { day(iso).formatted(.dateTime.weekday(.abbreviated).locale(mx)).firstUpper }
    static func dayNumber(_ iso: String) -> String { day(iso).formatted(.dateTime.day().locale(mx)) }
    static func long(_ iso: String) -> String { day(iso).formatted(.dateTime.weekday(.wide).day().month(.wide).locale(mx)).replacingOccurrences(of: ",", with: "").firstUpper }
    /// "07:00" → "7:00 am". Also reads "7:00" and "7:00 pm" (rows imported from a
    /// spreadsheet once had that), so a stray format never shows as "12:00 am am".
    static func time(_ hhmm: String) -> String {
        let parts = hhmm.lowercased().split(whereSeparator: { $0 == ":" || $0 == " " })
        guard parts.count >= 2, var h = Int(parts[0]), let m = Int(parts[1].prefix(2)), (0..<24).contains(h), (0..<60).contains(m) else { return hhmm }
        if parts.count > 2 { h = h % 12 + (parts[2].hasPrefix("p") ? 12 : 0) }
        return "\(h % 12 == 0 ? 12 : h % 12):\(String(format: "%02d", m)) \(h < 12 ? "am" : "pm")"
    }
}

extension String {
    /// "jueves 26 de noviembre" → "Jueves 26 de noviembre" (Spanish keeps the rest lowercase).
    var firstUpper: String { prefix(1).uppercased() + dropFirst() }
}

struct PurchaseHistory: Decodable {
    struct Purchase: Decodable, Identifiable {
        struct Item: Decodable { let name: String; let qty: Int }
        let id: String; let createdAt: String; let items: [Item]
    }
    let visits: [Purchase]
    let bookings: [Schedule.Booking]?
}
