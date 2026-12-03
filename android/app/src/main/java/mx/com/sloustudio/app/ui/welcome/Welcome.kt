package mx.com.sloustudio.app.ui.welcome

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.composables.icons.lucide.KeyRound
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.WifiOff
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import mx.com.sloustudio.app.BuildConfig
import mx.com.sloustudio.app.data.Api
import mx.com.sloustudio.app.data.ApiConfig
import mx.com.sloustudio.app.data.ApiError
import mx.com.sloustudio.app.data.CodeSent
import mx.com.sloustudio.app.data.LoginConfig
import mx.com.sloustudio.app.data.SignInResult
import mx.com.sloustudio.app.platform.Biometric
import mx.com.sloustudio.app.platform.GoogleSignIn
import mx.com.sloustudio.app.platform.Integrity
import mx.com.sloustudio.app.platform.IntegrityProof
import mx.com.sloustudio.app.platform.Passkeys
import mx.com.sloustudio.app.platform.fragmentActivity
import mx.com.sloustudio.app.session.AppViewModel
import mx.com.sloustudio.app.ui.components.EmptyState
import mx.com.sloustudio.app.ui.components.ErrorText
import mx.com.sloustudio.app.ui.components.Field
import mx.com.sloustudio.app.ui.components.FormScreen
import mx.com.sloustudio.app.ui.components.LinkButton
import mx.com.sloustudio.app.ui.components.Logo
import mx.com.sloustudio.app.ui.components.Panel
import mx.com.sloustudio.app.ui.components.PillSwitch
import mx.com.sloustudio.app.ui.components.PrimaryButton
import mx.com.sloustudio.app.ui.components.PrivacyToggle
import mx.com.sloustudio.app.ui.components.Tag
import mx.com.sloustudio.app.ui.components.ToggleRow
import mx.com.sloustudio.app.ui.theme.Slou

// First screens without a session (ios/SLOU/WelcomeView.swift and Login.swift):
// unified verified sign-in (code, Google, Passkey, or biometric).

@Composable
fun SignedOut(model: AppViewModel, initial: String? = null) {
    var screen by rememberSaveable { mutableStateOf(initial ?: "welcome") }
    val close = { screen = "welcome" }
    when (screen) {
        "entrar" -> EntrarScreen(model, close)
        "register" -> RegisterScreen(model, close)
        else -> WelcomeScreen(model, open = { screen = it })
    }
}

@Composable
fun SplashScreen() {
    Box(Modifier.fillMaxSize().background(Slou.page), contentAlignment = Alignment.Center) { Logo(height = 44.dp) }
}

