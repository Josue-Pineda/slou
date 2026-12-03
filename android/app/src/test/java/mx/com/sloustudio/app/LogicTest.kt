package mx.com.sloustudio.app

import kotlinx.serialization.json.Json
import mx.com.sloustudio.app.data.ApiErrors
import mx.com.sloustudio.app.data.Fmt
import mx.com.sloustudio.app.data.ForSale
import mx.com.sloustudio.app.data.KioskRoster
import mx.com.sloustudio.app.data.LoginConfig
import mx.com.sloustudio.app.data.Money
import mx.com.sloustudio.app.data.MyStats
import mx.com.sloustudio.app.data.Plural
import mx.com.sloustudio.app.data.Schedule
import mx.com.sloustudio.app.platform.Reminders
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Test
import java.io.File

// The same expectations as ios/SLOUTests/LogicTests.swift, so both phones
// print a time, a date or an amount the same way.
class LogicTest {
    @Test fun time() {
        assertEquals("7:00 am", Fmt.time("07:00"))
        assertEquals("5:00 am", Fmt.time("05:00"))
        assertEquals("12:30 pm", Fmt.time("12:30"))
        assertEquals("12:15 am", Fmt.time("00:15"))
        assertEquals("9:00 pm", Fmt.time("21:00"))
        assertEquals("7:00 am", Fmt.time("7:00"))
        assertEquals("5:00 pm", Fmt.time("5:00 pm"))
        assertEquals("12:00 am", Fmt.time("12:00 am"))
        assertEquals("unknown text shows as is, never a made-up hour", "garbage", Fmt.time("garbage"))
    }

    @Test fun dates() {
        assertEquals("2026-10-27", Fmt.iso(Fmt.day("2026-10-27")))
        assertEquals("Martes 27 de octubre", Fmt.long("2026-10-27"))
        assertEquals("Dom", Fmt.weekday("2026-11-01"))
    }

    @Test fun moneyAndPlurals() {
        assertEquals("$1,250", Money.mxn(125_000))
        assertEquals("$22,480.80", Money.mxn(2_248_080))
        assertEquals("1 persona", Plural.people(1))
        assertEquals("0 personas", Plural.people(0))
    }

    @Test fun signupWhileTheServerOnlyKnowsAppAttest() {
        assertEquals("open", LoginConfig(appSignup = "attest").signup)
        assertEquals("closed", LoginConfig(appSignup = "attest", turnstileSiteKey = "k").signup)
        assertEquals("integrity", LoginConfig(appSignup = "attest", androidSignup = "integrity").signup)
        assertEquals("closed", LoginConfig(appSignup = "closed").signup)
    }

    /** Every error code the iPhone explains, this app explains with the same words. */
    @Test fun errorMessagesMatchIOS() {
        val swift = File("../../ios/SLOU/API.swift").readText()
        val block = swift.substringAfter("static let messages").substringBefore("]\n")
        val ios = Regex("\"([a-z_0-9]+)\":\\s*\"((?:[^\"\\\\]|\\\\.)*)\"").findAll(block).associate { it.groupValues[1] to it.groupValues[2] }
        assertEquals(ios, ApiErrors.messages)
    }

    @Test fun notificationDeliveryKeysSeparateAllKinds() {
        assertNotEquals(Reminders.deliveryKey("promotion", "b1"), Reminders.deliveryKey("reminder", "b1"))
        assertEquals("milestone:25", Reminders.deliveryKey("milestone", "25"))
        assertEquals("expiring:p1", Reminders.deliveryKey("expiring", "p1"))
        assertEquals("comeback:2026-12", Reminders.deliveryKey("comeback", "2026-12"))
        assertEquals("test", Reminders.deliveryKey("test", "test"))
    }

    @Test fun phase1To4ModelsDecodeEnrichedFields() {
        val json = Json { ignoreUnknownKeys = true; explicitNulls = false }
        val fs = json.decodeFromString<ForSale>(
            """{"enabled":true,"recommendedId":"p2","packages":[{"id":"p2","name":"5 Clases","priceCents":145000,"credits":5,"days":30,"firstTime":false,"pricePerClassCents":29000,"savingsPct":17,"badge":"Más popular","rulesTags":["Vigencia 30 días","Lun–vie"]}]}""",
        )
        assertEquals("p2", fs.recommendedId)
        assertEquals(29000, fs.packages.first().pricePerClassCents)
        assertEquals(17, fs.packages.first().savingsPct)
        assertEquals("Más popular", fs.packages.first().badge)
        assertEquals(listOf("Vigencia 30 días", "Lun–vie"), fs.packages.first().rulesTags)

        val kr = json.decodeFromString<KioskRoster>(
            """{"date":"2026-12-03","bookings":[{"id":"b1","name":"Ana","status":"booked","milestoneTag":"Clase #25"}]}""",
        )
        assertEquals("Clase #25", kr.bookings.first().milestoneTag)

        val st = json.decodeFromString<MyStats>(
            """{"total":2,"days":2,"thisMonth":2,"last30":2,"streakWeeks":1,"bestStreakWeeks":1,"attendedThisWeek":true,"week":[],"months":[],"nextMilestone":5,"reachedMilestone":1,"classesToNextMilestone":3,"justHitMilestone":1,"weeklyGoal":3,"thisWeekCount":2,"welcomeStage":{"done":2,"target":3},"returnedAfterBreak":true,"notifyNudges":false}""",
        )
        assertEquals(3, st.weeklyGoal)
        assertEquals(2, st.welcomeStage?.done)
        assertEquals(true, st.returnedAfterBreak)
        assertEquals(false, st.notifyNudges)
    }
}
