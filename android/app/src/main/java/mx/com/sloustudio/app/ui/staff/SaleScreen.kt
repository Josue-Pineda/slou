package mx.com.sloustudio.app.ui.staff

import androidx.compose.animation.AnimatedContent
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.composables.icons.lucide.CircleMinus
import com.composables.icons.lucide.CirclePlus
import com.composables.icons.lucide.Lucide
import mx.com.sloustudio.app.data.Money
import mx.com.sloustudio.app.data.Product
import mx.com.sloustudio.app.ui.components.Panel
import mx.com.sloustudio.app.ui.components.PillSwitch
import mx.com.sloustudio.app.ui.components.PrimaryButton
import mx.com.sloustudio.app.ui.components.SectionTitle
import mx.com.sloustudio.app.ui.components.SkeletonList
import mx.com.sloustudio.app.ui.components.Tag
import mx.com.sloustudio.app.ui.theme.Slou

// NewSaleView / ProductLine in ios/SLOU/StaffViews.swift.
@Composable
fun SaleScreen(sale: SaleState) {
    var searching by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(Unit) { if (!sale.loaded) sale.load() }
    if (searching) {
        ClientPicker(onClose = { searching = false }, onPick = { sale.pick(it); searching = false })
        return
    }
    val sections = sale.products.groupBy { it.group ?: when (it.category) {
        "merch" -> "Tienda"
        "other" -> "Otros"
        else -> it.category.replaceFirstChar(Char::titlecase)
    } }.toSortedMap()
    PullToRefreshBox(isRefreshing = sale.loading, onRefresh = { sale.load() }) {
        LazyColumn(
            Modifier.fillMaxSize().padding(horizontal = 16.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            item { SectionTitle("Nueva venta") }
            sale.receipt?.let { receipt -> item { Panel { Text(receipt, color = Slou.ok) } } }
            item {
                Panel {
                    Tag("Clienta")
                    val member = sale.member
                    if (member != null) Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(member.displayName, Modifier.weight(1f), style = MaterialTheme.typography.titleMedium, color = Slou.ink)
                        TextButton(onClick = { sale.pick(null) }, enabled = !sale.busy) { Text("Quitar", color = Slou.ink) }
                    } else {
                        Text("Venta en Front Desk, sin clienta.", color = Slou.muted)
                        TextButton(onClick = { searching = true }, enabled = !sale.busy) { Text("Buscar a la clienta", color = Slou.ink) }
                    }
                }
            }
            sale.loadError?.let { message -> item {
                Panel {
                    Text(message, color = Slou.danger)
                    PrimaryButton("Reintentar", onClick = { sale.load() }, enabled = !sale.loading && !sale.busy)
                }
            } }
            if (!sale.loaded && sale.loading) item { SkeletonList() }
            if (sale.loaded && sale.products.isEmpty()) item { Panel { Text("No hay productos a la venta.", color = Slou.muted) } }
            sections.forEach { (name, products) ->
                item(key = "group:$name") { SectionTitle(name) }
                items(products.sortedBy { it.name }, key = { "product:${it.id}" }) { product ->
                    Panel { ProductLine(product, sale.cart[product.id] ?: 0, !sale.busy) { sale.quantity(product, it) } }
                }
            }
            item {
                Panel {
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                        Text("Total", style = MaterialTheme.typography.titleMedium, color = Slou.ink)
                        AnimatedContent(sale.total, label = "total") { total -> Text(Money.mxn(total), style = MaterialTheme.typography.titleLarge, color = Slou.ink) }
                    }
                    if (sale.total > 0) PillSwitch(sale.payment, listOf("card" to "Tarjeta", "cash" to "Efectivo"), onSelect = sale::pay)
                    PrimaryButton(
                        if (sale.busy) "Cobrando…" else "Cobrar ${Money.mxn(sale.total)}",
                        onClick = { sale.charge() }, enabled = !sale.busy && !sale.loading && sale.cart.isNotEmpty(),
                    )
                }
            }
            sale.error?.let { message -> item { Panel { Text(message, color = Slou.danger) } } }
            item { Column(Modifier.padding(bottom = 8.dp)) {} }
        }
    }
}

@Composable
private fun ProductLine(product: Product, qty: Int, enabled: Boolean, onQuantity: (Int) -> Unit) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(product.name, color = Slou.ink)
            Text(buildString {
                append(Money.mxn(product.priceCents))
                if (product.trackStock && product.stock != null) append(" · ${product.stock} en existencia")
            }, style = MaterialTheme.typography.bodySmall, color = Slou.muted)
        }
        if (qty > 0) {
            IconButton(onClick = { onQuantity(qty - 1) }, enabled = enabled) { Icon(Lucide.CircleMinus, "Quitar ${product.name}", tint = Slou.ink) }
            AnimatedContent(qty, label = "quantity") { Text("$it", style = MaterialTheme.typography.titleMedium, color = Slou.ink) }
        }
        val canAdd = enabled && (!product.trackStock || (product.stock ?: 0) > qty)
        IconButton(onClick = { onQuantity(qty + 1) }, enabled = canAdd) {
            Icon(Lucide.CirclePlus, "Agregar ${product.name}", tint = if (canAdd) Slou.ink else Slou.muted)
        }
    }
}
