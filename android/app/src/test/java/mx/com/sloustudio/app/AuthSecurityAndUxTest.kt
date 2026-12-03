package mx.com.sloustudio.app

import mx.com.sloustudio.app.data.Api
import mx.com.sloustudio.app.data.ApiError
import mx.com.sloustudio.app.data.AuthSessionsResponse
import mx.com.sloustudio.app.data.PasskeyListResponse
import mx.com.sloustudio.app.platform.Passkeys
import mx.com.sloustudio.app.platform.StudioLinks
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

class AuthSecurityAndUxTest {
    @Test fun passkeyOptionsEnvelopeParsesAndBuildsVerifyPayload() {
        val raw = """{"challengeId":"ch-123","options":{"challenge":"abc","rpId":"slou.jpblabs.workers.dev"}}"""
        val (id, opts) = Passkeys.parseOptionsEnvelope(raw)
        assertEquals("ch-123", id)
        assertTrue(opts.contains("\"rpId\":\"slou.jpblabs.workers.dev\""))

        val payload = Passkeys.buildVerifyPayload(id, """{"id":"cred-1","type":"public-key"}""", "Pixel 9")
        assertTrue(payload.contains("\"challengeId\":\"ch-123\""))
        assertTrue(payload.contains("\"id\":\"cred-1\""))
        assertTrue(payload.contains("\"name\":\"Pixel 9\""))
    }

    @Test fun passkeyOptionsRejectsMissingFields() {
        try {
            Passkeys.parseOptionsEnvelope("""{"options":{}}""")
            fail("expected ApiError")
        } catch (e: ApiError) {
            assertEquals("invalid_passkey", e.code)
        }
    }

    @Test fun decodesSessionsAndPasskeysResponses() {
        // Real Worker response omits expiresAt; verify it decodes without MissingFieldException.
        val sessions = Api.json.decodeFromString<AuthSessionsResponse>(
            """{"sessions":[{"id":"s1","device":"Android · Chrome","current":true,"createdAt":"2026-12-02T10:00:00Z","lastUsedAt":"2026-12-02T12:00:00Z"}]}""",
        )
        assertEquals(1, sessions.sessions.size)
        assertEquals("Android · Chrome", sessions.sessions[0].device)
        assertTrue(sessions.sessions[0].current)
        assertNull(sessions.sessions[0].expiresAt)

        val pks = Api.json.decodeFromString<PasskeyListResponse>(
            """{"rpId":"slou.jpblabs.workers.dev","passkeys":[{"id":"pk1","name":"Pixel","deviceType":"multiDevice","backedUp":true,"createdAt":"2026-12-02T10:00:00Z"}]}""",
        )
        assertEquals(1, pks.passkeys.size)
        assertTrue(pks.passkeys[0].backedUp)
    }

    @Test fun studioCalendarWindowIsFiftyMinutesInMexicoCity() {
        val window = StudioLinks.classWindowMillis("2026-12-05", "09:00")
        assertNotNull(window)
        assertEquals(50 * 60_000L, window!!.second - window.first)
        assertNull(StudioLinks.classWindowMillis("bad-date", "09:00"))
    }
}
