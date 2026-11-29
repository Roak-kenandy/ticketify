package mv.medianet.mpro.tracker

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.BatteryManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import java.util.concurrent.Executor
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Foreground location service. A stop is posted before the service exits.
 * A failed stop leaves the service running, so dispatch is not told a lie.
 * Process death and force-stop still cannot send that post; the server keeps the 15 minute window for those.
 */
class TrackerService : Service() {
    private val main = Handler(Looper.getMainLooper())
    private val io: ExecutorService = Executors.newSingleThreadExecutor()
    private val stopping = AtomicBoolean(false)
    private var listener: LocationListener? = null
    private var wakeLock: PowerManager.WakeLock? = null
    private var lastLocation: Location? = null
    private var lastPostElapsed = 0L

    /** LocationManager does not deliver again while the phone is still, so this asks on a fixed cadence. */
    private val tick = object : Runnable {
        override fun run() {
            if (!stopping.get()) {
                pullLocation()
            }
            main.postDelayed(this, INTERVAL_MS)
        }
    }

    private val mainExecutor = Executor { command -> main.post(command) }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val stoppingNow = intent?.action == ACTION_STOP
        promote(if (stoppingNow) "Telling dispatch tracking is off" else "Sharing location")
        when {
            stoppingNow -> requestStop()
            intent?.action == ACTION_START || Prefs(this).enabled -> begin()
            else -> finish()
        }
        return START_STICKY
    }

    override fun onDestroy() {
        main.removeCallbacks(tick)
        removeUpdates()
        wakeLock?.let { if (it.isHeld) it.release() }
        io.shutdownNow()
        super.onDestroy()
    }

    private fun begin() {
        if (stopping.get()) {
            return
        }
        val prefs = Prefs(this)
        if (!prefs.validServer() || !prefs.validDevice()) {
            StatusLog.append(this, "Not started. Server URL or device identifier is missing or invalid.")
            prefs.enabled = false
            finish()
            return
        }
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            StatusLog.append(this, "Not started. Location permission is not granted.")
            prefs.enabled = false
            finish()
            return
        }
        prefs.enabled = true
        acquireWakeLock()
        requestUpdates()
        main.removeCallbacks(tick)
        main.post(tick)
        StatusLog.append(this, "Tracking on. A point is sent about every 15 seconds.")
        promote("Sharing location")
    }

    private fun requestStop() {
        if (!stopping.compareAndSet(false, true)) {
            return
        }
        val prefs = Prefs(this)
        if (!prefs.validServer() || !prefs.validDevice()) {
            StatusLog.append(this, "Stopped locally. Nothing was sent because the server URL or device id is not set.")
            prefs.enabled = false
            finish()
            return
        }
        val fields = fields(lastLocation, event = "stopped")
        try {
            io.execute {
                val result = Poster.post(prefs.serverUrl, fields)
                main.post {
                    when {
                        result.error != null -> {
                            stopping.set(false)
                            Prefs(this).enabled = true
                            StatusLog.append(this, "Stop failed (${result.error}). Tracking stays on.")
                            promote("Sharing location — stop did not reach dispatch")
                        }
                        result.code == 200 -> {
                            Prefs(this).enabled = false
                            StatusLog.append(this, "Stop accepted. Dispatch marked location off.")
                            finish()
                        }
                        result.code == 404 -> {
                            Prefs(this).enabled = false
                            StatusLog.append(this, "Device id is not registered. Stopped locally. Dispatch has no such device.")
                            finish()
                        }
                        else -> {
                            stopping.set(false)
                            Prefs(this).enabled = true
                            StatusLog.append(this, "Stop failed (HTTP ${result.code}). Tracking stays on.")
                            promote("Sharing location — stop did not reach dispatch")
                        }
                    }
                }
            }
        } catch (_: RejectedExecutionException) {
            stopping.set(false)
            StatusLog.append(this, "Stop failed because the tracker was already closing. Tracking stays on.")
        }
    }

    private fun submitFix(location: Location) {
        if (stopping.get()) {
            return
        }
        val now = SystemClock.elapsedRealtime()
        if (now - lastPostElapsed < MIN_GAP_MS) {
            return
        }
        lastPostElapsed = now
        lastLocation = location
        val prefs = Prefs(this)
        val payload = fields(location, event = null)
        try {
            io.execute {
                val result = Poster.post(prefs.serverUrl, payload)
                main.post { onFixResult(location, payload, result) }
            }
        } catch (_: RejectedExecutionException) {
            lastPostElapsed = 0L
        }
    }

    private fun onFixResult(location: Location, payload: Map<String, String>, result: PostResult) {
        if (stopping.get()) {
            return
        }
        val moving = payload["is_moving"] ?: "unknown"
        val summary = "acc=${location.accuracy.toInt()}m batt=${payload["batt"] ?: "?"} charge=${payload["charge"] ?: "?"} moving=$moving"
        when {
            result.error != null -> {
                lastPostElapsed = 0L
                StatusLog.append(this, "Upload failed ($summary): ${result.error}")
            }
            result.code == 200 -> {
                StatusLog.append(this, "Location accepted $summary http=200")
                promote("Sharing location")
                acquireWakeLock()
            }
            result.code == 404 -> {
                Prefs(this).enabled = false
                StatusLog.append(this, "Device id is not registered. Tracking stopped. http=404")
                finish()
            }
            else -> {
                lastPostElapsed = 0L
                StatusLog.append(this, "Upload failed $summary http=${result.code}")
            }
        }
    }

    private fun fields(location: Location?, event: String?): Map<String, String> {
        val map = linkedMapOf("id" to Prefs(this).deviceId)
        if (event != null) {
            map["event"] = event
        }
        if (location != null) {
            map["lat"] = location.latitude.toString()
            map["lon"] = location.longitude.toString()
            map["timestamp"] = (location.time / 1000L).toString()
            map["accuracy"] = location.accuracy.toString()
            val moving = location.hasSpeed() && location.speed > MOVING_SPEED_MPS
            map["is_moving"] = moving.toString()
            map["mock"] = isMock(location).toString()
        }
        val battery = registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
        if (battery != null) {
            val level = battery.getIntExtra(BatteryManager.EXTRA_LEVEL, -1)
            val scale = battery.getIntExtra(BatteryManager.EXTRA_SCALE, -1)
            if (level >= 0 && scale > 0) {
                map["batt"] = ((level * 100) / scale).toString()
            }
            val status = battery.getIntExtra(BatteryManager.EXTRA_STATUS, -1)
            val charging = status == BatteryManager.BATTERY_STATUS_CHARGING || status == BatteryManager.BATTERY_STATUS_FULL
            map["charge"] = charging.toString()
        }
        return map
    }

    private fun requestUpdates() {
        if (listener != null) {
            return
        }
        val manager = getSystemService(LocationManager::class.java)
        val callback = LocationListener { location ->
            lastLocation = location
            submitFix(location)
        }
        listener = callback
        val fused = Build.VERSION.SDK_INT >= 31 && manager.allProviders.contains(LocationManager.FUSED_PROVIDER)
        try {
            if (fused) {
                manager.requestLocationUpdates(LocationManager.FUSED_PROVIDER, INTERVAL_MS, 0f, callback, main.looper)
            } else {
                if (manager.allProviders.contains(LocationManager.GPS_PROVIDER)) {
                    manager.requestLocationUpdates(LocationManager.GPS_PROVIDER, INTERVAL_MS, 0f, callback, main.looper)
                }
                if (manager.allProviders.contains(LocationManager.NETWORK_PROVIDER)) {
                    manager.requestLocationUpdates(LocationManager.NETWORK_PROVIDER, INTERVAL_MS, 0f, callback, main.looper)
                }
            }
            val last = listOfNotNull(
                if (fused) manager.getLastKnownLocation(LocationManager.FUSED_PROVIDER) else null,
                manager.getLastKnownLocation(LocationManager.GPS_PROVIDER),
                manager.getLastKnownLocation(LocationManager.NETWORK_PROVIDER),
            ).maxByOrNull { it.time }
            if (last != null) {
                lastLocation = last
                submitFix(last)
            }
        } catch (err: SecurityException) {
            StatusLog.append(this, "Location updates were refused: ${err.message}")
            Prefs(this).enabled = false
            finish()
        }
    }

    private fun pullLocation() {
        val manager = getSystemService(LocationManager::class.java)
        val provider = provider(manager) ?: return
        if (Build.VERSION.SDK_INT < 30) {
            lastLocation?.let { submitFix(it) }
            return
        }
        try {
            manager.getCurrentLocation(provider, null, mainExecutor) { location ->
                val fix = location ?: lastLocation
                if (fix != null) {
                    submitFix(fix)
                }
            }
        } catch (err: SecurityException) {
            StatusLog.append(this, "Location updates were refused: ${err.message}")
            Prefs(this).enabled = false
            finish()
        }
    }

    private fun provider(manager: LocationManager): String? {
        val fused = Build.VERSION.SDK_INT >= 31 && manager.allProviders.contains(LocationManager.FUSED_PROVIDER)
        if (fused) {
            return LocationManager.FUSED_PROVIDER
        }
        if (manager.allProviders.contains(LocationManager.GPS_PROVIDER)) {
            return LocationManager.GPS_PROVIDER
        }
        if (manager.allProviders.contains(LocationManager.NETWORK_PROVIDER)) {
            return LocationManager.NETWORK_PROVIDER
        }
        return null
    }

    private fun removeUpdates() {
        val callback = listener ?: return
        listener = null
        getSystemService(LocationManager::class.java).removeUpdates(callback)
    }

    private fun acquireWakeLock() {
        val lock = wakeLock ?: (getSystemService(PowerManager::class.java).newWakeLock(
            PowerManager.PARTIAL_WAKE_LOCK,
            "mpro:tracker",
        ).also { it.setReferenceCounted(false); wakeLock = it })
        if (lock.isHeld) {
            lock.release()
        }
        lock.acquire(WAKE_MS)
    }

    private fun promote(text: String) {
        val notification = notification(text)
        if (Build.VERSION.SDK_INT >= 29) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION)
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    private fun notification(text: String): Notification {
        val manager = getSystemService(NotificationManager::class.java)
        if (manager.getNotificationChannel(CHANNEL_ID) == null) {
            val channel = NotificationChannel(CHANNEL_ID, getString(R.string.channel_name), NotificationManager.IMPORTANCE_LOW)
            channel.setShowBadge(false)
            manager.createNotificationChannel(channel)
        }
        val open = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val stop = PendingIntent.getService(
            this,
            1,
            Intent(this, TrackerService::class.java).setAction(ACTION_STOP),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat)
            .setContentTitle(getString(R.string.app_name))
            .setContentText(text)
            .setContentIntent(open)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .addAction(0, "Stop", stop)
            .build()
    }

    private fun finish() {
        main.removeCallbacks(tick)
        removeUpdates()
        wakeLock?.let { if (it.isHeld) it.release() }
        stopping.set(false)
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    private fun isMock(location: Location): Boolean {
        return if (Build.VERSION.SDK_INT >= 31) location.isMock else location.isFromMockProvider
    }

    companion object {
        const val ACTION_START = "mv.medianet.mpro.tracker.START"
        const val ACTION_STOP = "mv.medianet.mpro.tracker.STOP"
        private const val CHANNEL_ID = "sharing"
        private const val NOTIFICATION_ID = 41
        private const val INTERVAL_MS = 15_000L
        private const val MIN_GAP_MS = 12_000L
        private const val WAKE_MS = 12 * 60 * 60 * 1000L
        private const val MOVING_SPEED_MPS = 0.8f
    }
}
