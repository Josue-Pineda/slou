package mx.com.sloustudio.app.data

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

// Reception and admin data, shaped like the API's answers (worker/) and like
// ios/SLOU/StaffModels.swift. The rules (who may do what, prices, payroll)
// stay on the server.

@Serializable
data class Member(
    val id: String,
    val publicId: String,
    val name: String? = null,
    val email: String? = null,
    val phoneLast4: String? = null,
    val card: LoyaltyCard,
) { val displayName get() = name ?: email ?: "Clienta" }

@Serializable data class MemberList(val members: List<Member>)

@Serializable
data class Product(
    val id: String,
    val name: String,
    val category: String,
    val group: String? = null,
    val priceCents: Int,
    val earnsStamp: Boolean,
    val trackStock: Boolean,
    val active: Boolean,
    val stock: Int? = null,
)

@Serializable data class ProductList(val products: List<Product>)

@Serializable data class SaleItemView(val name: String, val qty: Int, val isReward: Boolean? = null)
@Serializable data class SaleRecord(val id: String, val paymentMethod: String, val totalCents: Int, val items: List<SaleItemView>)
@Serializable data class SaleResult(val sale: SaleRecord, val member: Member? = null, val stampsAdded: Int? = null)

@Serializable
data class DayClasses(val date: String, val today: String, val beds: Int, val slots: List<Slot>) {
    @Serializable data class Slot(
        val slotId: String? = null,
        val planId: String? = null,
        val time: String,
        val teacherId: String? = null,
        val teacher: String? = null,
        val client: String? = null,
        val classId: String? = null,
        val people: Int? = null,
        val cancelled: Int? = null,
        val taughtBy: String? = null,
    ) {
        val id get() = slotId ?: planId ?: time
        val recorded get() = classId != null && cancelled != 1
    }
}

@Serializable
data class Roster(@SerialName("class") val klass: Klass, val beds: Int, val bookings: List<Row>) {
    @Serializable data class Klass(val date: String, val time: String, val name: String, val teacher: String? = null)
    @Serializable data class Row(
        val id: String,
        val userId: String,
        val bed: Int? = null,
        val via: String? = null,
        val platform: String? = null,
        val status: String,
        val source: String? = null,
        val name: String,
        val phone: String? = null,
        val healthNotes: String? = null,
        val packageName: String? = null,
    )
}

@Serializable
data class StaffHome(
    val today: String,
    val sales: Sales,
    val classes: Classes,
    val alerts: List<Alert>,
    val finance: Finance? = null,
    val insights: Insights? = null,
) {
    @Serializable data class Sales(val sales: Int, val cents: Int)
    @Serializable data class Classes(val scheduled: Int, val recorded: Int, val overdue: Int)
    @Serializable data class Alert(val tone: String, val text: String, val href: String? = null, val action: String? = null)
    @Serializable data class Finance(val month: String, val income: Int, val expenses: Int, val result: Int, val owed: Int)

    /** Admins only: what the charts on Resumen draw, and the sentences that read them. */
    @Serializable data class Insights(
        val incomeMix: List<Slice>,
        val expenseMix: List<Slice>,
        val week: List<Day>,
        val thisWeek: Int,
        val lastWeek: Int,
        val visitsMix: List<Visits>,
        val occupancy: List<Hour>,
        val beds: Int,
        val winBack: WinBack,
        val highlights: List<String>,
    ) {
        @Serializable data class Slice(val label: String, val cents: Int)
        @Serializable data class Day(val date: String, val visits: Int)
        @Serializable data class Visits(val label: String, val visits: Int)
        @Serializable data class Hour(val label: String, val classes: Int, val avg: Double)
        @Serializable data class WinBack(val count: Int, val names: List<String>)
    }
}

@Serializable
data class Profile(
    val packages: List<Pack>,
    val totals: Totals,
    val sales: List<SaleRow>,
    val bookings: List<Booking>? = null,
    val healthNotes: String? = null,
    // Her contact data, to edit it from the app (same PATCH as the web).
    val firstName: String? = null,
    val lastName: String? = null,
    val phone: String? = null,
    val email: String? = null,
    val marketingOptIn: Int? = null,
) {
    @Serializable data class Pack(val id: String, val name: String, val credits: Int? = null, val left: Int? = null, val expiresOn: String? = null, val state: String)
    @Serializable data class Totals(val attended: Int, val last30: Int, val noShow: Int, val nextBooking: String? = null, val spentCents: Int, val sales: Int)
    @Serializable data class SaleRow(val id: String, val createdAt: String, val totalCents: Int, val method: String, val items: String)
    @Serializable data class Booking(val id: String, val date: String, val time: String, val bed: Int? = null, val status: String)
}

@Serializable data class Recovery(val url: String, val expiresAt: String)

@Serializable
data class Agenda(val from: String, val to: String, val beds: Int, val today: String, val classes: List<Klass>) {
    @Serializable data class Booking(
        val id: String,
        val userId: String,
        val bed: Int? = null,
        val via: String,
        val platform: String? = null,
        val status: String,
        val source: String? = null,
        val name: String,
    ) { val firstName get() = name.split(" ").firstOrNull() ?: name }

