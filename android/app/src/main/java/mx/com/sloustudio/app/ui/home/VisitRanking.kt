package mx.com.sloustudio.app.ui.home

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import com.composables.icons.lucide.ChevronRight
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.RefreshCw
import com.composables.icons.lucide.Trophy
import mx.com.sloustudio.app.ui.components.EmptyState
import mx.com.sloustudio.app.ui.components.LinkButton
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import mx.com.sloustudio.app.data.Api
import mx.com.sloustudio.app.data.ApiError
import mx.com.sloustudio.app.data.VisitRanking
import mx.com.sloustudio.app.ui.components.ErrorText
import mx.com.sloustudio.app.ui.components.FormScreen
import mx.com.sloustudio.app.ui.components.Panel
import mx.com.sloustudio.app.ui.components.SkeletonList
import mx.com.sloustudio.app.ui.components.ToggleRow
import mx.com.sloustudio.app.ui.theme.Slou

@Composable
fun VisitRankingCard(onOpen: () -> Unit) {
    // One whole row to tap, like "SLOU Studio" above it: a title with a loose
    // "Ver ranking" under it did not read as a button.
    Row(
        Modifier.fillMaxWidth().heightIn(min = 64.dp).clip(Slou.tileShape).background(Slou.surface)
            .clickable(role = Role.Button, onClick = onOpen).padding(horizontal = 16.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Icon(Lucide.Trophy, contentDescription = null, tint = Slou.ink, modifier = Modifier.size(22.dp))
        Column(Modifier.weight(1f)) {
            Text("Ranking del mes", style = MaterialTheme.typography.titleMedium, color = Slou.ink)
            Text("Quién ha venido más este mes", style = MaterialTheme.typography.bodyMedium, color = Slou.muted)
        }
        Icon(Lucide.ChevronRight, contentDescription = null, tint = Slou.muted, modifier = Modifier.size(20.dp))
    }
}

@Composable
fun VisitRankingScreen(onClose: () -> Unit) {
    var ranking by remember { mutableStateOf<VisitRanking?>(null) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()

    suspend fun load() {
        error = null
        try {
            ranking = Api.get("/me/visit-ranking")
        } catch (e: ApiError) {
            error = e.message
        }
    }

    LaunchedEffect(Unit) { load() }
    FormScreen("Ranking del mes", onClose) {
        ErrorText(error)
        val current = ranking
        if (current == null) {
            if (error == null) SkeletonList(rows = 3)
            else LinkButton("Reintentar", { scope.launch { load() } }, icon = Lucide.RefreshCw)
        } else {
            Panel {
                ToggleRow(current.participating, { participating ->
                    if (!busy) {
                        busy = true
                        scope.launch {
                            try {
                                Api.patch("/me/visit-ranking", mapOf("participating" to participating))
                                ranking = current.copy(participating = participating, entries = current.entries.filterNot { it.mine })
                                load()
                            } catch (e: ApiError) {
                                error = e.message
                            } finally {
                                busy = false
                            }
                        }
                    }
                }, "Mostrar mi primer nombre")
            }
            if (current.entries.isEmpty()) {
                EmptyState(Lucide.Trophy, "Aún no hay participantes con asistencias este mes.")
            } else {
                Panel {
                    current.entries.forEachIndexed { i, entry ->
                        if (i > 0) HorizontalDivider(color = Slou.ink.copy(alpha = 0.1f))
                        Row(
                            Modifier.fillMaxWidth().padding(vertical = 4.dp),
                            horizontalArrangement = Arrangement.spacedBy(12.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Text("${entry.place}.", Modifier.widthIn(min = 32.dp), color = Slou.ink, fontWeight = FontWeight.Bold)
                            Text(if (entry.mine) "${entry.firstName} (tú)" else entry.firstName, color = Slou.ink)
                        }
                    }
                }
            }
        }
    }
}
