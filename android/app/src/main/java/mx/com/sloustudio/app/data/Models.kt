package mx.com.sloustudio.app.data

import kotlinx.serialization.Serializable

// Shapes returned by the API, field for field the ones the iOS app decodes
// (ios/SLOU/Models.swift and friends). Required here = required there; a
// renamed or retyped field on the server fails ContractTest, not her screen.

@Serializable
data class User(
    val id: String,
    val publicId: String,
    val email: String,
    val firstName: String? = null,
    val lastName: String? = null,
    val name: String? = null,
    val role: String,
    val photoUrl: String? = null,
)

@Serializable
data class LoyaltyCard(val balance: Int, val rewardsAvailable: Int, val progress: Int, val stampsPerReward: Int)

@Serializable
data class Me(val user: User, val card: LoyaltyCard, val customPhoto: Boolean = false)

@Serializable
data class VisitRanking(val participating: Boolean, val entries: List<Entry>) {
    @Serializable data class Entry(val place: Int, val firstName: String, val mine: Boolean)
}

@Serializable
data class Schedule(
    val cancellationPolicy: String? = null,
    val open: Boolean,
    val cancelHours: Int,
    val reminderHours: Int? = null,
    val beds: Int,
    val notifyNudges: Boolean = true,
    val waiver: Waiver,
    val packages: List<Pack>,
    val classes: List<Klass>,
    val bookings: List<Booking>,
    val routineSuggestion: RoutineSuggestion? = null,
) {
    @Serializable data class Waiver(val accepted: Boolean, val text: String)
    @Serializable data class Pack(
        val id: String, val name: String, val credits: Int? = null, val left: Int? = null,
        val expiresOn: String? = null, val purchasedOn: String? = null, val status: String? = null,
        val productId: String? = null, val used: Int? = null, val daysLeft: Int? = null, val urgency: String? = null,
    )
    @Serializable data class Mine(val id: String, val bed: Int? = null, val status: String, val position: Int? = null)
    @Serializable data class ClassDetails(val description: String? = null, val durationMinutes: Int? = null, val level: String? = null, val imageUrl: String? = null)
    @Serializable data class Klass(
        val date: String, val time: String, val name: String, val teacher: String,
        val takenBeds: List<Int>, val free: Int, val waitlist: Int, val started: Boolean, val mine: Mine? = null,
        val teacherId: String? = null, val classTypeId: String? = null, val details: ClassDetails? = null,
        val waitlistCount: Int? = null, val freeCancelUntil: String? = null, val freeCancelLocal: String? = null,
    ) { val id get() = "$date $time" }
    @Serializable data class Booking(val id: String, val date: String, val time: String, val bed: Int? = null, val status: String, val position: Int? = null)
    @Serializable data class RoutineSuggestion(
        val date: String, val time: String, val name: String, val teacher: String, val free: Int, val reason: String,
    )
}

@Serializable
data class PackageOverview(val packages: List<Schedule.Pack>, val history: List<Schedule.Pack>, val hasMore: Boolean)

@Serializable
data class MyStats(
    val total: Int,
    val days: Int,
    val thisMonth: Int,
    val last30: Int,
    val streakWeeks: Int,
    val bestStreakWeeks: Int,
    val attendedThisWeek: Boolean,
    val week: List<Day>,
    val months: List<Month>,
    val favoriteWeekday: Int? = null,
    val favoriteHour: Int? = null,
    val firstClass: String? = null,
    val nextMilestone: Int? = null,
    val reachedMilestone: Int? = null,
    val classesToNextMilestone: Int? = null,
    val justHitMilestone: Int? = null,
    val weeklyGoal: Int = 2,
    val thisWeekCount: Int = 0,
    val welcomeStage: WelcomeStage? = null,
    val returnedAfterBreak: Boolean = false,
    val notifyNudges: Boolean = true,
) {
    @Serializable data class Day(val date: String, val attended: Boolean, val booked: Boolean)
    @Serializable data class Month(val month: String, val classes: Int)
    @Serializable data class WelcomeStage(val done: Int, val target: Int)
}

