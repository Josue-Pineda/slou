package mx.com.sloustudio.app.ui.staff

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import mx.com.sloustudio.app.data.Api
import mx.com.sloustudio.app.data.ApiError
import mx.com.sloustudio.app.data.Member
import mx.com.sloustudio.app.data.Money
import mx.com.sloustudio.app.data.Product
import mx.com.sloustudio.app.data.ProductList
import mx.com.sloustudio.app.data.SaleResult
import java.util.UUID

@Serializable
data class SaleBody(
    val saleId: String,
    val customerPublicId: String?,
    val items: List<Item>,
    val paymentMethod: String?,
) {
    @Serializable data class Item(val productId: String, val qty: Int)
}

// Owned by the signed-in model: changing tabs or rotating must not abandon a
// pending charge or its idempotency key. Only the server records and prices sales.
class SaleState(
    private val scope: CoroutineScope,
    private val fetchProducts: suspend () -> List<Product> = { Api.get<ProductList>("/staff/products").products },
    private val postSale: suspend (SaleBody) -> SaleResult = { Api.postFor<SaleResult, SaleBody>("/staff/sales", it) },
) {
    var products by mutableStateOf<List<Product>>(emptyList()); private set
    var loaded by mutableStateOf(false); private set
    var loading by mutableStateOf(false); private set
    var cart by mutableStateOf<Map<String, Int>>(emptyMap()); private set
    var member by mutableStateOf<Member?>(null); private set
    var payment by mutableStateOf("card"); private set
    var busy by mutableStateOf(false); private set
    var receipt by mutableStateOf<String?>(null); private set
    var error by mutableStateOf<String?>(null); private set
    var loadError by mutableStateOf<String?>(null); private set
    private var saleId = UUID.randomUUID().toString()

    val total get() = products.sumOf { it.priceCents * (cart[it.id] ?: 0) }

    fun pick(member: Member?) { if (!busy) this.member = member }
    fun pay(method: String) { if (!busy) payment = method }
    fun quantity(product: Product, qty: Int) {
        if (busy || qty < 0) return
        if (qty > (cart[product.id] ?: 0) && product.trackStock && qty > (product.stock ?: 0)) return
        cart = if (qty == 0) cart - product.id else cart + (product.id to qty)
    }

    fun load() = scope.launch { if (!busy) refreshProducts() }

    private suspend fun refreshProducts() {
        if (loading) return
        loading = true; loadError = null
        try {
            products = fetchProducts()
            loaded = true
        } catch (e: ApiError) { loadError = e.message }
        finally { loading = false }
    }

    fun charge() = scope.launch {
        if (busy || cart.isEmpty()) return@launch
        busy = true; error = null; receipt = null
        try {
            val result = postSale(SaleBody(saleId, member?.publicId, cart.map { SaleBody.Item(it.key, it.value) }, if (total > 0) payment else null))
            val method = mapOf("card" to "Tarjeta", "cash" to "Efectivo", "free" to "Gratis")[result.sale.paymentMethod] ?: result.sale.paymentMethod
            receipt = "Venta registrada: ${Money.mxn(result.sale.totalCents)} · $method."
            member = result.member ?: member
            cart = emptyMap()
            // Keep this key on failure: the server may have saved the sale before
            // the connection dropped. A retry returns that sale without charging twice.
            saleId = UUID.randomUUID().toString()
            refreshProducts()
        } catch (e: ApiError) { error = e.message }
        finally { busy = false }
    }
}
