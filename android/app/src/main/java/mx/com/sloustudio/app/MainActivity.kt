package mx.com.sloustudio.app

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.compose.runtime.LaunchedEffect
import mx.com.sloustudio.app.session.AppViewModel
import mx.com.sloustudio.app.session.AppViewModel.Phase
import mx.com.sloustudio.app.ui.shell.SignedIn
import mx.com.sloustudio.app.ui.theme.SlouTheme
import mx.com.sloustudio.app.ui.welcome.SignedOut
import mx.com.sloustudio.app.ui.welcome.SplashScreen

class MainActivity : ComponentActivity() {
    private val model: AppViewModel by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        // Debug builds take launch hooks for unattended checks against a local
        // server with dev login (see README): adb shell am start … -e SLOU_DEV_LOGIN admin@slou.test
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
                    Phase.SIGNED_IN -> SignedIn(model)
                }
            }
        }
    }
}
