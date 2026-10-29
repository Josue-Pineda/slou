package mx.com.sloustudio.app

import mx.com.sloustudio.app.data.ApiErrors
import mx.com.sloustudio.app.data.Fmt
import mx.com.sloustudio.app.data.LoginConfig
import mx.com.sloustudio.app.data.Money
import mx.com.sloustudio.app.data.Plural
import org.junit.Assert.assertEquals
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
}
