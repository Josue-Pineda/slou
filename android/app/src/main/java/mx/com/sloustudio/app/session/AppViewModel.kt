package mx.com.sloustudio.app.session

import android.util.Log
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.launch
import mx.com.sloustudio.app.data.Api
import mx.com.sloustudio.app.data.ApiError
import mx.com.sloustudio.app.data.CodeSent
import mx.com.sloustudio.app.data.Me
import mx.com.sloustudio.app.data.Schedule
import mx.com.sloustudio.app.data.SignInResult
import mx.com.sloustudio.app.platform.Reminders
import mx.com.sloustudio.app.platform.Biometric
import mx.com.sloustudio.app.ui.staff.SaleState

// Who is signed in and the data every tab shares (ios/SLOU/AppModel.swift).
// One place loads it so the tabs stay in sync after a booking or a cancellation.
class AppViewModel : ViewModel() {
    enum class Phase { LOADING, SIGNED_OUT, SIGNED_IN }

    var phase by mutableStateOf(Phase.LOADING); private set
    var me by mutableStateOf<Me?>(null); private set
    var schedule by mutableStateOf<Schedule?>(null); private set
    var error by mutableStateOf<String?>(null)
    var tab by mutableStateOf<String?>(null)
    /** Ask once after signing in whether to sign in with fingerprint or face next time (iOS: offerFaceID). */
    var offerBiometric by mutableStateOf(false)
    /** Reservar shows "Mis clases" instead of the class list (iOS: showMine). */
    var showMine by mutableStateOf(false)
    var sale by mutableStateOf(SaleState(viewModelScope)); private set

    /** Launch hooks for unattended checks on a debug build (see README). */
    data class DebugHooks(val clearSession: Boolean = false, val devLogin: String? = null, val codeLogin: String? = null, val tab: String? = null)

    private var hooks: DebugHooks? = null

    fun start(debug: DebugHooks? = null) {
        if (debug != null) hooks = debug
        viewModelScope.launch { load() }
    }

    private suspend fun load() {
        hooks?.let { h ->
            hooks = null   // once per launch, not on every start()
            Log.d("SLOU", "debug hooks: $h")
            if (h.clearSession) Api.clearSession()
            h.devLogin?.let { runCatching { Api.post("/auth/dev", mapOf("email" to it)) }.onFailure { e -> Log.w("SLOU", "dev login failed", e) } }
            h.codeLogin?.let { email ->
                runCatching {
                    val sent = Api.postFor<CodeSent, Map<String, String>>("/auth/code/send", mapOf("channel" to "email", "to" to email))
                    sent.devCode?.let { code ->
                        Api.postFor<SignInResult, Map<String, String>>("/auth/code/verify", mapOf("channel" to "email", "to" to email, "code" to code))
                        offerBiometric = Biometric.available && !Biometric.saved
                    }
                }
            }
            tab = h.tab
        }
        try {
            me = Api.get<Me>("/me")
            Reminders.bindUser(if (isStaff) null else me?.user?.id)
            phase = Phase.SIGNED_IN
            if (!isStaff) refreshSchedule()
        } catch (e: ApiError) {
            if (e.status == 401 || e.status == 403) phase = Phase.SIGNED_OUT
            else {
                error = e.message
                phase = if (me == null) Phase.SIGNED_OUT else Phase.SIGNED_IN
            }
        }
    }

    suspend fun refreshSchedule() {
        try {
            schedule = Api.get<Schedule>("/me/schedule")
            schedule?.let { Reminders.update(it) }
            error = null
        } catch (e: ApiError) { error = e.message }
    }

    /** A door (code, Google, profile completed) just opened a session: offer the fingerprint, then load. */
    fun signedIn() {
        offerBiometric = Biometric.available && !Biometric.saved
        start()
    }

    fun signOut() {
        viewModelScope.launch {
            Reminders.signOut()
            // Signing out also drops this phone's fingerprint/face token, here and on the server.
            runCatching { Api.post("/auth/logout", mapOf("deviceId" to Biometric.deviceId)) }
            Biometric.remove()
            Api.clearSession()
            me = null; schedule = null; tab = null
            sale = SaleState(viewModelScope)
            phase = Phase.SIGNED_OUT
        }
    }

    /** Reception and admins get the staff app; everyone else the client app. */
    val isStaff get() = me?.user?.role == "staff" || me?.user?.role == "admin"
    val isAdmin get() = me?.user?.role == "admin"

    /** The next class she has a bed in. */
    val nextBooking: Schedule.Booking?
        get() = schedule?.bookings?.filter { it.status == "booked" }?.minWithOrNull(compareBy({ it.date }, { it.time }))

    /** The package her next booking would use: valid and with classes left. */
    val currentPack: Schedule.Pack?
        get() = schedule?.packages?.firstOrNull { it.left == null || it.left > 0 }

    suspend fun refresh() {
        runCatching { me = Api.get<Me>("/me") }
        refreshSchedule()
    }
}
