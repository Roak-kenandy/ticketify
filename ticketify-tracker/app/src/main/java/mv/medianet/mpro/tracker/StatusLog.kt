package mv.medianet.mpro.tracker

import android.content.Context
import android.content.Intent
import android.util.Log
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** On-device status for mPro Location Tracker. Coordinates are not written here. */
object StatusLog {
    const val ACTION = "mv.medianet.mpro.tracker.STATUS"
    private const val MAX_LINES = 60

    fun append(context: Context, line: String) {
        val stamp = SimpleDateFormat("HH:mm:ss", Locale.US).format(Date())
        val text = "$stamp $line"
        Log.i(TAG, text)
        val file = File(context.applicationContext.filesDir, "status.log")
        synchronized(this) {
            file.appendText(text + "\n")
            val lines = file.readLines()
            if (lines.size > MAX_LINES + 20) {
                file.writeText(lines.takeLast(MAX_LINES).joinToString("\n") + "\n")
            }
        }
        context.applicationContext.sendBroadcast(
            Intent(ACTION).setPackage(context.packageName),
        )
    }

    fun read(context: Context): String {
        val file = File(context.applicationContext.filesDir, "status.log")
        if (!file.exists()) {
            return ""
        }
        return synchronized(this) { file.readText() }.trim()
    }

    private const val TAG = "MproTracker"
}
