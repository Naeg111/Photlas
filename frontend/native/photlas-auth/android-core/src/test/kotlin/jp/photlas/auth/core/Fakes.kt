package jp.photlas.auth.core

import java.io.IOException
import java.security.ProviderException
import java.time.Duration
import java.time.Instant
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import kotlinx.coroutines.CompletableDeferred
import kotlinx.serialization.json.Json

fun jsonResponse(status: Int, body: String, retryAfter: String? = null) = HttpResponse(status, body, retryAfter)

fun HttpRequest.sentJson(): Map<String, String> = Json.decodeFromString(body)

/** サーバーの代わり。用意した答えを順に返し、送られた内容を覚えておく。答えがなければ、電波がないときと同じになる */
class FakeServer : HttpSender {
    val requests = mutableListOf<HttpRequest>()
    private val answers = ArrayDeque<HttpResponse?>()
    private var gate: CompletableDeferred<Unit>? = null

    /** null は、答えが届かないこと */
    fun prepare(vararg answers: HttpResponse?) {
        this.answers.clear()
        this.answers.addAll(answers)
    }

    /** 次の1回の通信だけ、[release] を呼ぶまで答えを返さない。そのあとの通信には、すぐ答える */
    fun holdNext() {
        gate = CompletableDeferred()
        isHolding = true
    }

    fun release() {
        gate?.complete(Unit)
    }

    private var isHolding = false

    override suspend fun send(request: HttpRequest): HttpResponse {
        requests += request
        val answer = answers.removeFirstOrNull()
        if (isHolding) {
            isHolding = false
            gate?.await()
        }
        return answer ?: throw IOException("no network")
    }
}

/** 端末の保管場所の代わり */
class FakeStore<T>(var current: T? = null) : SecureStore<T> {
    enum class Operation { LOAD, SAVE, CLEAR }

    private var brokenOperations = emptySet<Operation>()

    /** 指定した操作だけを失敗させる */
    fun breakDown(vararg operations: Operation) {
        brokenOperations = operations.toSet()
    }

    fun repair() = breakDown()

    override fun load(): T? = perform(Operation.LOAD) { current }

    override fun save(value: T) = perform(Operation.SAVE) { current = value }

    override fun clear() = perform(Operation.CLEAR) { current = null }

    private fun <R> perform(operation: Operation, work: () -> R): R {
        if (operation in brokenOperations) throw StoreException("broken for test")
        return work()
    }
}

/** 端末の安全な鍵の置き場所の代わり */
class FakeKeyVault : KeyVault {
    private var key: SecretKey? = null
    var isBroken = false
    val hasKey: Boolean get() = key != null

    override fun getOrCreateKey(): SecretKey {
        if (isBroken) throw ProviderException("Keystore operation failed")
        return key ?: KeyGenerator.getInstance("AES").apply { init(256) }.generateKey().also { key = it }
    }

    override fun deleteKey() {
        key = null
    }
}

class FakeInstallMarker(override var hasMark: Boolean) : InstallMarker {
    override fun mark() {
        hasMark = true
    }

    override fun unmark() {
        hasMark = false
    }
}

/** OS のログイン画面の代わり。用意した結果を返し、開いた URL を覚えておく */
class FakeLoginPage : LoginPage {
    val openedUrls = mutableListOf<String>()
    val callbacks = mutableListOf<LoginCallback>()
    private var result: LoginPageResult = LoginPageResult.Cancelled
    private var beforeReturning: suspend () -> Unit = {}

    fun prepare(result: LoginPageResult, beforeReturning: suspend () -> Unit = {}) {
        this.result = result
        this.beforeReturning = beforeReturning
    }

    override suspend fun present(url: String, callback: LoginCallback): LoginPageResult {
        openedUrls += url
        callbacks += callback
        // 中からもう一度ログインを始めるテストで、くり返しが止まらなくなるのを防ぐ
        val work = beforeReturning
        beforeReturning = {}
        work()
        return result
    }
}

class FakeClock {
    var now: Instant = Instant.ofEpochSecond(1_800_000_000)
        private set

    fun advanceBy(duration: Duration) {
        now += duration
    }
}
