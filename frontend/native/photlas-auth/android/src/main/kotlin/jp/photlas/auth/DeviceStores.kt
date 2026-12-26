package jp.photlas.auth

import android.content.Context
import androidx.core.content.edit
import java.io.File
import javax.crypto.SecretKey
import jp.photlas.auth.core.EncryptedFileStore
import jp.photlas.auth.core.InstallMarker
import jp.photlas.auth.core.KeyVault
import jp.photlas.auth.core.PendingLogin
import jp.photlas.auth.core.StoredSession
import kotlinx.serialization.KSerializer

// 前の版が保存したログインを読めなくなるので、名前を変えない
private const val SESSION_NAME = "session"
private const val PENDING_LOGIN_NAME = "pendingLogin"

/** ログインの情報の保管場所 */
internal fun createSessionStore(context: Context) = createStore(context, SESSION_NAME, StoredSession.serializer())

/** 途中のログインの保管場所 */
internal fun createPendingLoginStore(context: Context) =
    createStore(context, PENDING_LOGIN_NAME, PendingLogin.serializer())

/** ファイルは、バックアップされない場所に置く */
private fun <T : Any> createStore(context: Context, name: String, serializer: KSerializer<T>) = EncryptedFileStore(
    file = File(context.noBackupFilesDir, "photlas-auth/$name"),
    serializer = serializer,
    keys = KeystoreKeyVault(alias = "jp.photlas.auth.$name"),
)

private class KeystoreKeyVault(alias: String) : KeyVault {
    private val key = KeystoreKey(alias)

    override fun getOrCreateKey(): SecretKey = key.load() ?: key.create()

    override fun deleteKey() = key.delete()
}

/** アプリを消すと一緒に消える場所（SharedPreferences）に、起動したことの目印を置く */
internal class PreferencesInstallMarker(context: Context) : InstallMarker {
    private val preferences = context.getSharedPreferences("photlas-auth", Context.MODE_PRIVATE)

    override val hasMark: Boolean get() = preferences.getBoolean(KEY, false)

    // すぐ書き込む（commit）。直後にアプリが閉じられても、消し損ねたログインを次の起動で消せるようにするため
    override fun mark() = preferences.edit(commit = true) { putBoolean(KEY, true) }

    override fun unmark() = preferences.edit(commit = true) { remove(KEY) }

    private companion object {
        const val KEY = "photlas.hasLaunched"
    }
}
