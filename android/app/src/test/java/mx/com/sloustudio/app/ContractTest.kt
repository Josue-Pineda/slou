package mx.com.sloustudio.app

import kotlinx.serialization.json.Json
import mx.com.sloustudio.app.data.*
import org.junit.Assert.*
import org.junit.Test

// Every response the app decodes, as the local server really sends it: the
// same Fixtures/ the iOS tests read (ios/SLOUTests, written by
// scripts/ios-fixtures.mjs; see the sourceSets line in app/build.gradle.kts).
// Mirrors ios/SLOUTests/ContractTests.swift check for check.
class ContractTest {
    private val json = Json { ignoreUnknownKeys = true; explicitNulls = false }

    private inline fun <reified T> decode(name: String): T {
        val text = javaClass.classLoader!!.getResource("$name.json")?.readText()
            ?: error("missing fixture $name.json: run npm run test:ios (it writes the fixtures)")
        return runCatching { json.decodeFromString<T>(text) }
            .getOrElse { throw AssertionError("$name.json does not decode as ${T::class.simpleName}: ${it.message}", it) }
    }

    @Test fun config() {
        val login = decode<LoginConfig>("config")
        assertNotNull("/config must say which sign-in options are on", login.login)
        assertNotNull("Android signs in with Google using the web client id", login.googleClientId)
    }

    @Test fun customer() {
        decode<Me>("me")
        val schedule = decode<Schedule>("schedule")
        assertTrue(schedule.beds > 0)
        assertFalse("reception booked her a class in the fixture", schedule.bookings.isEmpty())
        // Classes are listed only while client booking is open (smoke leaves it closed).
        if (schedule.open) assertTrue("her booked class carries `mine`", schedule.classes.any { it.mine != null })
        else assertTrue(schedule.classes.isEmpty())
        val stats = decode<MyStats>("stats")
        assertEquals("the streak card draws Monday to Sunday", 7, stats.week.size)
        assertEquals(6, stats.months.size)
    }

    @Test fun buyPackages() {
        val s = decode<ForSale>("packages-for-sale")
        assertTrue("the fixture server runs with the local Stripe secrets", s.enabled)
        val p = s.packages.first { it.name.startsWith("Fixture 4 clases") }
        assertEquals("4 clases · vigencia 30 días", p.terms)
        // POST /me/checkout answers only { url } (it needs Stripe, so no live fixture).
        val link = json.decodeFromString<CheckoutLink>("""{"url":"https://checkout.stripe.com/c/pay/cs_test_1"}""")
        assertTrue(link.url.startsWith("https://"))
    }

    @Test fun community() {
        val posts = decode<PostList>("posts")
        assertFalse("smoke seeds posts", posts.posts.isEmpty())
        val thread = decode<PostThread>("post-thread")
        assertEquals(posts.posts[0].id, thread.post.id)
        decode<ReportList>("reports")
    }

    @Test fun signIn() {
        val result = decode<SignInResult>("sign-in")
        assertEquals("a new email asks for her profile once", true, result.needsProfile)
        assertNotNull(result.ticket)
        decode<CodeSent>("code-sent")
    }

    @Test fun staff() {
        decode<StaffHome>("staff-home")
        assertFalse(decode<ProductList>("products").products.isEmpty())
        assertFalse(decode<DayClasses>("classes-day").slots.isEmpty())
        assertFalse("the fixture books one person in this class", decode<Roster>("roster").bookings.isEmpty())
        assertFalse(decode<MemberList>("search").members.isEmpty())
        decode<Profile>("profile")
        decode<Recovery>("recovery")
    }

    @Test fun agenda() {
        val agenda = decode<Agenda>("agenda")
        assertEquals(6, agenda.beds)
        assertFalse(agenda.classes.isEmpty())
        assertEquals("class ids must be unique for lazy lists", agenda.classes.size, agenda.classes.map { it.id }.toSet().size)
        for (k in agenda.classes) for (b in k.bookings) assertNotNull("unknown platform ${b.via}: add it to Platform", Platform.from(b.via))
    }

    @Test fun payroll() {
        decode<PayrollWeek>("payroll-week")
        decode<PayrollMonth>("payroll-month")
    }

    @Test fun statsAndEditing() {
        assertEquals(12, decode<FinanceSummary>("finance-summary").trend.size)
        decode<ExpenseOptions>("expenses")
        decode<IncomeOptions>("income")
        assertFalse(decode<ProductList>("catalog").products.isEmpty())
        val home = decode<StaffHome>("staff-home")
        assertNotNull("admins get the home charts", home.insights)
        assertEquals(14, home.insights?.week?.size)
        assertNotNull("the app edits her contact data from the profile", decode<Profile>("profile").phone)
    }
}
