package mx.com.sloustudio.app.ui.welcome

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch
import mx.com.sloustudio.app.BuildConfig
import mx.com.sloustudio.app.data.Api
import mx.com.sloustudio.app.data.ApiConfig
import mx.com.sloustudio.app.data.ApiError
import mx.com.sloustudio.app.data.CodeSent
import mx.com.sloustudio.app.data.LoginConfig
import mx.com.sloustudio.app.data.SignInResult
import mx.com.sloustudio.app.platform.Biometric
import mx.com.sloustudio.app.platform.Integrity
import mx.com.sloustudio.app.platform.IntegrityProof
import mx.com.sloustudio.app.platform.GoogleSignIn
import mx.com.sloustudio.app.platform.fragmentActivity
import mx.com.sloustudio.app.platform.QrScanner
import mx.com.sloustudio.app.session.AppViewModel
import mx.com.sloustudio.app.ui.components.ErrorText
import mx.com.sloustudio.app.ui.components.Field
import mx.com.sloustudio.app.ui.components.FormScreen
import mx.com.sloustudio.app.ui.components.Logo
import mx.com.sloustudio.app.ui.components.Panel
import mx.com.sloustudio.app.ui.components.PillSwitch
import mx.com.sloustudio.app.ui.components.PrimaryButton
import mx.com.sloustudio.app.ui.components.PrivacyToggle
import mx.com.sloustudio.app.ui.components.Tag
import mx.com.sloustudio.app.ui.components.ToggleRow
import mx.com.sloustudio.app.ui.theme.Slou

// First screens without a session (ios/SLOU/WelcomeView.swift and Login.swift):
// sign in, create an account, or come back with the one-time code reception gives.

@Composable
fun SignedOut(model: AppViewModel, initial: String? = null) {
    var screen by rememberSaveable { mutableStateOf(initial ?: "welcome") }
    val close = { screen = "welcome" }
    when (screen) {
        "entrar" -> EntrarScreen(model, close)
        "register" -> RegisterScreen(model, close)
        "recover" -> RecoverScreen(model, close)
        else -> WelcomeScreen(model, open = { screen = it })
    }
}

@Composable
fun SplashScreen() {
    Box(Modifier.fillMaxSize().background(Slou.page), contentAlignment = Alignment.Center) { Logo(height = 44.dp) }
}

@Composable
private fun WelcomeScreen(model: AppViewModel, open: (String) -> Unit) {
    val uri = LocalUriHandler.current
    val activity = LocalContext.current.fragmentActivity()
    val scope = rememberCoroutineScope()
    var biometric by remember { mutableStateOf(Biometric.saved && activity != null) }
    var error by remember { mutableStateOf<String?>(null) }

    fun biometricSignIn() = scope.launch {
        error = null
        try {
            if (activity != null && Biometric.signIn(activity)) model.start()
        } catch (_: ApiError) {
            biometric = Biometric.saved
            error = "Tu acceso con huella o rostro venció. Entra de nuevo."
        }
    }

    Column(
        Modifier.fillMaxSize().background(Slou.page).safeDrawingPadding().padding(24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Spacer(Modifier.weight(1f))
        Logo(height = 64.dp)
        Spacer(Modifier.padding(12.dp))
        Text("Reformer Pilates", style = MaterialTheme.typography.titleLarge.copy(fontWeight = null), color = Slou.bodyText)
        Spacer(Modifier.padding(4.dp))
        Text("Breathe. Align. Move SLOU", style = MaterialTheme.typography.labelMedium.copy(letterSpacing = 1.sp), color = Slou.muted)
        Spacer(Modifier.weight(1f))
        Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            if (biometric) PrimaryButton("Entrar con huella o rostro", onClick = { biometricSignIn() })
            PrimaryButton("Entrar", onClick = { open("entrar") }, tint = if (biometric) Slou.brand else Slou.ink)
            PrimaryButton("Crear mi cuenta", onClick = { open("register") }, tint = Slou.brand)
            if (error != null) Text(error!!, style = MaterialTheme.typography.bodySmall, color = Slou.danger, textAlign = TextAlign.Center)
            TextButton(onClick = { open("recover") }) {
                Text("Tengo el código de recepción", style = MaterialTheme.typography.bodyMedium, color = Slou.bodyText)
            }
            TextButton(onClick = { uri.openUri(ApiConfig.page("sitio")) }) {
                Text("Ver paquetes y horario", style = MaterialTheme.typography.bodySmall, color = Slou.muted)
            }
        }
    }
}

// ---------- Entrar ----------

/**
 * "Entrar", the same doors as the web: a 6-digit code by email or phone, and
 * Google. Only the ones the server has on show (/config.login). Sign in with
 * Apple is not offered on Android. Staff use the same screen: the server gives the role.
 */