    @Serializable data class Klass(
        val date: String,
        val time: String,
        val name: String,
        val teacher: String,
        val client: String? = null,
        val started: Boolean,
        val bookings: List<Booking>,
    ) {
        // Two classes can share an hour (timetable + an extra), so the hour alone is not an id.
        val id get() = "$date $time $teacher $name"
        val inBeds get() = bookings.filter { it.status != "waitlist" }
        val waitlist get() = bookings.count { it.status == "waitlist" }

        /** One entry per bed. Bookings without a bed take the free beds in order, as on the web. */
        fun seats(beds: Int): List<Booking?> {
            val n = maxOf(beds, 1)
            val map = MutableList<Booking?>(n) { i -> inBeds.firstOrNull { it.bed == i + 1 } }
            for (b in inBeds.filter { it.bed == null || it.bed !in 1..n }) {
                val free = map.indexOfFirst { it == null }
                if (free < 0) break
                map[free] = b
            }
            return map
        }
    }
}

// ---------- payroll ----------

@Serializable
data class PayrollWeek(val today: String, val week: Week, val teachers: List<Teacher>, val recent: List<Payment>, val tiers: List<Tier>) {
    @Serializable data class Week(val start: String, val end: String)
    @Serializable data class Item(
        val id: String? = null, val kind: String? = null, val time: String? = null, val people: Int? = null,
        val cancelled: Boolean, val payCents: Int, val custom: Boolean? = null, val note: String? = null,
        val client: String? = null, val recorded: Boolean,
    )
    @Serializable data class Day(val date: String, val classes: Int, val cents: Int, val items: List<Item>)
    @Serializable data class Teacher(
        val id: String, val name: String, val partner: Boolean, val scheme: String, val perClassCents: Int? = null,
        val days: List<Day>, val weekCents: Int, val paidCents: Int, val pendingCents: Int, val earlierCents: Int,
        val creditCents: Int? = null, val upcoming: Int, val lastMethod: String, val lastPaidFrom: String,
    )
    @Serializable data class Payment(
        val id: String, val teacher: String, val date: String, val amountCents: Int, val method: String,
        val paidFrom: String, val weekStart: String? = null,
    )
    @Serializable data class Tier(val minPeople: Int, val rateCents: Int)
}

@Serializable
data class PayrollMonth(val month: String, val teachers: List<Teacher>) {
    @Serializable data class Teacher(
        val id: String, val name: String, val scheme: String, val active: Int, val classes: Int, val people: Int,
        val earnedCents: Int, val paidCents: Int, val owedCents: Int,
    )
}

// ---------- finance ----------

@Serializable
data class FinanceSummary(
    val month: String,
    val income: Income,
    val expenses: Expenses,
    val result: Int,
    val margin: Int? = null,
    val teachersOwedCents: Int,
    val trend: List<Month>,
) {
    @Serializable data class Line(val name: String? = null, val category: String? = null, val concept: String? = null, val cents: Int)
    @Serializable data class Income(
        val platforms: Int, val counter: Int, val other: Int, val total: Int,
        @SerialName("platforms_detail") val platformsDetail: List<Line>,
        @SerialName("other_detail") val otherDetail: List<Line>,
        @SerialName("counter_detail") val counterDetail: List<Line>,
    )
    @Serializable data class Expenses(
        val teachers: Int, val fixed: Int, val variable: Int, val total: Int,
        @SerialName("teachers_detail") val teachersDetail: List<Line>,
        @SerialName("fixed_detail") val fixedDetail: List<Line>,
        @SerialName("variable_detail") val variableDetail: List<Line>,
    )
    @Serializable data class Month(val month: String, val income: Int, val expenses: Int, val result: Int)
}

@Serializable
data class ExpenseOptions(val month: String, val recurring: List<Recurring>, val entries: List<Entry>, val categories: List<String>, val accounts: List<String>) {
    @Serializable data class Recurring(
        val id: String, val name: String, val active: Int, val due: Int? = null, val paidCents: Int,
        val lastCents: Int? = null, val expectedCents: Int? = null,
    )
    @Serializable data class Entry(
        val id: String, val kind: String, val category: String, val concept: String, val spentOn: String? = null,
        val amountCents: Int, val paidFrom: String, val voidedAt: String? = null,
    )
}

@Serializable
data class IncomeOptions(val month: String, val sources: List<Source>, val entries: List<Entry>) {
    @Serializable data class Source(val id: String, val name: String, val kind: String, val active: Int)
    @Serializable data class Entry(
        val id: String, val source: String, val period: String, val receivedOn: String? = null, val amountCents: Int,
        val visits: Int? = null, val note: String? = null, val voidedAt: String? = null,
    )
}

/** How a booking is paid, with the color the agenda gives it (Fitune-style). */
enum class Platform(val label: String, val color: Long) {
    PACKAGE("Paquete SLOU", 0xFFB79E81),
    FITPASS("Fitpass", 0xFF3F6FB5),
    TOTALPASS("TotalPass", 0xFF2E8B6F),
    WELLHUB("Wellhub", 0xFFD2553F),
    COURTESY("Cortesía", 0xFF8C8577);

    val short get() = if (this == PACKAGE) "SLOU" else label

    companion object {
        fun from(via: String): Platform? = entries.firstOrNull { it.name.lowercase() == via }
        fun of(via: String): Platform = from(via) ?: PACKAGE

        /** The booking's own platform when `via` cannot hold it (ClassPass and Koltin count as courtesy). */
        fun label(via: String, platform: String?) = when (platform) {
            "classpass" -> "ClassPass"
            "koltin" -> "Koltin"
            else -> of(via).label
        }
    }
}
