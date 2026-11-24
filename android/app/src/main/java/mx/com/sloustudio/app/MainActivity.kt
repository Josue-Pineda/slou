package mx.com.sloustudio.app

import android.os.Bundle
import android.content.Context
import android.content.res.Configuration
import java.util.Locale
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.fragment.app.FragmentActivity
import android.util.Log
import kotlinx.coroutines.launch
import mx.com.sloustudio.app.platform.Biometric
import mx.com.sloustudio.app.session.AppViewModel
import mx.com.sloustudio.app.session.AppViewModel.Phase
import mx.com.sloustudio.app.ui.shell.SignedIn
import mx.com.sloustudio.app.ui.kiosk.KioskScreen
import mx.com.sloustudio.app.ui.theme.Slou
import mx.com.sloustudio.app.ui.theme.SlouTheme
import mx.com.sloustudio.app.ui.welcome.SignedOut
import mx.com.sloustudio.app.ui.welcome.SplashScreen

// A FragmentActivity because BiometricPrompt (fingerprint/face sign-in) needs one.
class MainActivity : FragmentActivity() {
    private val model: AppViewModel by viewModels()

    override fun attachBaseContext(base: Context) {
        // The studio app is Spanish-only, including system-backed date pickers.
        val locale = Locale.forLanguageTag("es-MX")
        Locale.setDefault(locale)
        val config = Configuration(base.resources.configuration).apply { setLocale(locale) }
        super.attachBaseContext(base.createConfigurationContext(config))
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        Biometric.init(this)
        // Debug builds take launch hooks for unattended checks against a local
        // server with dev login (see README): adb shell am start … -e SLOU_DEV_LOGIN admin@slou.test
        if (intent.getBooleanExtra("SLOU_NOTIFICATION", false) || intent.data?.let { it.host == "slou.jpblabs.workers.dev" && (it.path == "/compra" || it.path == "/cuenta") } == true) mx.com.sloustudio.app.platform.Reminders.openClasses = true
        val extras = intent.extras
        val hooks = if (BuildConfig.DEBUG && savedInstanceState == null && extras != null) AppViewModel.DebugHooks(
            clearSession = extras.getString("SLOU_CLEAR_SESSION") == "1",
            devLogin = extras.getString("SLOU_DEV_LOGIN"),
            codeLogin = extras.getString("SLOU_CODE_LOGIN"),
            tab = extras.getString("SLOU_TAB"),
        ) else null
        val screen = if (BuildConfig.DEBUG) extras?.getString("SLOU_SCREEN") else null
        setContent {
            SlouTheme {
                LaunchedEffect(Unit) { if (model.phase == Phase.LOADING) model.start(hooks) }
                when (model.phase) {
                    Phase.LOADING -> SplashScreen()
                    Phase.SIGNED_OUT -> SignedOut(model, screen)
                    Phase.KIOSK -> KioskScreen(model)
                    Phase.SIGNED_IN -> {
                        SignedIn(model)
                        BiometricOffer(model)
                    }
                }
            }
        }
    }

    override fun onResume() {
        super.onResume()
        if (model.phase == Phase.SIGNED_IN && !model.isStaff) {
            mx.com.sloustudio.app.platform.Reminders.scope.launch {
                mx.com.sloustudio.app.platform.Reminders.bindUser(model.me?.user?.id)
                model.refreshSchedule()
            }
        }
    }

    override fun onNewIntent(intent: android.content.Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        if (intent.getBooleanExtra("SLOU_NOTIFICATION", false) || intent.data?.let { it.host == "slou.jpblabs.workers.dev" && (it.path == "/compra" || it.path == "/cuenta") } == true) mx.com.sloustudio.app.platform.Reminders.openClasses = true
    }

    /** The question after signing in, once per sign-in (iOS: FaceIDOffer). */
    @Composable
    private fun BiometricOffer(model: AppViewModel) {
        val scope = rememberCoroutineScope()
        var error by remember { mutableStateOf<String?>(null) }
        val userId = model.me?.user?.id
        if (model.offerBiometric && userId != null) AlertDialog(
            onDismissRequest = { model.offerBiometric = false },
            containerColor = Slou.surface,
            title = { Text("¿Entrar con huella o rostro la próxima vez?", style = MaterialTheme.typography.titleMedium, color = Slou.ink) },
            text = { Text("En este teléfono podrás volver a entrar con huella o rostro después de cerrar sesión. Actívalo solo si el teléfono es tuyo.", color = Slou.bodyText) },
            confirmButton = {
                TextButton(onClick = {
                    model.offerBiometric = false
                    scope.launch {
                        try { Biometric.enroll(this@MainActivity, userId) } catch (e: Exception) {
                            if (e is kotlinx.coroutines.CancellationException) throw e
                            Log.w("SLOU", "biometric enroll failed", e)
                            error = "No se pudo activar la huella o el rostro. Intenta desde Cuenta más tarde."
                        }
                    }
                }) { Text("Sí, usarla", color = Slou.ink) }
            },
            dismissButton = { TextButton(onClick = { model.offerBiometric = false }) { Text("Ahora no", color = Slou.ink) } },
        )
        error?.let { message ->
            AlertDialog(
                onDismissRequest = { error = null },
                containerColor = Slou.surface,
                text = { Text(message, color = Slou.bodyText) },
                confirmButton = { TextButton(onClick = { error = null }) { Text("OK", color = Slou.ink) } },
            )
        }
    }
}
