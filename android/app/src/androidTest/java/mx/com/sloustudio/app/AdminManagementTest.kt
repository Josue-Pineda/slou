package mx.com.sloustudio.app

import android.content.Intent
import androidx.test.core.app.ActivityScenario
import androidx.test.core.app.ApplicationProvider
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createEmptyComposeRule
import org.junit.Rule
import org.junit.Test

class AdminManagementTest {
    @get:Rule val compose = createEmptyComposeRule()
    private fun waitFor(text: String) = compose.waitUntil(20_000) { compose.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty() }
    @Test fun adminCreatesAndRenamesServerCatalogs() {
        check(BuildConfig.API_BASE.startsWith("http://localhost:")) { "Local fixtures only" }
        val context = ApplicationProvider.getApplicationContext<android.content.Context>()
        val intent = Intent(context, MainActivity::class.java).putExtra("SLOU_DEV_LOGIN", "admin@slou.test").putExtra("SLOU_TAB", "resumen")
        ActivityScenario.launch<MainActivity>(intent).use {
            waitFor("Administrar catálogos")
            compose.onNodeWithText("Administrar catálogos").performScrollTo().performClick()
            val stamp = System.currentTimeMillis().toString().takeLast(7)
            for ((button, noun) in listOf("Agregar maestra" to "Maestra", "Agregar categoría" to "Categoría", "Agregar cuenta" to "Cuenta")) {
                waitFor(button)
                compose.onNodeWithText(button).performScrollTo().performClick()
                val original = "$noun Android $stamp"
                val edited = "$noun Android editada $stamp"
                compose.onNode(hasText("Nombre") and hasSetTextAction()).performTextInput(original)
                compose.onNodeWithText("Guardar cambios").performScrollTo().performClick()
                waitFor("Buscar por nombre")
                compose.onNode(hasText("Buscar por nombre") and hasSetTextAction()).performScrollTo().performTextReplacement(original)
                val editButton = if (noun == "Maestra") "Editar a $original" else "Editar $original"
                waitFor(editButton)
                compose.onNodeWithText(editButton).performScrollTo().performClick()
                compose.onNode(hasText("Nombre") and hasSetTextAction()).performTextReplacement(edited)
                compose.onNodeWithText("Guardar cambios").performScrollTo().performClick()
                waitFor("Buscar por nombre")
                compose.onNode(hasText("Buscar por nombre") and hasSetTextAction()).performScrollTo().performTextReplacement(edited)
                val savedButton = if (noun == "Maestra") "Editar a $edited" else "Editar $edited"
                waitFor(savedButton)
                compose.onNodeWithText(savedButton).assertExists()
                if (noun == "Maestra") {
                    compose.onNodeWithText(savedButton).performScrollTo().performClick()
                    compose.onNodeWithText("Eliminar maestra").performScrollTo().performClick()
                    waitFor("Eliminar")
                    compose.onNodeWithText("Eliminar", useUnmergedTree = true).performClick()
                    waitFor("Buscar por nombre")
                    compose.onNodeWithText(savedButton).assertDoesNotExist()
                }
                compose.onNode(hasText("Buscar por nombre") and hasSetTextAction()).performTextReplacement("")
            }
        }
    }
}