@Composable
private fun EntrarScreen(model: AppViewModel, onClose: () -> Unit) {
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    var config by remember { mutableStateOf<LoginConfig?>(null) }
    var channel by rememberSaveable { mutableStateOf("email") }
    var to by rememberSaveable { mutableStateOf("") }
    var code by rememberSaveable { mutableStateOf("") }
    var passwordMode by remember { mutableStateOf(false) }
    var resetPassword by remember { mutableStateOf(false) }
    var password by remember { mutableStateOf("") }
    var sent by rememberSaveable { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var complete by remember { mutableStateOf<SignInResult?>(null) }
    var devEmail by rememberSaveable { mutableStateOf("admin@slou.test") }

    val doors = config?.login
    // Sending a code passes the same check as sign-up; while it is closed the app can't.
    val codes = config?.signup != "closed" && (doors?.email == true || doors?.phone != null)

    LaunchedEffect(Unit) {
        config = runCatching { Api.get<LoginConfig>("/config") }.getOrElse { error = it.message; null }
        if (config?.login?.email != true && config?.login?.phone != null) channel = "phone"
    }

    fun act(f: suspend () -> Unit) = scope.launch {
        busy = true; error = null
        try { f() } catch (e: ApiError) { error = e.message }
        busy = false
    }

    suspend fun handle(r: SignInResult) {
        if (r.needsProfile == true) complete = r else model.signedIn()
    }

    val profile = complete?.profile
    val ticket = complete?.ticket
    FormScreen(title = if (complete == null) "Entrar" else "Tu perfil", onClose = onClose) {
        when {
            profile != null && ticket != null -> CompleteProfile(model, ticket, profile)
            config == null && error == null -> Box(Modifier.fillMaxWidth().padding(24.dp), contentAlignment = Alignment.Center) { CircularProgressIndicator(color = Slou.ink) }
            config != null -> {
                if (passwordMode) Panel {
                    Field(to, { to = it.trim() }, "Correo", keyboard = KeyboardType.Email)
                    Field(password, { password = it }, "Contraseña", keyboard = KeyboardType.Password)
                    PrimaryButton(if (busy) "Entrando…" else "Entrar con contraseña", enabled = !busy && to.isNotBlank() && password.isNotEmpty(), onClick = {
                        act { handle(Api.postFor<SignInResult, Map<String, String>>("/auth/password", mapOf("email" to to, "password" to password))) }
                    })
                    TextButton(enabled = !busy, onClick = { passwordMode = false; resetPassword = true; channel = "email"; sent = false; password = ""; error = null }) { Text("Crear o recuperar contraseña", color = Slou.ink) }
                    TextButton(enabled = !busy, onClick = { passwordMode = false; resetPassword = false; password = ""; error = null }) { Text("Usar código por correo", color = Slou.ink) }
                }
                if (!passwordMode && codes) Panel {
                    if (!sent) {
                        if (resetPassword) Text("Confirma tu correo con un código para crear o recuperar tu contraseña. Se cerrarán las otras sesiones.", color = Slou.bodyText)
                        if (!resetPassword && doors?.email == true && doors.phone != null) {
                            PillSwitch(channel, listOf("email" to "Correo", "phone" to "Celular"), onSelect = { channel = it; to = "" })
                        }
                        if (channel == "email") Field(to, { to = it.trim() }, "tu@correo.com", keyboard = KeyboardType.Email)
                        else Field(to, { to = it }, "Celular, 10 dígitos", keyboard = KeyboardType.Phone)
                        PrimaryButton(if (busy) "Enviando…" else "Enviarme un código", enabled = !busy && to.length >= 6, onClick = {
                            act {
                                val r = Api.postFor<CodeSent, CodeBody>("/auth/code/send", CodeBody(channel, to, Integrity.proof(context, config!!)))
                                r.devCode?.let { code = it }   // local server only
                                sent = true
                            }
                        })
                        Text(
                            when {
                                channel == "phone" && doors?.phone == "sms" -> "Te llega por SMS."
                                channel == "phone" && doors?.phone == "whatsapp" -> "Te llega por WhatsApp."
                                channel == "phone" -> ""
                                else -> "Si es tu primera vez, con eso creas tu cuenta."
                            },
                            style = MaterialTheme.typography.bodySmall, color = Slou.muted,
                        )
                    } else {
                        Tag("Código de 6 dígitos")
                        Field(
                            code, { v -> code = v.filter(Char::isDigit).take(6) }, "000000", keyboard = KeyboardType.NumberPassword,
                            textStyle = MaterialTheme.typography.headlineSmall.copy(fontFamily = FontFamily.Monospace, textAlign = TextAlign.Center),
                        )
                        if (resetPassword) {
                            Field(password, { password = it }, "Nueva contraseña (15 a 128 caracteres)", keyboard = KeyboardType.Password)
                        }
                        PrimaryButton(if (busy) "Revisando…" else "Entrar", enabled = !busy && code.length == 6 && (!resetPassword || (password.codePointCount(0, password.length) in 15..128)), onClick = {
                            act { handle(Api.postFor<SignInResult, Map<String, String>>("/auth/code/verify", mapOf("channel" to channel, "to" to to, "code" to code) + if (resetPassword) mapOf("newPassword" to password) else emptyMap())) }
                        })
                        Text("Lo mandamos a $to. Vence en 10 minutos.", style = MaterialTheme.typography.bodySmall, color = Slou.muted)
                        TextButton(enabled = !busy, onClick = {
                            act { Api.postFor<CodeSent, CodeBody>("/auth/code/send", CodeBody(channel, to, Integrity.proof(context, config!!))).devCode?.let { code = it } }
                        }) { Text("Mandar otro código", color = Slou.ink) }
                        TextButton(onClick = { sent = false; code = "" }) { Text("Cambiar ${if (channel == "email") "correo" else "celular"}", color = Slou.ink) }
                    }
                }
                if (doors?.password == true && !passwordMode && !sent) {
                    TextButton(enabled = !busy, onClick = { passwordMode = true; resetPassword = false; error = null }) { Text("Usar correo y contraseña", color = Slou.ink) }
                }
                val googleClient = config?.googleClientId
                if (doors?.google == true && googleClient != null) {
                    OutlinedButton(
                        onClick = {
                            act { GoogleSignIn.idToken(context, googleClient)?.let { handle(Api.postFor<SignInResult, Map<String, String>>("/auth/google", mapOf("credential" to it))) } }
                        },
                        enabled = !busy,
                        modifier = Modifier.fillMaxWidth(),
                    ) { Text("Continuar con Google", style = MaterialTheme.typography.labelLarge, color = Slou.ink, modifier = Modifier.padding(vertical = 8.dp)) }
                }
                if (BuildConfig.DEBUG && config?.devLogin == true) Panel {
                    Tag("Servidor de desarrollo (equipo)")
                    Field(devEmail, { devEmail = it.trim() }, "Correo", keyboard = KeyboardType.Email)
                    PrimaryButton("Entrar sin Google", tint = Slou.brand, onClick = {
                        act { Api.post("/auth/dev", mapOf("email" to devEmail)); model.signedIn() }
                    })
                }
                if (!codes && doors?.google != true && config?.devLogin != true) Panel {
                    Text("Todavía no hay forma de entrar desde la app. Pide en recepción tu código para entrar.", color = Slou.bodyText)
                }
            }
        }
        ErrorText(error)
    }
}

/** Once, for someone new: what her door didn't prove, and the privacy notice. */
@Composable
private fun CompleteProfile(model: AppViewModel, ticket: String, profile: SignInResult.Profile) {
    val scope = rememberCoroutineScope()
    var firstName by rememberSaveable { mutableStateOf(profile.firstName ?: "") }
    var lastName by rememberSaveable { mutableStateOf(profile.lastName ?: "") }
    var phone by rememberSaveable { mutableStateOf(profile.phone ?: "") }
    var email by rememberSaveable { mutableStateOf(profile.email ?: "") }
    var privacy by rememberSaveable { mutableStateOf(false) }
    var marketing by rememberSaveable { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }

    Tag("Completa tu perfil una sola vez")
    Panel {
        Field(firstName, { firstName = it }, "Nombre")
        Field(lastName, { lastName = it }, "Apellido")
        if (profile.phoneVerified) Labeled("Celular", profile.phone ?: "")
        else Field(phone, { phone = it }, "Celular (10 dígitos)", keyboard = KeyboardType.Phone)
        if (profile.emailVerified) Labeled("Correo", profile.email ?: "")
        else Field(email, { email = it.trim() }, "Correo", keyboard = KeyboardType.Email)
    }
    Panel {
        PrivacyToggle(privacy) { privacy = it }
        ToggleRow(marketing, { marketing = it }, "Quiero recibir promociones de SLOU")
    }
    ErrorText(error)
    PrimaryButton(
        if (busy) "Guardando…" else "Listo, entrar",
        enabled = !busy && firstName.isNotBlank() && lastName.isNotBlank() && privacy &&
            (profile.phoneVerified || phone.length >= 10) && (profile.emailVerified || email.isNotBlank()),
        onClick = {
            scope.launch {
                busy = true; error = null
                try {
                    Api.post("/auth/complete", CompleteBody(ticket, firstName, lastName, phone, email, privacy, marketing))
                    model.signedIn()
                } catch (e: ApiError) { error = e.message }
                busy = false
            }
        },
    )
}

@kotlinx.serialization.Serializable
private data class CompleteBody(
    val ticket: String, val firstName: String, val lastName: String, val phone: String, val email: String,
    val privacyAccepted: Boolean, val marketingOptIn: Boolean,

)

@Composable
private fun Labeled(label: String, value: String) {
    Column { Tag(label); Text(value, style = MaterialTheme.typography.bodyLarge, color = Slou.ink) }
}

// ---------- Crear mi cuenta ----------

@kotlinx.serialization.Serializable
private data class CodeBody(val channel: String, val to: String, val playIntegrity: IntegrityProof? = null)

@kotlinx.serialization.Serializable
private data class RegisterBody(
    val firstName: String, val lastName: String, val phone: String, val email: String,
    val privacyAccepted: Boolean, val marketingOptIn: Boolean,
    val playIntegrity: IntegrityProof? = null,
)

@Composable
private fun RegisterScreen(model: AppViewModel, onClose: () -> Unit) {
    val context = LocalContext.current
    var config by remember { mutableStateOf<LoginConfig?>(null) }
    val scope = rememberCoroutineScope()
    var firstName by rememberSaveable { mutableStateOf("") }
    var lastName by rememberSaveable { mutableStateOf("") }
    var phone by rememberSaveable { mutableStateOf("") }
    var email by rememberSaveable { mutableStateOf("") }
    var privacy by rememberSaveable { mutableStateOf(false) }
    var marketing by rememberSaveable { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var signup by remember { mutableStateOf<String?>(null) }

    LaunchedEffect(Unit) { config = runCatching { Api.get<LoginConfig>("/config") }.getOrNull(); signup = config?.signup }

    FormScreen("Crear cuenta", onClose) {
        if (signup == "closed") Panel {
            Text(
                "Por ahora las cuentas nuevas se crean en recepción o en el sitio. Después entras aquí con el código que te dan.",
                color = Slou.bodyText,
            )
        }
        Panel {
            Field(firstName, { firstName = it }, "Nombre")
            Field(lastName, { lastName = it }, "Apellido")
            Field(phone, { phone = it }, "Teléfono (10 dígitos)", keyboard = KeyboardType.Phone)
            Field(email, { email = it.trim() }, "Correo", keyboard = KeyboardType.Email)
        }
        Panel {
            PrivacyToggle(privacy) { privacy = it }
            ToggleRow(marketing, { marketing = it }, "Quiero recibir promociones de SLOU")
        }
        ErrorText(error)
        PrimaryButton(
            if (busy) "Creando…" else "Crear mi cuenta",
            enabled = !busy && signup != null && signup != "closed" && firstName.isNotBlank() && lastName.isNotBlank() && phone.length >= 10 && email.isNotBlank() && privacy,
            onClick = {
                scope.launch {
                    busy = true; error = null
                    try {
                        Api.post("/register", RegisterBody(firstName, lastName, phone, email, privacy, marketing, Integrity.proof(context, config!!)))
                        model.start()
                    } catch (e: ApiError) { error = e.message }
                    busy = false
                }
            },
        )
    }
}

// ---------- Tengo el código de recepción ----------

@Composable
private fun RecoverScreen(model: AppViewModel, onClose: () -> Unit) {
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    var pasted by rememberSaveable { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }

    // The QR holds ".../recuperar#<token>"; a bare token works too.
    fun claim(raw: String) {
        if (busy) return
        val token = raw.substringAfterLast('#').trim()
        if (token.isEmpty()) return
        scope.launch {
            busy = true; error = null
            try {
                Api.post("/recover", mapOf("token" to token))
                model.start()
            } catch (e: ApiError) { error = e.message }
            busy = false
        }
    }

    LaunchedEffect(Unit) { QrScanner.prepare(context) }

    FormScreen("Entrar", onClose) {
        Text(
            "Pide en recepción tu código para entrar. Escanéalo con la cámara o pega la liga que te mandaron.",
            style = MaterialTheme.typography.bodyLarge, color = Slou.bodyText,
        )
        PrimaryButton("Escanear el código", enabled = !busy, onClick = {
            scope.launch {
                error = null
                try { QrScanner.scan(context)?.let(::claim) }
                catch (_: QrScanner.NotReady) { error = "La cámara se está preparando. Intenta de nuevo en unos segundos." }
                catch (_: Exception) { error = "No se pudo abrir la cámara. Pega la liga que te mandaron." }
            }
        })
        Panel {
            Field(pasted, { pasted = it }, "Liga o código", keyboard = KeyboardType.Uri)
            PrimaryButton(if (busy) "Entrando…" else "Entrar", tint = Slou.brand, enabled = pasted.isNotBlank() && !busy, onClick = { claim(pasted) })
        }
        ErrorText(error)
    }
}
