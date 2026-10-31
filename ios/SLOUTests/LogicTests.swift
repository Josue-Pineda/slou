import XCTest
@testable import SLOU

// The app's own rules, without a server: how hours, money and dates read, and
// how the agenda seats people on the six reformers.
final class FormatTests: XCTestCase {
    func testTime() {
        XCTAssertEqual(Fmt.time("07:00"), "7:00 am")
        XCTAssertEqual(Fmt.time("05:00"), "5:00 am")
        XCTAssertEqual(Fmt.time("12:30"), "12:30 pm")
        XCTAssertEqual(Fmt.time("00:15"), "12:15 am")
        XCTAssertEqual(Fmt.time("21:00"), "9:00 pm")
        // Formats seen in imported data.
        XCTAssertEqual(Fmt.time("7:00"), "7:00 am")
        XCTAssertEqual(Fmt.time("5:00 pm"), "5:00 pm")
        XCTAssertEqual(Fmt.time("12:00 am"), "12:00 am")
        XCTAssertEqual(Fmt.time("garbage"), "garbage", "unknown text shows as is, never a made-up hour")
    }

    func testPurchaseDateUsesStudioDay() {
        XCTAssertEqual(Fmt.purchaseDate("2026-10-31T03:00:00.000Z"), "Viernes 30 de octubre")
        XCTAssertEqual(Fmt.purchaseDate("2026-10-31T06:00:00Z"), "Sábado 31 de octubre")
    }

    func testDates() {
        XCTAssertEqual(AgendaView.iso(Fmt.day("2026-10-27")), "2026-10-27", "day and iso round-trip in the phone's time zone")
        XCTAssertEqual(Fmt.long("2026-10-27"), "Martes 27 de octubre")
        XCTAssertEqual(Fmt.weekday("2026-11-01"), "Dom")
        XCTAssertEqual(Fmt.monthShort("2026-10"), "oct")
    }

    func testWeekAndMonthShift() {
        XCTAssertEqual(PayDate.shift("2026-10-26", days: 7), "2026-11-02")
        XCTAssertEqual(PayDate.shift("2026-11-02", days: -7), "2026-10-26")
        XCTAssertEqual(PayDate.shiftMonth("2026-10", by: 1), "2026-11")
        XCTAssertEqual(PayDate.shiftMonth("2026-01", by: -1), "2025-12")
        XCTAssertEqual(PayDate.shiftMonth("2026-10", by: 36), "2029-10", "months, not 30-day steps")
    }

    func testMoneyAndPlurals() {
        XCTAssertEqual(Money.mxn(125_000), "$1,250")
        XCTAssertEqual(Money.mxn(2_248_080), "$22,480.80")
        XCTAssertEqual(Plural.people(1), "1 persona")
        XCTAssertEqual(Plural.people(0), "0 personas")
    }

    func testMoneyInputAndCompact() {
        XCTAssertEqual(MoneyInput.cents("1,250.50"), 125050)
        XCTAssertEqual(MoneyInput.cents("$400"), 40000)
        XCTAssertEqual(MoneyInput.cents("abc"), 0)
        XCTAssertEqual(MoneyInput.text(40000), "400")
        XCTAssertEqual(MoneyInput.text(125050), "1250.50")
        XCTAssertEqual(Compact.mxn(4_520_000), "$45.2k")
        XCTAssertEqual(Compact.mxn(99_900), "$999")
        XCTAssertEqual(Compact.mxn(25_000_000), "$250k")
        XCTAssertEqual(Compact.mxn(101_313_498), "$1.0M")
    }

    func testFavoriteWeekday() {
        XCTAssertEqual(StatsGrid.weekdayName(1), "lunes")
        XCTAssertEqual(StatsGrid.weekdayName(7), "domingos")
        XCTAssertNil(StatsGrid.weekdayName(0), "0 is not a day in the API's 1–7 convention")
    }

    func testPlatforms() {
        XCTAssertEqual(Platform.allCases.map(\.rawValue), ["package", "fitpass", "totalpass", "wellhub", "courtesy"], "same set as the web calendar")
        XCTAssertEqual(Platform.of("somethingNew"), .package)
        XCTAssertEqual(Platform.label(via: "courtesy", platform: "classpass"), "ClassPass")
        XCTAssertEqual(Platform.label(via: "courtesy", platform: nil), "Cortesía")
    }

    func testGoogleTokenResponse() {
        // The shape Google's token endpoint returns: numbers next to strings.
        let body = #"{"access_token":"ya29.x","expires_in":3599,"scope":"openid email profile","token_type":"Bearer","id_token":"eyJ.abc.def"}"#
        XCTAssertEqual(GoogleSignIn.idToken(from: Data(body.utf8)), "eyJ.abc.def")
        XCTAssertNil(GoogleSignIn.idToken(from: Data(#"{"error":"invalid_grant"}"#.utf8)))
    }
}

final class AgendaSeatsTests: XCTestCase {
    private func booking(_ id: String, bed: Int?, via: String = "package", status: String = "booked") -> Agenda.Booking {
        let json = #"{"id":"\#(id)","userId":"u\#(id)","bed":\#(bed.map(String.init) ?? "null"),"via":"\#(via)","status":"\#(status)","source":"slou","name":"Clienta \#(id)"}"#
        return try! JSONDecoder().decode(Agenda.Booking.self, from: Data(json.utf8))
    }
    private func klass(_ bookings: [Agenda.Booking], time: String = "07:00", teacher: String = "Meli") -> Agenda.Klass {
        let list = bookings.map { b in #"{"id":"\#(b.id)","userId":"\#(b.userId)","bed":\#(b.bed.map(String.init) ?? "null"),"via":"\#(b.via)","status":"\#(b.status)","source":"slou","name":"\#(b.name)"}"# }
        let json = #"{"date":"2026-10-27","time":"\#(time)","name":"Pilates","teacher":"\#(teacher)","client":null,"started":false,"bookings":[\#(list.joined(separator: ","))]}"#
        return try! JSONDecoder().decode(Agenda.Klass.self, from: Data(json.utf8))
    }

    func testBookingsWithoutBedFillFreeBeds() {
        let k = klass([booking("a", bed: 2), booking("b", bed: nil, via: "fitpass"), booking("c", bed: nil, via: "totalpass")])
        let seats = k.seats(6)
        XCTAssertEqual(seats.count, 6)
        XCTAssertEqual(seats.compactMap { $0 }.count, 3, "every booking shows on a bed")
        XCTAssertEqual(seats[1]?.id, "a", "a chosen bed keeps its place")
        XCTAssertEqual(seats[0]?.id, "b")
        XCTAssertEqual(seats[2]?.id, "c")
    }

    func testWaitlistTakesNoBed() {
        let k = klass([booking("a", bed: 1), booking("w", bed: nil, status: "waitlist")])
        XCTAssertEqual(k.seats(6).compactMap { $0 }.count, 1)
        XCTAssertEqual(k.waitlist, 1)
    }

    func testFullClassDropsNobodyAndAddsNoBed() {
        let k = klass((1...7).map { booking("\($0)", bed: $0 <= 6 ? $0 : nil) })
        XCTAssertEqual(k.seats(6).count, 6)
    }

    func testSameHourClassesHaveDifferentIds() {
        XCTAssertNotEqual(klass([], teacher: "Meli").id, klass([], teacher: "Sof").id)
    }
}
