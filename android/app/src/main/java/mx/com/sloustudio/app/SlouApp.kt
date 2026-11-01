package mx.com.sloustudio.app

import android.app.Application
import mx.com.sloustudio.app.data.Api
import mx.com.sloustudio.app.data.SessionCookies

class SlouApp : Application() {
    override fun onCreate() {
        super.onCreate()
        Api.init(SessionCookies(this))
        mx.com.sloustudio.app.platform.Reminders.init(this)
    }
}
