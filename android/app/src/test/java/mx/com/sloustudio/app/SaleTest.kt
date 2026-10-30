package mx.com.sloustudio.app

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.runBlocking
import mx.com.sloustudio.app.data.Api
import mx.com.sloustudio.app.data.ApiError
import mx.com.sloustudio.app.data.LoyaltyCard
import mx.com.sloustudio.app.data.Member
import mx.com.sloustudio.app.data.Product
import mx.com.sloustudio.app.data.SaleRecord
import mx.com.sloustudio.app.data.SaleResult
import mx.com.sloustudio.app.ui.staff.SaleBody
import mx.com.sloustudio.app.ui.staff.SaleState
import org.junit.Assert.*
import org.junit.Test

class SaleTest {
    private val product = Product("socks", "Calcetines", "merch", priceCents = 15000, earnsStamp = false, trackStock = true, active = true, stock = 2)
    private val member = Member("user", "public-user", "Ana López", card = LoyaltyCard(0, 0, 0, 8))
    private fun result(body: SaleBody, method: String = body.paymentMethod ?: "free", cents: Int = 15000) =
        SaleResult(SaleRecord(body.saleId, method, cents, emptyList()), if (body.customerPublicId != null) member else null)

    @Test fun cashSaleUsesPublicIdAndServerReceipt() = runBlocking {
        var request: SaleBody? = null
        val state = SaleState(this, { listOf(product) }, { request = it; result(it, cents = 14000) })
        state.load().join()
        state.pick(member); state.pay("cash"); state.quantity(product, 1)
        state.charge().join()
        assertEquals("public-user", request?.customerPublicId)
        assertEquals("cash", request?.paymentMethod)
        assertEquals(listOf(SaleBody.Item("socks", 1)), request?.items)
        assertEquals("Venta registrada: $140 · Efectivo.", state.receipt)
        assertTrue(state.receipt.orEmpty().endsWith("Efectivo."))
        assertTrue(state.cart.isEmpty())
        assertEquals(member, state.member)
        val wire = Api.json.encodeToString(request!!)
        assertTrue(wire.contains("\"customerPublicId\":\"public-user\""))
        assertFalse(wire.contains("totalCents"))
    }

    @Test fun failedChargeKeepsCartAndIdUntilSuccess() = runBlocking {
        val requests = mutableListOf<SaleBody>()
        val state = SaleState(this, { listOf(product) }, {
            requests += it
            if (requests.size == 1) throw ApiError(0, "offline")
            result(it)
        })
        state.load().join(); state.quantity(product, 1)
        state.charge().join()
        assertEquals(1, state.cart[product.id])
        assertNotNull(state.error)
        assertFalse(state.busy)
        state.charge().join()
        assertEquals(requests[0], requests[1])
        assertNull(requests[1].customerPublicId)
        assertEquals("card", requests[1].paymentMethod)
        assertNull(state.error)
        state.quantity(product, 1); state.charge().join()
        assertNotEquals(requests[1].saleId, requests[2].saleId)
    }

    @Test fun serverRejectionAllowsChoosingClientAndRetrying() = runBlocking {
        val state = SaleState(this, { listOf(product) }, {
            if (it.customerPublicId == null) throw ApiError(400, "package_needs_customer")
            result(it)
        })
        state.load().join(); state.quantity(product, 1); state.charge().join()
        assertEquals(ApiError(400, "package_needs_customer").message, state.error)
        state.pick(member); state.charge().join()
        assertNull(state.error)
        assertNotNull(state.receipt)
    }

    @Test fun freeProductOmitsPaymentAndUsesFreeReceipt() = runBlocking {
        val free = product.copy(priceCents = 0, trackStock = false)
        var request: SaleBody? = null
        val state = SaleState(this, { listOf(free) }, { request = it; result(it, cents = 0) })
        state.load().join(); state.quantity(free, 1); state.charge().join()
        assertNull(request?.paymentMethod)
        assertFalse(Api.json.encodeToString(request!!).contains("paymentMethod"))
        assertTrue(state.receipt.orEmpty().endsWith("Gratis."))
    }

    @Test fun doubleTapAndEditsDuringChargeDoNotChangeRequest() = runBlocking {
        val entered = CompletableDeferred<Unit>()
        val release = CompletableDeferred<Unit>()
        var calls = 0
        val state = SaleState(this, { listOf(product) }, {
            calls++; entered.complete(Unit); release.await(); result(it)
        })
        state.load().join(); state.quantity(product, 1)
        val charge = state.charge()
        entered.await()
        state.charge().join(); state.quantity(product, 2); state.pick(member); state.pay("cash")
        assertEquals(1, calls)
        assertEquals(1, state.cart[product.id])
        assertNull(state.member)
        assertEquals("card", state.payment)
        release.complete(Unit); charge.join()
    }

    @Test fun stockRefreshFailureDoesNotTurnSavedSaleIntoFailure() = runBlocking {
        var loads = 0
        val state = SaleState(this, {
            if (++loads > 1) throw ApiError(0, "offline")
            listOf(product)
        }, { result(it) })
        state.load().join(); state.quantity(product, 1); state.charge().join()
        assertNotNull(state.receipt)
        assertTrue(state.cart.isEmpty())
        assertNull(state.error)
        assertNotNull(state.loadError)
        assertFalse(state.busy)
    }

    @Test fun quantitiesRespectStockAndEmptyCartDoesNotCharge() = runBlocking {
        var calls = 0
        val state = SaleState(this, { listOf(product) }, { calls++; result(it) })
        state.load().join()
        state.quantity(product, 2)
        state.quantity(product, 3)
        assertEquals(2, state.cart[product.id])
        assertEquals(30000, state.total)
        state.quantity(product, 0)
        state.charge().join()
        assertTrue(state.cart.isEmpty())
        assertEquals(0, calls)
    }
}
