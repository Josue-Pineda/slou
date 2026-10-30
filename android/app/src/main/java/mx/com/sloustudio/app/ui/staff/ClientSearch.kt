package mx.com.sloustudio.app.ui.staff

import androidx.compose.foundation.clickable
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import kotlinx.coroutines.delay
import mx.com.sloustudio.app.data.Api
import mx.com.sloustudio.app.data.ApiError
import mx.com.sloustudio.app.data.Member
import mx.com.sloustudio.app.data.MemberList
import mx.com.sloustudio.app.ui.components.Field
import mx.com.sloustudio.app.ui.components.FormScreen
import mx.com.sloustudio.app.ui.components.Panel
import mx.com.sloustudio.app.ui.components.PrimaryButton
import mx.com.sloustudio.app.ui.components.SkeletonList
import mx.com.sloustudio.app.ui.theme.Slou
import java.net.URLEncoder

@Composable
internal fun ClientPicker(onClose: () -> Unit, onPick: (Member) -> Unit) {
    var query by rememberSaveable { mutableStateOf("") }
    FormScreen("Elegir clienta", onClose) { ClientSearch(query, { query = it }, onPick = onPick) }
}

// One search for Venta and Clientas, matching ClientSearchList on iOS.
@Composable
internal fun ClientSearch(query: String, onQuery: (String) -> Unit, revision: Int = 0, onPick: (Member) -> Unit) {
    var results by remember(query, revision) { mutableStateOf<List<Member>>(emptyList()) }
    var searched by remember(query, revision) { mutableStateOf(false) }
    var error by remember(query, revision) { mutableStateOf<String?>(null) }
    var retry by remember { mutableStateOf(0) }
    LaunchedEffect(query, revision, retry) {
        if (query.length < 2) return@LaunchedEffect
        delay(300)
        error = null
        try {
            results = Api.get<MemberList>("/staff/search?q=${URLEncoder.encode(query, "UTF-8")}").members
            searched = true
        } catch (e: ApiError) { error = e.message }
    }
    Field(query, onQuery, "Nombre, correo o teléfono")
    when {
        query.length < 2 -> Text("Escribe al menos 2 letras del nombre, correo o teléfono.", color = Slou.muted)
        error != null -> Panel {
            Text(error.orEmpty(), color = Slou.danger)
            PrimaryButton("Reintentar", onClick = { retry++ })
        }
        !searched -> SkeletonList(rows = 3)
        results.isEmpty() -> Text("Nadie coincide con “$query”.", color = Slou.muted)
        else -> results.forEach { member ->
            Panel(Modifier.clickable { onPick(member) }) {
                Text(member.displayName, style = MaterialTheme.typography.titleMedium, color = Slou.ink)
                Text(listOfNotNull(member.email, member.phoneLast4?.let { "···$it" }).joinToString(" · "), style = MaterialTheme.typography.bodySmall, color = Slou.muted)
            }
        }
    }
}
