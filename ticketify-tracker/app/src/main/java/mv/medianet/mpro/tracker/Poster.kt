package mv.medianet.mpro.tracker

import android.net.Network
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.util.concurrent.atomic.AtomicReference

data class PostResult(val code: Int, val body: String, val error: String?)

/** Form POST. A 301/302 is replayed as POST so an http-to-https hop does not drop the body. */
object Poster {
    private val active = AtomicReference<HttpURLConnection?>(null)
    /** Unblocks a call left hanging when the network disappears. */
    fun cancel() {
        active.getAndSet(null)?.disconnect()
    }

    fun post(url: String, fields: Map<String, String>, network: Network? = null, deadlineMs: Long = 8_000L): PostResult {
        val body = fields.entries.joinToString("&") { (key, value) ->
            URLEncoder.encode(key, Charsets.UTF_8.name()) + "=" + URLEncoder.encode(value, Charsets.UTF_8.name())
        }
        val outcome = AtomicReference<PostResult?>(null)
        val worker = Thread({
            outcome.set(
                try {
                    send(url, body, network, redirectsLeft = 2, deadlineMs)
                } catch (err: Exception) {
                    PostResult(0, "", err.message ?: err.javaClass.simpleName)
                },
            )
        }, "mpro-post")
        worker.isDaemon = true
        worker.start()
        worker.join(deadlineMs)
        if (worker.isAlive) {
            cancel()
            worker.join(1_000)
        }
        return outcome.get() ?: PostResult(0, "", "timed out")
    }

    private fun send(url: String, body: String, network: Network?, redirectsLeft: Int, deadlineMs: Long): PostResult {
        val conn = ((network?.openConnection(URL(url)) ?: URL(url).openConnection()) as HttpURLConnection).apply {
            instanceFollowRedirects = false
            requestMethod = "POST"
            doOutput = true
            connectTimeout = deadlineMs.toInt()
            readTimeout = deadlineMs.toInt()
            setRequestProperty("Content-Type", "application/x-www-form-urlencoded")
        }
        active.set(conn)
        try {
            conn.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
            val code = conn.responseCode
            if (code in listOf(301, 302, 307, 308) && redirectsLeft > 0) {
                val next = conn.getHeaderField("Location")
                conn.disconnect()
                if (next.isNullOrBlank()) {
                    return PostResult(code, "", "redirect without location")
                }
                return send(next, body, network, redirectsLeft - 1, deadlineMs)
            }
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val text = stream?.bufferedReader()?.use { it.readText() }.orEmpty()
            return PostResult(code, text, null)
        } finally {
            active.compareAndSet(conn, null)
            conn.disconnect()
        }
    }
}
