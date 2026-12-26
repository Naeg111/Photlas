package jp.photlas.auth.core

import java.io.IOException
import java.util.concurrent.TimeUnit
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlin.time.Duration
import kotlinx.coroutines.suspendCancellableCoroutine
import okhttp3.Call
import okhttp3.Callback
import okhttp3.CookieJar
import okhttp3.HttpUrl
import okhttp3.MediaType
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.Response
import okio.BufferedSink

/** サーバーに送る内容。ログイン関係の API はすべて POST と JSON なので、それだけを扱う */
data class HttpRequest(val url: HttpUrl, val body: String, val timeout: Duration)

/**
 * サーバーの答え。画面側に渡すものだけを持つ。
 *
 * @property retryAfter 混雑（429）のときに、あと何秒待てばよいか（`Retry-After` ヘッダーの値）
 */
data class HttpResponse(val status: Int, val body: String, val retryAfter: String?)

/** 通信する部品。テストで差し替えられるように分けている */
interface HttpSender {
    /** 答えが届かなかったとき（電波なし・時間切れなど）は、[IOException] を投げる */
    suspend fun send(request: HttpRequest): HttpResponse
}

/** OkHttp で通信する */
class OkHttpSender : HttpSender {
    private val client = OkHttpClient.Builder()
        // 転送先に、パスワードや更新用トークンを送ってしまうのを防ぐ
        .followRedirects(false)
        .followSslRedirects(false)
        // 答えにはトークンが入っているので、キャッシュや Cookie を端末に残さない
        .cache(null)
        .cookieJar(CookieJar.NO_COOKIES)
        // 時間切れは、1回の通信全体（callTimeout）だけで決める
        .connectTimeout(0, TimeUnit.SECONDS)
        .readTimeout(0, TimeUnit.SECONDS)
        .writeTimeout(0, TimeUnit.SECONDS)
        .build()

    override suspend fun send(request: HttpRequest): HttpResponse {
        val call = client.newBuilder().callTimeout(request.timeout).build().newCall(
            Request.Builder().url(request.url).post(OneShotJsonBody(request.body)).build(),
        )
        return call.awaitResponse()
    }
}

/**
 * 一度送り始めたら、つながりが切れても送り直さない JSON の本文。
 *
 * 更新用トークンは使うたびに替わるので、同じものを2回送ると、2回目が「盗まれた」とみなされるおそれがある。
 */
private class OneShotJsonBody(text: String) : RequestBody() {
    private val content = text.encodeToByteArray()

    override fun contentType(): MediaType = JSON

    override fun contentLength(): Long = content.size.toLong()

    override fun isOneShot(): Boolean = true

    override fun writeTo(sink: BufferedSink) {
        sink.write(content)
    }

    private companion object {
        val JSON = "application/json".toMediaType()
    }
}

private suspend fun Call.awaitResponse(): HttpResponse = suspendCancellableCoroutine { continuation ->
    continuation.invokeOnCancellation { cancel() }
    enqueue(object : Callback {
        override fun onFailure(call: Call, e: IOException) = continuation.resumeWithException(e)

        override fun onResponse(call: Call, response: Response) {
            val result = runCatching { response.use { it.toHttpResponse() } }
            result.fold(continuation::resume, continuation::resumeWithException)
        }
    })
}

private fun Response.toHttpResponse() = HttpResponse(code, body.string(), header("Retry-After"))
