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
import mx.com.sloustudio.app.data.ClientPreferences
import mx.com.sloustudio.app.data.CodeSent
import mx.com.sloustudio.app.data.ForSale
import mx.com.sloustudio.app.data.Me
import mx.com.sloustudio.app.data.MyStats
import mx.com.sloustudio.app.data.Post
import mx.com.sloustudio.app.data.PostList
import mx.com.sloustudio.app.data.Schedule
import mx.com.sloustudio.app.data.SignInResult
import mx.com.sloustudio.app.platform.Reminders
import mx.com.sloustudio.app.platform.Biometric
import mx.com.sloustudio.app.ui.staff.SaleState

// Who is signed in and the data every tab shares (ios/SLOU/AppModel.swift).
// One place loads it so the tabs stay in sync after a booking or a cancellation.
class AppViewModel : ViewModel() {
    enum class Phase { LOADING, OFFLINE, SIGNED_OUT, SIGNED_IN, KIOSK }

    var phase by mutableStateOf(Phase.LOADING); private set
    var me by mutableStateOf<Me?>(null); private set
    var schedule by mutableStateOf<Schedule?>(null); private set
    var latestPost by mutableStateOf<Post?>(null); private set
    var myStats by mutableStateOf<MyStats?>(null); private set
    var forSale by mutableStateOf<ForSale?>(null); private set
    var pendingClassToBook by mutableStateOf<Schedule.Klass?>(null)
    var accountLinkPending by mutableStateOf(false)
    var error by mutableStateOf<String?>(null)
    var tab by mutableStateOf<String?>(null)
    /** Ask once after signing in whether to sign in with fingerprint or face next time (iOS: offerFaceID). */
    var offerBiometric by mutableStateOf(false)
    /** Reservar shows "Mis clases" instead of the class list (iOS: showMine). */
    var showMine by mutableStateOf(false)
    var sale by mutableStateOf(SaleState(viewModelScope)); private set
    var kioskBusy by mutableStateOf(false); private set
    var kioskError by mutableStateOf<String?>(null); private set

    /** Launch hooks for unattended checks on a debug build (see README). */
    data class DebugHooks(val clearSession: Boolean = false, val devLogin: String? = null, val codeLogin: String? = null, val tab: String? = null)

    private var hooks: DebugHooks? = null
    private var offerAfterLogin = false
    private var signingOut = false

    fun start(debug: DebugHooks? = null) {
        if (debug != null) hooks = debug
        viewModelScope.launch { load() }
    }