/** Cold start without internet: keeps the saved cookie intact instead of showing Welcome. */
@Composable
fun OfflineScreen(message: String?, onRetry: () -> Unit) {
    Column(
        Modifier.fillMaxSize().background(Slou.page).safeDrawingPadding().padding(24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Logo(height = 44.dp)
        Spacer(Modifier.padding(12.dp))
        EmptyState(Lucide.WifiOff, message ?: "Sin conexión. Revisa tu internet para abrir tu cuenta.")
        PrimaryButton("Reintentar", onClick = onRetry)
    }
}

@Composable
private fun WelcomeScreen(model: AppViewModel, open: (String) -> Unit) {
    val uri = LocalUriHandler.current
    val context = LocalContext.current
    val activity = context.fragmentActivity()
    val scope = rememberCoroutineScope()
    var biometric by remember { mutableStateOf(Biometric.saved && activity != null) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }

    fun biometricSignIn() = scope.launch {
        if (busy) return@launch
        busy = true; error = null
        try {
            if (activity != null && Biometric.signIn(activity)) model.start()
        } catch (e: ApiError) {
            biometric = Biometric.saved
            error = if (e.code == "device_expired") "Tu acceso con huella o rostro venció. Entra de nuevo." else e.message
        } finally {
            busy = false
        }
    }

    fun passkeySignIn() = scope.launch {
        if (busy) return@launch
        busy = true; error = null
        try {
            if (Passkeys.signIn(context)) model.start()
        } catch (e: ApiError) {
            error = e.message
        } finally {
            busy = false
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
        Text("Breathe. Align. Move SLOU", style = MaterialTheme.typography.labelMedium.copy(letterSpacing = 0.sp), color = Slou.muted)
        Spacer(Modifier.weight(1f))
        Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            if (biometric) PrimaryButton("Entrar con huella o rostro", enabled = !busy, onClick = { biometricSignIn() })
            PrimaryButton("Entrar o crear cuenta", enabled = !busy, onClick = { open("entrar") }, tint = if (biometric) Slou.brand else Slou.ink)
            PasskeyButton(enabled = !busy, onClick = { passkeySignIn() })
            if (error != null) Text(error!!, style = MaterialTheme.typography.bodySmall, color = Slou.danger, textAlign = TextAlign.Center)
            LinkButton("Ver paquetes y horario", { uri.openUri(ApiConfig.page("sitio")) })
        }
    }
}

// ---------- Entrar ----------

/**
 * "Entrar", the same doors as the web: a 6-digit code by email or phone,
 * Passkey (Credential Manager), and Google. Only the ones the server has on
 * show (/config.login). Staff use the same screen: the server gives the role.
 */
@Composable
private fun EntrarScreen(model: AppViewModel, onClose: () -> Unit) {
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val otpFocus = remember { FocusRequester() }
    var config by remember { mutableStateOf<LoginConfig?>(null) }
    var channel by rememberSaveable { mutableStateOf("email") }
    var to by rememberSaveable { mutableStateOf("") }
    var code by rememberSaveable { mutableStateOf("") }
    var passwordMode by remember { mutableStateOf(false) }
    var resetPassword by remember { mutableStateOf(false) }
    var password by remember { mutableStateOf("") }
    var sent by rememberSaveable { mutableStateOf(false) }
    var resendWait by rememberSaveable { mutableIntStateOf(0) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var complete by remember { mutableStateOf<SignInResult?>(null) }
    var devEmail by rememberSaveable { mutableStateOf("admin@slou.test") }

    val doors = config?.login
    val codes = config?.signup != "closed" && (doors?.email == true || doors?.phone != null)

    LaunchedEffect(Unit) {
        config = runCatching { Api.get<LoginConfig>("/config") }.getOrElse { error = it.message; null }
        if (config?.login?.email != true && config?.login?.phone != null) channel = "phone"
    }

    LaunchedEffect(resendWait) {
        if (resendWait > 0) {
            delay(1_000)
            resendWait -= 1
        }
    }

    LaunchedEffect(sent) {
        if (sent) runCatching { otpFocus.requestFocus() }
    }

    fun act(f: suspend () -> Unit) = scope.launch {
        if (busy) return@launch
        busy = true; error = null
        try { f() } catch (e: ApiError) { error = e.message }
        busy = false
    }

    suspend fun handle(r: SignInResult) {
        if (r.needsProfile == true) complete = r else model.signedIn()
    }

    fun verifyCode(digits: String = code) {
        if (digits.length != 6) return
        if (resetPassword && password.codePointCount(0, password.length) !in 15..128) return
        act {
            handle(
                Api.postFor<SignInResult, Map<String, String>>(
                    "/auth/code/verify",
                    mapOf("channel" to channel, "to" to to, "code" to digits) +
                        if (resetPassword) mapOf("newPassword" to password) else emptyMap(),
                ),
            )
        }
    }

    fun sendCode() {
        val cfg = config ?: return
        act {
            val r = Api.postFor<CodeSent, CodeBody>("/auth/code/send", CodeBody(channel, to, Integrity.proof(context, cfg)))
            r.devCode?.let { code = it }   // local server only
            sent = true
            resendWait = 45
        }
    }

    val profile = complete?.profile
    val ticket = complete?.ticket
    FormScreen(title = if (complete == null) "Entrar" else "Tu perfil", onClose = onClose) {
        when {
            profile != null && ticket != null -> CompleteProfile(model, ticket, profile)
            config == null && error == null -> Box(Modifier.fillMaxWidth().padding(24.dp), contentAlignment = Alignment.Center) { CircularProgressIndicator(color = Slou.ink) }
            config != null -> {
                if (passwordMode) Panel {
                    Field(to, { to = it.trim() }, "Correo", keyboard = KeyboardType.Email, contentType = ContentType.EmailAddress, imeAction = ImeAction.Next)
                    Field(
                        password, { password = it }, "Contraseña", keyboard = KeyboardType.Password,
                        contentType = ContentType.Password, imeAction = ImeAction.Done,
                        onDone = {
                            if (to.isNotBlank() && password.isNotEmpty()) {
                                act { handle(Api.postFor<SignInResult, Map<String, String>>("/auth/password", mapOf("email" to to, "password" to password))) }
                            }
                        },
                    )
                    PrimaryButton(if (busy) "Entrando…" else "Entrar con contraseña", enabled = !busy && to.isNotBlank() && password.isNotEmpty(), onClick = {
                        act { handle(Api.postFor<SignInResult, Map<String, String>>("/auth/password", mapOf("email" to to, "password" to password))) }
                    })
                    LinkButton("Crear o recuperar contraseña", { passwordMode = false; resetPassword = true; channel = "email"; sent = false; password = ""; error = null }, enabled = !busy)
                    LinkButton("Usar código por correo", { passwordMode = false; resetPassword = false; password = ""; error = null }, enabled = !busy)
                }
                if (!passwordMode && codes) Panel {
                    if (!sent) {
                        if (resetPassword) Text("Confirma tu correo con un código para crear o recuperar tu contraseña. Se cerrarán las otras sesiones.", color = Slou.bodyText)
                        if (!resetPassword && doors?.email == true && doors.phone != null) {
                            PillSwitch(channel, listOf("email" to "Correo", "phone" to "Celular"), onSelect = { channel = it; to = "" })
                        }
                        if (channel == "email") {
                            Field(
                                to, { to = it.trim() }, "Correo", keyboard = KeyboardType.Email,
                                contentType = ContentType.EmailAddress, imeAction = ImeAction.Done,
                                onDone = { if (to.length >= 6) sendCode() },
                            )
                        } else {
                            Field(
                                to, { to = it }, "Celular, 10 dígitos", keyboard = KeyboardType.Phone,
                                contentType = ContentType.PhoneNumber, imeAction = ImeAction.Done,
                                onDone = { if (to.length >= 6) sendCode() },
                            )
                        }
                        PrimaryButton(if (busy) "Enviando…" else "Enviarme un código", enabled = !busy && to.length >= 6, onClick = ::sendCode)
                        Text(
                            when {
                                channel == "phone" && doors?.phone == "whatsapp" -> "Te llega por WhatsApp."
                                channel == "phone" -> ""
                                else -> "Si es tu primera vez, con eso creas tu cuenta."
                            },
                            style = MaterialTheme.typography.bodyMedium, color = Slou.muted,
                        )
                    } else {
                        Tag("Código de 6 dígitos")
                        Field(
                            code,
                            { v ->
                                val digits = v.filter(Char::isDigit).take(6)
                                val changed = digits != code
                                code = digits
                                // Auto-submit as soon as 6 digits are typed or pasted for normal sign-in.
                                if (changed && digits.length == 6 && !resetPassword && !busy) verifyCode(digits)
                            },
                            "000000",
                            modifier = Modifier.focusRequester(otpFocus),
                            keyboard = KeyboardType.NumberPassword,
                            contentType = ContentType.SmsOtpCode,
                            imeAction = if (resetPassword) ImeAction.Next else ImeAction.Done,
                            onDone = { if (!resetPassword) verifyCode() },
                            textStyle = MaterialTheme.typography.headlineSmall.copy(fontFamily = FontFamily.Monospace, textAlign = TextAlign.Center),
                        )
                        if (resetPassword) {
                            Field(
                                password, { password = it }, "Nueva contraseña (15 a 128 caracteres)",
                                keyboard = KeyboardType.Password, contentType = ContentType.NewPassword,
                                imeAction = ImeAction.Done, onDone = { verifyCode() },
                            )
                        }
                        PrimaryButton(
                            if (busy) "Revisando…" else "Entrar",
                            enabled = !busy && code.length == 6 && (!resetPassword || (password.codePointCount(0, password.length) in 15..128)),
                            onClick = { verifyCode() },
                        )
                        Text("Lo mandamos a $to. Vence en 10 minutos.", style = MaterialTheme.typography.bodyMedium, color = Slou.muted)
                        LinkButton(
                            if (resendWait > 0) "Reenviar en ${resendWait} s" else "Mandar otro código",
                            { sendCode() },
                            enabled = !busy && resendWait == 0,
                        )
                        LinkButton("Cambiar ${if (channel == "email") "correo" else "celular"}", { sent = false; code = ""; resendWait = 0; error = null })
                    }
                }
                if (!passwordMode && !sent) {
                    PasskeyButton(enabled = !busy, onClick = { act { if (Passkeys.signIn(context)) model.start() } })
                }
                if (doors?.password == true && !passwordMode && !sent) {
                    LinkButton("Usar correo y contraseña", { passwordMode = true; resetPassword = false; error = null }, enabled = !busy)
                }
                val googleClient = config?.googleClientId
                if (doors?.google == true && googleClient != null && !sent) {
                    GoogleButton(enabled = !busy, onClick = {
                        act { GoogleSignIn.idToken(context, googleClient)?.let { handle(Api.postFor<SignInResult, Map<String, String>>("/auth/google", mapOf("credential" to it))) } }
                    })
                }
                if (BuildConfig.DEBUG && config?.devLogin == true) Panel {
                    Tag("Servidor de desarrollo (equipo)")
                    Field(devEmail, { devEmail = it.trim() }, "Correo", keyboard = KeyboardType.Email)
                    PrimaryButton("Entrar sin Google", tint = Slou.brand, onClick = {
                        act { Api.post("/auth/dev", mapOf("email" to devEmail)); model.signedIn() }
                    })
                }
                if (!codes && doors?.google != true && config?.devLogin != true) Panel {
                    Text("El acceso no está disponible por ahora. Intenta más tarde.", color = Slou.bodyText)
                }
            }
        }
        ErrorText(error)
    }
}

@Composable
private fun PasskeyButton(enabled: Boolean, onClick: () -> Unit) {
    OutlinedButton(
        onClick = onClick,
        enabled = enabled,
        shape = CircleShape,
        border = BorderStroke(1.dp, Slou.ink.copy(alpha = 0.22f)),
        colors = ButtonDefaults.outlinedButtonColors(containerColor = Slou.surface, contentColor = Slou.ink),
        modifier = Modifier.fillMaxWidth().heightIn(min = 50.dp),
    ) {
        Icon(Lucide.KeyRound, contentDescription = null, tint = Slou.ink, modifier = Modifier.size(18.dp))
        Spacer(Modifier.width(8.dp))
        Text("Entrar con Passkey", style = MaterialTheme.typography.labelLarge, color = Slou.ink)
    }
}

@Composable
private fun GoogleButton(enabled: Boolean, onClick: () -> Unit) {
    OutlinedButton(
        onClick = onClick,
        enabled = enabled,
        shape = CircleShape,
        border = BorderStroke(1.dp, Slou.ink.copy(alpha = 0.22f)),
        colors = ButtonDefaults.outlinedButtonColors(containerColor = Slou.surface, contentColor = Slou.ink),
        modifier = Modifier.fillMaxWidth().heightIn(min = 50.dp),
    ) {
        GoogleMark(Modifier.size(18.dp))
        Spacer(Modifier.width(10.dp))
        Text("Continuar con Google", style = MaterialTheme.typography.labelLarge, color = Slou.ink)
    }
}

/** Crisp four-color Google "G" mark drawn with vector arcs, no bitmap asset required. */
@Composable
private fun GoogleMark(modifier: Modifier = Modifier) {
    Canvas(modifier) {
        val stroke = size.minDimension * 0.2f
        val inset = stroke / 2f
        val arcSize = Size(size.width - stroke, size.height - stroke)
        val topLeft = Offset(inset, inset)
        val style = Stroke(width = stroke, cap = StrokeCap.Butt)
        drawArc(Color(0xFFEA4335), startAngle = 215f, sweepAngle = 100f, useCenter = false, topLeft = topLeft, size = arcSize, style = style)
        drawArc(Color(0xFFFBBC05), startAngle = 145f, sweepAngle = 70f, useCenter = false, topLeft = topLeft, size = arcSize, style = style)
        drawArc(Color(0xFF34A853), startAngle = 45f, sweepAngle = 100f, useCenter = false, topLeft = topLeft, size = arcSize, style = style)
        drawArc(Color(0xFF4285F4), startAngle = -8f, sweepAngle = 55f, useCenter = false, topLeft = topLeft, size = arcSize, style = style)
        val midY = size.height / 2f
        drawLine(Color(0xFF4285F4), start = Offset(size.width * 0.52f, midY), end = Offset(size.width - inset, midY), strokeWidth = stroke)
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
        Field(firstName, { firstName = it }, "Nombre", contentType = ContentType.PersonFirstName, imeAction = ImeAction.Next)
        Field(lastName, { lastName = it }, "Apellido", contentType = ContentType.PersonLastName, imeAction = ImeAction.Next)
        if (profile.phoneVerified) Labeled("Celular", profile.phone ?: "")
        else Field(phone, { phone = it }, "Celular (10 dígitos)", keyboard = KeyboardType.Phone, contentType = ContentType.PhoneNumber, imeAction = ImeAction.Next)
        if (profile.emailVerified) Labeled("Correo", profile.email ?: "")
        else Field(email, { email = it.trim() }, "Correo", keyboard = KeyboardType.Email, contentType = ContentType.EmailAddress, imeAction = ImeAction.Done)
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

// ---------- Legacy RegisterScreen (kept for debug launch hooks only) ----------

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
                "Por ahora las cuentas nuevas se crean en recepción o en el sitio. Después entras aquí con tu correo.",
                color = Slou.bodyText,
            )
        }
        Panel {
            Field(firstName, { firstName = it }, "Nombre", contentType = ContentType.PersonFirstName, imeAction = ImeAction.Next)
            Field(lastName, { lastName = it }, "Apellido", contentType = ContentType.PersonLastName, imeAction = ImeAction.Next)
            Field(phone, { phone = it }, "Teléfono (10 dígitos)", keyboard = KeyboardType.Phone, contentType = ContentType.PhoneNumber, imeAction = ImeAction.Next)
            Field(email, { email = it.trim() }, "Correo", keyboard = KeyboardType.Email, contentType = ContentType.EmailAddress, imeAction = ImeAction.Done)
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
