package mx.com.sloustudio.app

import android.content.Intent
import androidx.test.core.app.ActivityScenario
import androidx.test.core.app.ApplicationProvider
import androidx.test.platform.app.InstrumentationRegistry
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createEmptyComposeRule
import org.junit.Rule
import org.junit.Test

class PasswordLoginTest {
    @get:Rule val compose = createEmptyComposeRule()

    @Test fun normalCustomerPasswordAndPersistentSession() {
        check(BuildConfig.API_BASE.startsWith("http://localhost:")) { "Local fixtures only" }
        val args = InstrumentationRegistry.getArguments()
        val email = requireNotNull(args.getString("slou.email"))
        val password = requireNotNull(args.getString("slou.password"))
        val context = ApplicationProvider.getApplicationContext<android.content.Context>()
        val intent = Intent(context, MainActivity::class.java).putExtra("SLOU_CLEAR_SESSION", "1").putExtra("SLOU_SCREEN", "entrar")
        var scenario = ActivityScenario.launch<MainActivity>(intent)
        try {
            compose.waitUntil(15_000) { compose.onAllNodesWithText("Usar correo y contraseña").fetchSemanticsNodes().isNotEmpty() }
            compose.onNodeWithText("Enviarme un código").assertExists()
            compose.onNodeWithText("Usar correo y contraseña").performScrollTo().performClick()
            compose.onAllNodes(hasText("Correo") and hasSetTextAction()).onFirst().performTextInput(email)
            compose.onNode(hasText("Contraseña") and hasSetTextAction()).performTextInput("incorrect password")
            compose.onNodeWithText("Entrar con contraseña").performScrollTo().performClick()
            compose.waitUntil(15_000) { compose.onAllNodesWithText("El correo o la contraseña no son correctos.").fetchSemanticsNodes().isNotEmpty() }
            compose.onNode(hasText("Contraseña") and hasSetTextAction()).performTextReplacement(password)
            compose.onNodeWithText("Entrar con contraseña").performScrollTo().performClick()
            compose.waitUntil(20_000) { compose.onAllNodesWithText("Inicio").fetchSemanticsNodes().isNotEmpty() }
            compose.onNodeWithText("Inicio").assertExists()
            check(context.getSharedPreferences("slou_cookies", android.content.Context.MODE_PRIVATE).getStringSet("cookies", emptySet())!!.any { it.contains("9999") }) { "Native session must retain the permanent expiry" }
            scenario.close()
            scenario = ActivityScenario.launch(Intent(context, MainActivity::class.java))
            compose.waitUntil(20_000) { compose.onAllNodesWithText("Inicio").fetchSemanticsNodes().isNotEmpty() }
            compose.onNodeWithText("Inicio").assertExists()
        } finally { scenario.close() }
    }
}