    private suspend fun load() {
        hooks?.let { h ->
            hooks = null   // once per launch, not on every start()
            Log.d("SLOU", "debug hooks: $h")
            if (h.clearSession) Api.clearSession()
            h.devLogin?.takeUnless { Api.kioskActive }?.let { runCatching { Api.post("/auth/dev", mapOf("email" to it)) }.onFailure { e -> Log.w("SLOU", "dev login failed", e) } }
            h.codeLogin?.takeUnless { Api.kioskActive }?.let { email ->
                runCatching {
                    val sent = Api.postFor<CodeSent, Map<String, String>>("/auth/code/send", mapOf("channel" to "email", "to" to email))
                    sent.devCode?.let { code ->
                        Api.postFor<SignInResult, Map<String, String>>("/auth/code/verify", mapOf("channel" to "email", "to" to email, "code" to code))
                        offerAfterLogin = true
                    }
                }
            }
            tab = h.tab
        }
        if (Api.kioskActive) {
            // A restart, even offline or expired, must reopen the limited kiosk.
            Biometric.remove()
            clearAccount()
            phase = Phase.KIOSK
            return
        }
        try {
            me = Api.get<Me>("/me").also { Biometric.retainFor(it.user.id) }
            if (offerAfterLogin) {
                offerAfterLogin = false
                offerBiometric = Biometric.available && !Biometric.saved
            }
            Reminders.bindUser(if (isStaff) null else me?.user?.id)
            error = null
            phase = Phase.SIGNED_IN
            if (!isStaff) {
                refreshSchedule()
                refreshHomeExtras()
            }
        } catch (e: ApiError) {
            if (e.status == 401 || e.status == 403) {
                error = null
                phase = Phase.SIGNED_OUT
            } else {
                error = e.message
                // Preserve an existing session cookie on cold-start network errors instead of dropping to Welcome.
                phase = if (me == null) Phase.OFFLINE else Phase.SIGNED_IN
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

    suspend fun refreshHomeExtras() {
        latestPost = runCatching { Api.get<PostList>("/community/posts") }.getOrNull()?.posts?.firstOrNull() ?: latestPost
        myStats = runCatching { Api.get<MyStats>("/me/stats") }.getOrNull() ?: myStats
        forSale = runCatching { Api.get<ForSale>("/me/packages/for-sale") }.getOrNull() ?: forSale
    }

    suspend fun updatePreferences(weeklyGoal: Int? = null, notifyNudges: Boolean? = null) {
        Api.patch("/me/preferences", ClientPreferences(weeklyGoal = weeklyGoal, notifyNudges = notifyNudges))
        if (weeklyGoal != null) myStats = myStats?.copy(weeklyGoal = weeklyGoal)
        if (notifyNudges != null) {
            myStats = myStats?.copy(notifyNudges = notifyNudges)
            schedule = schedule?.copy(notifyNudges = notifyNudges)
        }
    }

    /** A door (code, Google, profile completed) just opened a session: offer the fingerprint, then load. */
    fun signedIn() {
        offerAfterLogin = true
        start()
    }

    fun activateKiosk() {
        if (!isStaff || kioskBusy) return
        changeKiosk {
            Api.post("/staff/kiosk", mapOf("deviceId" to Biometric.deviceId))
            Biometric.remove()
            clearAccount()
            phase = Phase.KIOSK
            Reminders.openClasses = false
        }
    }

    fun closeKiosk() {
        if (phase != Phase.KIOSK || kioskBusy) return
        changeKiosk {
            Api.post("/kiosk/close", emptyMap<String, String>())
            Api.clearSession()
            phase = Phase.SIGNED_OUT
        }
    }

    private fun changeKiosk(action: suspend () -> Unit) {
        kioskBusy = true
        kioskError = null
        viewModelScope.launch {
            try { action() }
            catch (e: ApiError) { kioskError = e.message }
            finally { kioskBusy = false }
        }
    }

    fun signOut() {
        if (signingOut) return
        signingOut = true
        viewModelScope.launch {
            Reminders.signOut()
            // Keep the client credential behind the system prompt on trusted phones.
            val forget = me?.user?.role != "customer"
            runCatching { Api.post("/auth/logout", if (forget) mapOf("deviceId" to Biometric.deviceId) else emptyMap()) }
            if (forget) Biometric.remove()
            Api.clearSession()
            clearAccount()
            phase = Phase.SIGNED_OUT
            signingOut = false
        }
    }

    private fun clearAccount() {
        me = null; schedule = null; latestPost = null; myStats = null; forSale = null; pendingClassToBook = null; tab = null
        showMine = false; error = null; offerBiometric = false; offerAfterLogin = false
        sale = SaleState(viewModelScope)
    }

    val isStaff get() = me?.user?.role == "staff" || me?.user?.role == "admin"
    val isAdmin get() = me?.user?.role == "admin"

    /** The next class she has a bed in. */
    val nextBooking: Schedule.Booking?
        get() = schedule?.bookings?.filter { it.status == "booked" }?.minWithOrNull(compareBy({ it.date }, { it.time }))

    /** The package her next booking would use: valid and with classes left. */
    val currentPack: Schedule.Pack?
        get() = schedule?.packages?.firstOrNull { it.left == null || it.left > 0 }

    suspend fun refreshProfile() {
        val userId = me?.user?.id ?: return
        val updated = Api.get<Me>("/me")
        if (me?.user?.id == userId && updated.user.id == userId) me = updated
    }

    suspend fun refresh() {
        runCatching { refreshProfile() }
        refreshSchedule()
        if (!isStaff) refreshHomeExtras()
    }
}
