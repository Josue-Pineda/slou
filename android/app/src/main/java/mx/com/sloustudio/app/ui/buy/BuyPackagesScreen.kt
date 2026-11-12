package mx.com.sloustudio.app.ui.buy

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.ui.text.font.FontWeight
import android.content.ActivityNotFoundException
import android.content.Context
import androidx.browser.customtabs.CustomTabColorSchemeParams
import androidx.browser.customtabs.CustomTabsIntent
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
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
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.core.net.toUri
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import mx.com.sloustudio.app.data.Api
import mx.com.sloustudio.app.data.ApiError
import mx.com.sloustudio.app.data.CheckoutLink
import mx.com.sloustudio.app.data.ForSale
import mx.com.sloustudio.app.data.Money
import mx.com.sloustudio.app.session.AppViewModel
import mx.com.sloustudio.app.ui.components.FormScreen
import mx.com.sloustudio.app.ui.components.Panel
import mx.com.sloustudio.app.ui.components.PrimaryButton
import mx.com.sloustudio.app.ui.components.SkeletonList
import mx.com.sloustudio.app.ui.components.riseIn
import mx.com.sloustudio.app.ui.theme.Slou

// Comprar paquete (ios/SLOU/Buy.swift): the packages sold online
// (worker/stripe.ts). The server prices the package and opens a Stripe
// Checkout page in a Custom Tab, so card data never touches the app. When she
// comes back, her packages reload (the webhook lands the package). While
// online sales are off, it opens the Fitune page instead.

@Serializable private data class CheckoutBody(val productId: String, val from: String = "app")

@Composable
fun BuyPackagesScreen(model: AppViewModel, onClose: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var forSale by remember { mutableStateOf<ForSale?>(null) }
    var busy by remember { mutableStateOf<String?>(null) }
    var message by remember { mutableStateOf<String?>(null) }
    // A page is open in the Custom Tab; the next resume means she is back.
    var away by rememberSaveable { mutableStateOf(false) }

    suspend fun load() {
        message = null
        try { forSale = Api.get<ForSale>("/me/packages/for-sale") } catch (e: ApiError) { message = e.message }
    }

    // Back from Stripe (paid or not): the webhook may land a moment later, so look twice.
    suspend fun back() {
        val before = model.schedule?.packages?.size ?: 0
        model.refreshSchedule()
        if ((model.schedule?.packages?.size ?: 0) == before) {
            delay(2_500)
            model.refreshSchedule()
        }
        if ((model.schedule?.packages?.size ?: 0) > before) {
            message = "¡Listo! Tu paquete ya está en tu cuenta."
            load()
        }
    }

    fun open(url: String) {
        away = true
        if (!openTab(context, url)) {
            away = false
            message = "No se pudo abrir la página de compra."
        }
    }

    LaunchedEffect(Unit) { load() }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) {
        if (away) {
            away = false
            scope.launch { back() }
        }
    }

    FormScreen("Comprar paquete", onClose) {
        message?.let { Panel { Text(it, color = Slou.bodyText) } }
        val s = forSale
        when {
            s == null -> if (message == null) SkeletonList(rows = 3) else
                PrimaryButton("Reintentar", onClick = { scope.launch { load() } })
            s.enabled -> {
                if (s.packages.isEmpty()) Panel {
                    Text("Por ahora no hay paquetes a la venta en línea. Cómpralo en recepción.", color = Slou.bodyText)
                }
                s.packages.forEachIndexed { i, p ->
                    Column(
                        Modifier.riseIn(i).fillMaxWidth().background(Slou.surface, Slou.tileShape).padding(18.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Text(p.name, style = MaterialTheme.typography.titleLarge, color = Slou.ink)
                        Text(p.terms, style = MaterialTheme.typography.bodyMedium, color = Slou.bodyText)
                        p.description?.takeIf { it.isNotBlank() }?.let { Text(it, style = MaterialTheme.typography.bodyMedium, color = Slou.muted) }
                        Row(Modifier.fillMaxWidth().padding(top = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                            Text(Money.mxn(p.priceCents), style = MaterialTheme.typography.headlineMedium.copy(fontWeight = FontWeight.Bold), color = Slou.ink)
                            Spacer(Modifier.weight(1f))
                            Button(
                                onClick = {
                                    scope.launch {
                                        busy = p.id; message = null
                                        try {
                                            open(Api.postFor<CheckoutLink, CheckoutBody>("/me/checkout", CheckoutBody(p.id)).url)
                                        } catch (e: ApiError) { message = e.message }
                                        busy = null
                                    }
                                },
                                enabled = busy == null,
                                shape = CircleShape,
                                colors = ButtonDefaults.buttonColors(
                                    containerColor = Slou.ink, contentColor = Slou.surface,
                                    disabledContainerColor = Slou.ink.copy(alpha = 0.35f), disabledContentColor = Slou.surface.copy(alpha = 0.7f),
                                ),
                                modifier = Modifier.heightIn(min = 48.dp),
                            ) { Text(if (busy == p.id) "Abriendo…" else "Comprar", style = MaterialTheme.typography.labelLarge) }
                        }
                    }
                }
                Text(
                    "Pagas con tarjeta en la página segura de Stripe. Los paquetes son individuales.",
                    style = MaterialTheme.typography.bodyMedium, color = Slou.muted,
                )
            }
            s.url != null -> Panel {
                Text("Compra tus clases en la página del estudio.", color = Slou.bodyText)
                PrimaryButton("Ir a comprar clases", onClick = { open(s.url) })
            }
            else -> Panel { Text("Compra tu clase o paquete en recepción.", color = Slou.bodyText) }
        }
    }
}

/** A page in a Custom Tab, in the brand's light colors. False if no browser can show it. */
private fun openTab(context: Context, url: String): Boolean = try {
    CustomTabsIntent.Builder()
        .setColorScheme(CustomTabsIntent.COLOR_SCHEME_LIGHT)
        .setDefaultColorSchemeParams(CustomTabColorSchemeParams.Builder().setToolbarColor(Slou.surface.toArgb()).build())
        .setShowTitle(true)
        .setShareState(CustomTabsIntent.SHARE_STATE_OFF)
        .build()
        .launchUrl(context, url.toUri())
    true
} catch (_: ActivityNotFoundException) {
    false
}
