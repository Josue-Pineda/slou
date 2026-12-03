package mx.com.sloustudio.app.data

import kotlinx.serialization.Serializable

@Serializable
data class KioskInfo(val studioName: String, val today: String)

@Serializable
data class KioskResults(val bookings: List<Booking>) {
    @Serializable
    data class Booking(val id: String, val name: String, val time: String, val className: String, val teacher: String, val status: String)
}

@Serializable
data class KioskRoster(val date: String, val current: Klass? = null, val next: Upcoming? = null, val bookings: List<Booking>) {
    @Serializable
    data class Klass(val time: String, val name: String, val teacher: String)

    @Serializable
    data class Upcoming(val time: String, val opensAt: String)

    @Serializable
    data class Booking(val id: String, val name: String, val status: String, val milestoneTag: String? = null)
}
