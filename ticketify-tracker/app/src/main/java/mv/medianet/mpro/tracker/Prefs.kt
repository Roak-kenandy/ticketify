package mv.medianet.mpro.tracker

import android.content.Context

/** Server URL and device id. The device id is the credential the API already trusts. */
class Prefs(context: Context) {
    private val store = context.applicationContext.getSharedPreferences("mpro", Context.MODE_PRIVATE)

    var serverUrl: String
        get() = store.getString(KEY_SERVER, "").orEmpty().trim()
        set(value) {
            store.edit().putString(KEY_SERVER, value.trim()).commit()
        }

    var deviceId: String
        get() = store.getString(KEY_DEVICE, "").orEmpty().trim()
        set(value) {
            store.edit().putString(KEY_DEVICE, value.trim()).commit()
        }

    /** True only while we intend to be sharing. Cleared after a stop the server accepted, or a 404. */
    var enabled: Boolean
        get() = store.getBoolean(KEY_ENABLED, false)
        set(value) {
            store.edit().putBoolean(KEY_ENABLED, value).commit()
        }

    fun validServer(): Boolean = serverUrl.startsWith("http://") || serverUrl.startsWith("https://")

    fun validDevice(): Boolean = DEVICE.matches(deviceId)

    companion object {
        private const val KEY_SERVER = "server"
        private const val KEY_DEVICE = "device"
        private const val KEY_ENABLED = "enabled"
        private val DEVICE = Regex("^[A-Za-z0-9._-]{4,64}$")
    }
}
