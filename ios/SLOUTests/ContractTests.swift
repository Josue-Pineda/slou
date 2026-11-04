import XCTest
@testable import SLOU

// Every response the app decodes, as the local server really sends it
// (Fixtures/, written by scripts/ios-fixtures.mjs). A renamed or retyped field
// on the server fails here, not as an empty screen on her phone.
final class ContractTests: XCTestCase {
    private func decode<T: Decodable>(_ name: String, as: T.Type = T.self, file: StaticString = #filePath, line: UInt = #line) throws -> T {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: name, withExtension: "json"), "missing fixture \(name).json: run npm run test:ios", file: file, line: line)
        do { return try JSONDecoder().decode(T.self, from: Data(contentsOf: url)) }
        catch { XCTFail("\(name).json does not decode as \(T.self): \(error)", file: file, line: line); throw error }
    }

    func testClassCatalogs() throws {
        let data = try decode("class-catalogs", as: ClassCatalogData.self)
        XCTAssertTrue(data.types.contains { $0.id == "class-default" })
        XCTAssertTrue(data.groups.contains { $0.id == "studio" })
        XCTAssertFalse(data.today.isEmpty)
    }

    func testConfig() throws {
        let login = try decode("config", as: LoginConfig.self)
        XCTAssertNotNil(login.login, "/config must say which sign-in options are on")
        _ = try decode("config", as: AppConfig.self)
    }

    func testCustomer() throws {
        let me = try decode("me", as: Me.self)
        XCTAssertNotNil(me.history?.bookings, "client history includes her own reservations")
        let schedule = try decode("schedule", as: Schedule.self)
        XCTAssertGreaterThan(schedule.beds, 0)
        XCTAssertFalse(schedule.bookings.isEmpty, "reception booked her a class in the fixture")
        // Classes are listed only while client booking is open (smoke leaves it closed).
        if schedule.open { XCTAssertTrue(schedule.classes.contains { $0.mine != nil }, "her booked class carries `mine`") }
        else { XCTAssertTrue(schedule.classes.isEmpty) }
        let stats = try decode("stats", as: MyStats.self)
        XCTAssertEqual(stats.week.count, 7, "the streak card draws Monday to Sunday")
        XCTAssertEqual(stats.months.count, 6)
        let days = try XCTUnwrap(stats.monthDays)
        XCTAssertTrue((28...31).contains(days.count))
        XCTAssertEqual(Set(days.map(\.date)).count, days.count)
        XCTAssertTrue(days.allSatisfy { $0.date.prefix(7) == days.first?.date.prefix(7) })
    }

    func testBuyPackages() throws {
        let s = try decode("packages-for-sale", as: ForSale.self)
        XCTAssertTrue(s.enabled, "the fixture server runs with the local Stripe secrets")
        let p = try XCTUnwrap(s.packages.first { $0.name.hasPrefix("Fixture 4 clases") })
        XCTAssertEqual(p.terms, "4 clases · vigencia 30 días")
        // POST /me/checkout answers only { url } (it needs Stripe, so no live fixture).
        let link = try JSONDecoder().decode(CheckoutLink.self, from: Data(#"{"url":"https://checkout.stripe.com/c/pay/cs_test_1"}"#.utf8))
        XCTAssertNotNil(URL(string: link.url))
    }

    func testCommunity() throws {
        let posts = try decode("posts", as: PostList.self)
        XCTAssertFalse(posts.posts.isEmpty, "smoke seeds posts")
        let thread = try decode("post-thread", as: PostThread.self)
        XCTAssertEqual(thread.post.id, posts.posts[0].id)
        _ = try decode("reports", as: ReportList.self)
    }

    func testSignIn() throws {
        let result = try decode("sign-in", as: SignInResult.self)
        XCTAssertEqual(result.needsProfile, true, "a new email asks for her profile once")
        XCTAssertNotNil(result.ticket)
    }

    func testStaff() throws {
        _ = try decode("staff-home", as: StaffHome.self)
        let products = try decode("products", as: ProductList.self)
        XCTAssertFalse(products.products.isEmpty)
        let day = try decode("classes-day", as: DayClasses.self)
        XCTAssertFalse(day.slots.isEmpty)
        let roster = try decode("roster", as: Roster.self)
        XCTAssertFalse(roster.bookings.isEmpty, "the fixture books one person in this class")
        let search = try decode("search", as: MemberList.self)
        XCTAssertFalse(search.members.isEmpty)
        _ = try decode("profile", as: Profile.self)
    }

    func testAgenda() throws {
        let agenda = try decode("agenda", as: Agenda.self)
        XCTAssertEqual(agenda.beds, 6)
        XCTAssertFalse(agenda.classes.isEmpty)
        XCTAssertEqual(Set(agenda.classes.map(\.id)).count, agenda.classes.count, "class ids must be unique for ForEach")
        for k in agenda.classes {
            for b in k.bookings { XCTAssertNotNil(Platform(rawValue: b.via), "unknown platform \(b.via): add it to Platform") }
        }
    }

    func testPayroll() throws {
        _ = try decode("payroll-week", as: PayrollWeek.self)
        _ = try decode("payroll-month", as: PayrollMonth.self)
    }

    func testStatsAndEditing() throws {
        let summary = try decode("finance-summary", as: FinanceSummary.self)
        XCTAssertEqual(summary.trend.count, 12)
        _ = try decode("expenses", as: ExpenseOptions.self)
        _ = try decode("income", as: IncomeOptions.self)
        let catalog = try decode("catalog", as: ProductList.self)
        XCTAssertFalse(catalog.products.isEmpty)
        let home = try decode("staff-home", as: StaffHome.self)
        XCTAssertNotNil(home.insights, "admins get the home charts")
        XCTAssertEqual(home.insights?.week.count, 14)
        let profile = try decode("profile", as: Profile.self)
        XCTAssertNotNil(profile.phone, "the app edits her contact data from the profile")
    }
}
