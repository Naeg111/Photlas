package jp.photlas.auth.core

import jp.photlas.auth.core.FakeStore.Operation
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** Spec#164: ほかの処理が、ログインしているかを確かめるときのテスト */
class LoginStateTest {
    private val saved = StoredSession(refreshToken = "refresh-1", accessToken = "access-1", userJson = "{}")

    private fun makeState(store: SecureStore<StoredSession>, hasMark: Boolean = true) =
        LoginState(store, FakeInstallMarker(hasMark))

    @Test
    fun isLoggedIn_savedLogin_returnsTrue() {
        assertTrue(makeState(FakeStore(saved)).isLoggedIn())
        assertFalse(makeState(FakeStore()).isLoggedIn())
    }

    @Test
    fun isLoggedIn_loginThatCouldNotBeErased_returnsFalse() {
        assertFalse(makeState(FakeStore(saved), hasMark = false).isLoggedIn())
    }

    @Test
    fun isLoggedIn_storeUnavailable_throws() {
        // 読めないだけなのに「ログインしていない」とみなすと、位置の記録を消してしまう
        val store = FakeStore(saved).apply { breakDown(Operation.LOAD) }

        assertFailsWith<StoreException> { makeState(store, hasMark = false).isLoggedIn() }
    }

    @Test
    fun loginEndHandlers_severalHandlers_runsAll() {
        // Given
        val handlers = LoginEndHandlers()
        val calls = mutableListOf<LoginEnd>()
        handlers.add { calls += it }
        handlers.add { calls += it }

        // When
        handlers.run(LoginEnd.EXPIRED)

        // Then
        assertEquals(listOf(LoginEnd.EXPIRED, LoginEnd.EXPIRED), calls)
    }

    @Test
    fun loginEndHandlers_handlerThrows_runsRestAndReturns() {
        // Given
        val handlers = LoginEndHandlers()
        val calls = mutableListOf<LoginEnd>()
        handlers.add { error("cannot erase") }
        handlers.add { calls += it }

        // When
        handlers.run(LoginEnd.BY_USER)

        // Then
        assertEquals(listOf(LoginEnd.BY_USER), calls)
    }
}