@Serializable
data class ClientPreferences(val weeklyGoal: Int? = null, val notifyNudges: Boolean? = null)

// ---------- sign-in ----------

/** /config: which doors are on. `googleClientId` is the web client, the audience the server checks. */
@Serializable
data class LoginConfig(
    val appSignup: String? = null,
    val androidSignup: String? = null,
    val integrityProjectNumber: String? = null,
    val googleClientId: String? = null,
    val turnstileSiteKey: String? = null,
    val devLogin: Boolean? = null,
    val login: Doors? = null,
) {
    @Serializable data class Doors(val password: Boolean = false, val email: Boolean, val phone: String? = null, val google: Boolean, val apple: Boolean)

    /**
     * How this app may sign people up: "open", "closed" (or "integrity" once the
     * server verifies Play Integrity and says so in `androidSignup`). Until then
     * `appSignup` is the iPhone's answer: "attest" means App Attest, which this
     * app cannot give, so sign-up is open here only while Turnstile is off.
     */
    val signup: String? get() = androidSignup ?: when (appSignup) {
        "attest" -> if (turnstileSiteKey == null) "open" else "closed"
        else -> appSignup
    }
}

@Serializable
data class SignInResult(val needsProfile: Boolean? = null, val ticket: String? = null, val profile: Profile? = null) {
    @Serializable data class Profile(
        val email: String? = null, val emailVerified: Boolean, val phone: String? = null, val phoneVerified: Boolean,
        val firstName: String? = null, val lastName: String? = null,
    )
}

@Serializable data class CodeSent(val devCode: String? = null)

// ---------- community ----------

@Serializable
data class Post(
    val id: String,
    val title: String? = null,
    val body: String,
    val pinned: Boolean,
    val createdAt: String,
    val likes: Int,
    val comments: Int? = null,
    val liked: Boolean,
    val images: List<String>? = null,
)

@Serializable data class PostList(val posts: List<Post>)

@Serializable
data class Comment(val id: String, val body: String, val createdAt: String, val userId: String, val author: String, val hidden: Boolean, val mine: Boolean)

@Serializable data class PostThread(val post: Post, val comments: List<Comment>)

@Serializable
data class Report(
    val id: String, val reason: String? = null, val commentId: String, val body: String, val hidden: Boolean,
    val author: String, val postTitle: String? = null, val reports: Int,
)

@Serializable data class ReportList(val reports: List<Report>)

// ---------- buying packages ----------

@Serializable
data class ForSale(val enabled: Boolean, val url: String? = null, val recommendedId: String? = null, val packages: List<Pack>) {
    @Serializable data class Pack(
        val id: String, val name: String, val priceCents: Int, val credits: Int? = null, val days: Int? = null,
        val description: String? = null, val firstTime: Boolean,
        val pricePerClassCents: Int? = null, val savingsPct: Int? = null, val badge: String? = null,
        val rulesTags: List<String> = emptyList(),
    ) {
        val terms: String get() {
            val classes = credits?.let { if (it == 1) "1 clase" else "$it clases" } ?: "Clases ilimitadas"
            return days?.let { "$classes · vigencia $it días" } ?: classes
        }
    }
}

@Serializable data class CheckoutLink(val url: String)

// ---------- security: active sessions & passkeys ----------

@Serializable
data class AuthSession(
    val id: String,
    val device: String = "Dispositivo",
    val current: Boolean = false,
    val createdAt: String = "",
    val lastUsedAt: String? = null,
    val expiresAt: String? = null,
)

@Serializable data class AuthSessionsResponse(val sessions: List<AuthSession>)

@Serializable
data class PasskeyInfo(
    val id: String,
    val name: String,
    val deviceType: String = "singleDevice",
    val backedUp: Boolean = false,
    val createdAt: String,
    val lastUsedAt: String? = null,
)

@Serializable data class PasskeyListResponse(val rpId: String = "", val passkeys: List<PasskeyInfo>)
