package mv.medianet.mpro.tracker

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import androidx.core.content.ContextCompat

/**
 * If Android ends the process while the phone has no connection, this job is still
 * queued. It starts tracking again once Wi-Fi or mobile data exists.
 */
class ResumeTrackerJob : JobService() {
    override fun onStartJob(params: JobParameters?): Boolean {
        val prefs = Prefs(this)
        if (prefs.enabled && prefs.validServer() && prefs.validDevice()) {
            val intent = Intent(this, TrackerService::class.java).setAction(TrackerService.ACTION_START)
            try {
                ContextCompat.startForegroundService(this, intent)
            } catch (err: Exception) {
                StatusLog.append(this, "Could not resume tracking when the network returned: ${err.message}")
            }
        } else {
            cancel(this)
            return false
        }
        schedule(this)
        return false
    }

    override fun onStopJob(params: JobParameters?): Boolean = false

    companion object {
        private const val JOB_ID = 41
        private const val WATCH_MS = 2 * 60 * 1000L

        fun schedule(context: Context) {
            val job = JobInfo.Builder(JOB_ID, ComponentName(context, ResumeTrackerJob::class.java))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setMinimumLatency(WATCH_MS)
                .build()
            context.getSystemService(JobScheduler::class.java).schedule(job)
        }

        fun cancel(context: Context) {
            context.getSystemService(JobScheduler::class.java).cancel(JOB_ID)
        }
    }
}
