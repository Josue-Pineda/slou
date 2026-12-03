package mx.com.sloustudio.app.ui.account

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import kotlinx.serialization.SerializationException
import mx.com.sloustudio.app.data.Api
import mx.com.sloustudio.app.data.ApiError
import mx.com.sloustudio.app.data.Fmt
import mx.com.sloustudio.app.data.PackageOverview
import mx.com.sloustudio.app.data.Schedule
import mx.com.sloustudio.app.ui.components.ErrorText
import mx.com.sloustudio.app.ui.components.LinkButton
import mx.com.sloustudio.app.ui.components.Panel
import mx.com.sloustudio.app.ui.components.SkeletonList
import mx.com.sloustudio.app.ui.theme.Slou

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun PackageHistory(onBuyAgain: () -> Unit = {}, onClose: () -> Unit) {
    val scope = rememberCoroutineScope()
    var active by remember { mutableStateOf<List<Schedule.Pack>?>(null) }
    var history by remember { mutableStateOf(emptyList<Schedule.Pack>()) }
    var page by remember { mutableStateOf(1) }
    var hasMore by remember { mutableStateOf(false) }
    var loading by remember { mutableStateOf(true) }
    var error by remember { mutableStateOf<String?>(null) }

    suspend fun loadPage() {
        loading = true
        error = null
        try {
            val result = Api.get<PackageOverview>("/me/schedule?packageHistory=$page")
            active = result.packages
            val activeIds = result.packages.map { it.id }.toSet()
            history = (history + result.history).distinctBy { it.id }.filterNot { it.id in activeIds }
            hasMore = result.hasMore
            page++
        } catch (e: ApiError) {
            error = e.message
        } catch (_: SerializationException) {
            error = "El historial de paquetes no está disponible. Intenta de nuevo."
        } finally {
            loading = false
        }
    }
    LaunchedEffect(Unit) { loadPage() }

    ModalBottomSheet(onDismissRequest = onClose, containerColor = Slou.page) {
        LazyColumn(
            Modifier.fillMaxWidth().navigationBarsPadding(),
            contentPadding = PaddingValues(start = 20.dp, end = 20.dp, bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            item { Text("Mis paquetes", style = MaterialTheme.typography.headlineSmall, color = Slou.ink) }
            if (active != null) {
                item { Text("Vigentes", style = MaterialTheme.typography.titleMedium, color = Slou.ink) }
                if (active.isNullOrEmpty()) item { Text("No tienes paquetes vigentes.", color = Slou.muted) }
                items(active.orEmpty(), key = { it.id }) { PackageCard(it, isHistory = false, onBuyAgain = onBuyAgain) }
                item { Text("Historial", style = MaterialTheme.typography.titleMedium, color = Slou.ink) }
                if (history.isEmpty()) item { Text("Aquí verás tus paquetes anteriores.", color = Slou.muted) }
                items(history, key = { it.id }) { PackageCard(it, isHistory = true, onBuyAgain = onBuyAgain) }
            }
            if (loading) item { SkeletonList(rows = 2) }
            if (error != null) item {
                ErrorText(error)
                LinkButton("Reintentar", { scope.launch { loadPage() } }, chevron = false)
            } else if (hasMore && !loading) item {
                LinkButton("Ver más paquetes", { scope.launch { loadPage() } })
            }
        }
    }
}

@Composable
private fun PackageCard(pack: Schedule.Pack, isHistory: Boolean, onBuyAgain: () -> Unit) {
    Panel {
        Text(pack.name, style = MaterialTheme.typography.titleMedium, color = Slou.ink)
        val credits = pack.credits
        val used = pack.used ?: if (credits != null && pack.left != null) (credits - pack.left).coerceAtLeast(0) else null
        val details = when (pack.status) {
            "expired" -> if (credits != null && used != null) "Vencido · $used de $credits clases usadas" else "Vencido"
            "used" -> if (credits != null) "$credits de $credits clases usadas" else "Sin clases disponibles"
            else -> when (pack.left) {
                null -> "Clases ilimitadas"
                1 -> "1 clase disponible"
                else -> "${pack.left} clases disponibles"
            }
        }
        Text(details, style = MaterialTheme.typography.bodyMedium, color = Slou.bodyText)
        if (credits != null && credits > 0 && used != null) {
            LinearProgressIndicator(
                progress = { (used.toFloat() / credits).coerceIn(0f, 1f) },
                color = if (isHistory && pack.status == "expired") Slou.muted else Slou.brand,
                trackColor = Slou.passMid,
                drawStopIndicator = {},
                modifier = Modifier.fillMaxWidth().height(6.dp).clip(CircleShape),
            )
        }
        pack.purchasedOn?.let { Text("Desde el ${Fmt.dateWithYear(it)}", color = Slou.muted, style = MaterialTheme.typography.bodyMedium) }
        pack.expiresOn?.let { Text("Vigencia hasta el ${Fmt.dateWithYear(it)}", color = Slou.muted, style = MaterialTheme.typography.bodyMedium) }
        if (isHistory && pack.productId != null) {
            LinkButton("Volver a comprar", onBuyAgain)
        }
    }
}
