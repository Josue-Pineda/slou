package mx.com.sloustudio.app.ui.staff

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.MaterialTheme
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
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import mx.com.sloustudio.app.data.Api
import mx.com.sloustudio.app.data.ApiError
import mx.com.sloustudio.app.data.Money
import mx.com.sloustudio.app.data.Product
import mx.com.sloustudio.app.data.ProductList
import mx.com.sloustudio.app.ui.components.Field
import mx.com.sloustudio.app.ui.components.FormScreen
import mx.com.sloustudio.app.ui.components.Panel
import mx.com.sloustudio.app.ui.components.PrimaryButton
import mx.com.sloustudio.app.ui.components.SectionTitle
import mx.com.sloustudio.app.ui.components.SkeletonList
import mx.com.sloustudio.app.ui.components.ToggleRow
import mx.com.sloustudio.app.ui.theme.Slou
import java.math.BigDecimal
import java.math.RoundingMode

@Serializable data class ProductChange(val priceCents: Int? = null, val active: Boolean? = null)

class CatalogState(
    private val fetch: suspend () -> List<Product> = { Api.get<ProductList>("/staff/catalog").products },
    private val patch: suspend (String, ProductChange) -> Unit = { id, change -> Api.patch("/staff/catalog/$id", change) },
    private val onChanged: suspend () -> Unit = {},
) {
    var products by mutableStateOf<List<Product>>(emptyList()); private set
    var loaded by mutableStateOf(false); private set
    var busy by mutableStateOf(false); private set
    var error by mutableStateOf<String?>(null); private set
    suspend fun load() {
        try { products = fetch().filter { it.category != "smoothie" || it.active }; error = null }
        catch (e: ApiError) { error = e.message }
        loaded = true
    }
    suspend fun save(product: Product, change: ProductChange): Boolean {
        if (busy) return false
        busy = true; error = null
        return try {
            patch(product.id, change)
            products = products.map { if (it.id == product.id) it.copy(priceCents = change.priceCents ?: it.priceCents, active = change.active ?: it.active) else it }
            load(); onChanged(); true
        } catch (e: ApiError) { error = e.message; false }
        finally { busy = false }
    }
}

// Decimal parsing avoids turning malformed input into a free product.
internal fun priceCents(text: String): Int? = runCatching {
    BigDecimal(text.replace(",", "").replace("$", "").trim()).movePointRight(2).setScale(0, RoundingMode.HALF_UP).intValueExact()
}.getOrNull()

@Composable
fun ProductsScreen(sale: SaleState, onClose: () -> Unit) {
    val state = remember { CatalogState(onChanged = { sale.load().join() }) }
    val scope = rememberCoroutineScope()
    var editing by remember { mutableStateOf<Product?>(null) }
    LaunchedEffect(Unit) { state.load() }
    val product = editing
    if (product != null) {
        var amount by rememberSaveable(product.id) { mutableStateOf(if (product.priceCents % 100 == 0) "${product.priceCents / 100}" else "${BigDecimal(product.priceCents).movePointLeft(2)}") }
        val cents = priceCents(amount)
        FormScreen(product.name, onClose = { if (!state.busy) editing = null }) {
            SectionTitle("Precio")
            Field(amount, { amount = it }, "$0", keyboard = KeyboardType.Decimal)
            Text("Cambia el precio en la app y en la web. Lo ya vendido conserva su precio.", color = Slou.muted)
            state.error?.let { Text(it, color = Slou.danger) }
            PrimaryButton(if (state.busy) "Guardando…" else "Guardar", enabled = !state.busy && cents != null, onClick = {
                scope.launch { if (state.save(product, ProductChange(priceCents = cents))) editing = null }
            })
            TextButton(onClick = { editing = null }, enabled = !state.busy) { Text("Cancelar", color = Slou.ink) }
        }
        return
    }
    FormScreen("Productos", onClose) {
        if (!state.loaded) SkeletonList()
        state.error?.let { Text(it, color = Slou.danger); PrimaryButton("Reintentar", enabled = !state.busy, onClick = { scope.launch { state.load() } }) }
        if (state.loaded && state.products.isEmpty() && state.error == null) Text("Sin productos.", color = Slou.muted)
        state.products.groupBy { it.group ?: when (it.category) { "merch" -> "Tienda"; "other" -> "Paquetes y otros"; else -> "Smoothies" } }.toSortedMap().forEach { (name, products) ->
            SectionTitle(name)
            products.sortedWith(compareBy({ !it.active }, { it.name })).forEach { p -> Panel {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Column(Modifier.weight(1f).clickable(enabled = !state.busy) { editing = p }) {
                        Text(p.name, color = if (p.active) Slou.ink else Slou.muted)
                        Text(Money.mxn(p.priceCents) + if (p.active) "" else " · oculto", style = MaterialTheme.typography.bodySmall, color = Slou.muted)
                    }
                }
                ToggleRow(p.active, { active -> if (!state.busy) scope.launch { state.save(p, ProductChange(active = active)) } }, "Visible")
            } }
        }
    }
}
