package mv.medianet.mpro.tracker

import android.Manifest
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.widget.TextView
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import com.google.android.material.materialswitch.MaterialSwitch
import com.google.android.material.textfield.TextInputEditText

class MainActivity : AppCompatActivity() {
    private lateinit var serverInput: TextInputEditText
    private lateinit var deviceInput: TextInputEditText
    private lateinit var trackingSwitch: MaterialSwitch
    private lateinit var statusView: TextView
    private var updating = false

    private val statusReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            render()
        }
    }

    private val permissionRequest = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions(),
    ) { granted ->
        val fine = granted[Manifest.permission.ACCESS_FINE_LOCATION] == true
        if (fine && trackingSwitch.isChecked) {
            saveFields()
            startTracking()
        } else if (!fine) {
            StatusLog.append(this, "Location permission was denied. Tracking stays off.")
            updating = true
            trackingSwitch.isChecked = false
            updating = false
            Prefs(this).enabled = false
            render()
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)
        serverInput = findViewById(R.id.serverInput)
        deviceInput = findViewById(R.id.deviceInput)
        trackingSwitch = findViewById(R.id.trackingSwitch)
        statusView = findViewById(R.id.statusView)

        val prefs = Prefs(this)
        serverInput.setText(prefs.serverUrl)
        deviceInput.setText(prefs.deviceId)
        updating = true
        trackingSwitch.isChecked = prefs.enabled
        updating = false

        trackingSwitch.setOnCheckedChangeListener { _, checked ->
            if (updating) {
                return@setOnCheckedChangeListener
            }
            saveFields()
            if (checked) {
                if (hasFineLocation()) {
                    startTracking()
                } else {
                    askPermissions()
                }
            } else {
                stopTracking()
            }
        }
        render()
        handleCommand(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleCommand(intent)
    }

    override fun onStart() {
        super.onStart()
        ContextCompat.registerReceiver(
            this,
            statusReceiver,
            IntentFilter(StatusLog.ACTION),
            ContextCompat.RECEIVER_NOT_EXPORTED,
        )
        render()
        if (Prefs(this).enabled && hasFineLocation()) {
            startTracking()
        }
    }

    override fun onStop() {
        saveFields()
        unregisterReceiver(statusReceiver)
        super.onStop()
    }

    private fun handleCommand(intent: Intent?) {
        if (intent == null) {
            return
        }
        val server = intent.getStringExtra("server")
        val device = intent.getStringExtra("device")
        if (server != null) {
            serverInput.setText(server)
        }
        if (device != null) {
            deviceInput.setText(device)
        }
        if (server != null || device != null) {
            saveFields()
        }
        if (intent.hasExtra("tracking")) {
            val on = intent.getBooleanExtra("tracking", false)
            if (trackingSwitch.isChecked != on) {
                trackingSwitch.isChecked = on
            } else if (on) {
                saveFields()
                if (hasFineLocation()) startTracking() else askPermissions()
            } else {
                saveFields()
                stopTracking()
            }
        }
    }

    private fun saveFields() {
        val prefs = Prefs(this)
        prefs.serverUrl = serverInput.text?.toString().orEmpty()
        prefs.deviceId = deviceInput.text?.toString().orEmpty()
    }

    private fun startTracking() {
        val intent = Intent(this, TrackerService::class.java).setAction(TrackerService.ACTION_START)
        ContextCompat.startForegroundService(this, intent)
    }

    private fun stopTracking() {
        val intent = Intent(this, TrackerService::class.java).setAction(TrackerService.ACTION_STOP)
        ContextCompat.startForegroundService(this, intent)
    }

    private fun hasFineLocation(): Boolean {
        return ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
    }

    private fun askPermissions() {
        val needs = mutableListOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
        if (Build.VERSION.SDK_INT >= 33) {
            needs += Manifest.permission.POST_NOTIFICATIONS
        }
        permissionRequest.launch(needs.toTypedArray())
    }

    private fun render() {
        val enabled = Prefs(this).enabled
        if (trackingSwitch.isChecked != enabled) {
            updating = true
            trackingSwitch.isChecked = enabled
            updating = false
        }
        val log = StatusLog.read(this)
        statusView.text = if (log.isBlank()) "Idle." else log
    }
}
