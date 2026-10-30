package mx.com.sloustudio.app.ui.staff

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.serialization.Serializable
import mx.com.sloustudio.app.data.Api
import mx.com.sloustudio.app.data.ApiError
import mx.com.sloustudio.app.data.Member
import mx.com.sloustudio.app.data.Profile
import mx.com.sloustudio.app.data.Recovery

@Serializable
data class ClientEditBody(val firstName: String, val lastName: String, val phone: String, val email: String, val marketingOptIn: Boolean)

// Profiles and edits use the internal id; sales and recovery use the public id.
class ClientState(
    initial: Member,
    private val fetch: suspend (String) -> Profile = { Api.get<Profile>("/staff/customers/$it/profile") },
    private val patch: suspend (String, ClientEditBody) -> Unit = { id, body -> Api.patch("/staff/customers/$id", body) },
    private val makeRecovery: suspend (String) -> Recovery = { Api.postFor<Recovery, Map<String, String>>("/staff/recovery", mapOf("publicId" to it)) },
) {
    var member by mutableStateOf(initial); private set
    var profile by mutableStateOf<Profile?>(null); private set
    var loading by mutableStateOf(false); private set
    var saving by mutableStateOf(false); private set
    var recovering by mutableStateOf(false); private set
    var error by mutableStateOf<String?>(null); private set
    var editError by mutableStateOf<String?>(null); private set
    var recovery by mutableStateOf<Recovery?>(null); private set

    suspend fun load() {
        if (loading) return
        loading = true; error = null
        try {
            val p = fetch(member.id)
            profile = p
            member = member.copy(
                name = listOfNotNull(p.firstName, p.lastName).joinToString(" ").ifBlank { member.name },
                email = p.email ?: member.email,
                phoneLast4 = p.phone?.takeLast(4) ?: member.phoneLast4,
            )
        } catch (e: ApiError) { error = e.message }
        finally { loading = false }
    }

    fun beginEdit() { editError = null }

    suspend fun save(body: ClientEditBody): Boolean {
        if (saving) return false
        saving = true; editError = null
        return try {
            val trimmed = body.copy(firstName = body.firstName.trim(), lastName = body.lastName.trim(), phone = body.phone.trim(), email = body.email.trim())
            patch(member.id, trimmed)
            member = member.copy(name = "${trimmed.firstName} ${trimmed.lastName}", email = trimmed.email, phoneLast4 = trimmed.phone.takeLast(4))
            load()
            true
        } catch (e: ApiError) { editError = e.message; false }
        finally { saving = false }
    }

    suspend fun recover() {
        if (recovering) return
        recovering = true; error = null
        try { recovery = makeRecovery(member.publicId) }
        catch (e: ApiError) { error = e.message }
        finally { recovering = false }
    }

    fun dismissRecovery() { recovery = null }
}
