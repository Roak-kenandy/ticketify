package mv.medianet.mpro.tracker

import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

data class PostResult(val code: Int, val body: String, val error: String?)

/** Form POST. A 301/302 is replayed as POST so an http-to-https hop does not drop the body. */
object Poster {
    fun post(url: String, fields: Map<String, String>): PostResult {
        val body = fields.entries.joinToString("&") { (key, value) ->
            URLEncoder.encode(key, Charsets.UTF_8.name()) + "=" + URLEncoder.encode(value, Charsets.UTF_8.name())
        }
        return try {
            send(url, body, redirectsLeft = 2)
        } catch (err: Exception) {
            PostResult(0, "", err.message ?: err.javaClass.simpleName)
        }
    }

    private fun send(url: String, body: String, redirectsLeft: Int): PostResult {
        val conn = (URL(url).openConnection() as HttpURLConnection).apply {
            instanceFollowRedirects = false
            requestMethod = "POST"
            doOutput = true
            connectTimeout = 10_000
            readTimeout = 10_000
            setRequestProperty("Content-Type", "application/x-www-form-urlencoded")
        }
        conn.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
        val code = conn.responseCode
        if (code in listOf(301, 302, 307, 308) && redirectsLeft > 0) {
            val next = conn.getHeaderField("Location")
            conn.disconnect()
            if (next.isNullOrBlank()) {
                return PostResult(code, "", "redirect without location")
            }
            return send(next, body, redirectsLeft - 1)
        }
        val stream = if (code in 200..299) conn.inputStream else conn.errorStream
        val text = stream?.bufferedReader()?.use { it.readText() }.orEmpty()
        conn.disconnect()
        return PostResult(code, text, null)
    }
}
