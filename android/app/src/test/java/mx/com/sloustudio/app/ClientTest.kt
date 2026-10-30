package mx.com.sloustudio.app

import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import mx.com.sloustudio.app.data.ApiError
import mx.com.sloustudio.app.data.LoyaltyCard
import mx.com.sloustudio.app.data.Member
import mx.com.sloustudio.app.data.Profile
import mx.com.sloustudio.app.data.Recovery
import mx.com.sloustudio.app.ui.staff.ClientEditBody
import mx.com.sloustudio.app.ui.staff.ClientState
import org.junit.Assert.*
import org.junit.Test

class ClientTest {
    private val member = Member("internal-id", "public-id", "Nombre anterior", card = LoyaltyCard(0, 0, 0, 8))
    private val profile = Json { ignoreUnknownKeys = true }.decodeFromString<Profile>(
        javaClass.classLoader!!.getResource("profile.json")!!.readText(),
    ).copy(firstName = "Ana", lastName = "López", email = "ana@slou.test", phone = "5550008172")
    private val body = ClientEditBody(" Ana ", " López ", " 5550008172 ", " ana@slou.test ", true)

    @Test fun profileAndEditUseInternalIdAndRefreshContacts() = runBlocking {
        val ids = mutableListOf<String>()
        var patched: ClientEditBody? = null
        val state = ClientState(member, { ids += it; profile }, { id, b -> ids += id; patched = b })
        state.load()
        assertEquals("Ana López", state.member.displayName)
        assertEquals("8172", state.member.phoneLast4)
        assertTrue(state.save(body))
        assertEquals(listOf("internal-id", "internal-id", "internal-id"), ids)
        assertEquals(ClientEditBody("Ana", "López", "5550008172", "ana@slou.test", true), patched)
        assertEquals("ana@slou.test", state.member.email)
        assertFalse(state.saving)
    }

    @Test fun rejectedEditKeepsProfileAndCanBeRetried() = runBlocking {
        var fail = true
        val state = ClientState(member, { profile }, { _, _ -> if (fail) throw ApiError(409, "email_taken") })
        state.load()
        assertFalse(state.save(body.copy(firstName = "Otra")))
        assertEquals(profile, state.profile)
        assertEquals("Ana López", state.member.displayName)
        assertEquals(ApiError(409, "email_taken").message, state.editError)
        assertFalse(state.saving)
        fail = false
        assertTrue(state.save(body))
        assertNull(state.editError)
    }

    @Test fun recoveryUsesPublicIdAndCanBeDismissed() = runBlocking {
        var requested: String? = null
        val recovery = Recovery("http://localhost/recuperar#one-time", "2026-10-30T18:00:00Z")
        val state = ClientState(member, makeRecovery = { requested = it; recovery })
        state.recover()
        assertEquals("public-id", requested)
        assertEquals(recovery, state.recovery)
        assertFalse(state.recovering)
        state.dismissRecovery()
        assertNull(state.recovery)
    }

    @Test fun loadAndRecoveryFailuresAreVisibleAndRetryable() = runBlocking {
        var fail = true
        val state = ClientState(member, fetch = { if (fail) throw ApiError(0, "offline"); profile }, makeRecovery = { throw ApiError(0, "offline") })
        state.load()
        assertNull(state.profile)
        assertNotNull(state.error)
        assertFalse(state.loading)
        fail = false; state.load()
        assertEquals(profile, state.profile)
        assertNull(state.error)
        state.recover()
        assertNotNull(state.error)
        assertNull(state.recovery)
        assertFalse(state.recovering)
    }

    @Test fun savedEditStaysSuccessfulIfProfileReloadFails() = runBlocking {
        val state = ClientState(member, fetch = { throw ApiError(0, "offline") }, patch = { _, _ -> })
        assertTrue(state.save(body))
        assertEquals("Ana López", state.member.displayName)
        assertNotNull(state.error)
        assertNull(state.editError)
    }
}
