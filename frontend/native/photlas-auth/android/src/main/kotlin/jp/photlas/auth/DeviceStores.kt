package jp.photlas.auth

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import androidx.core.content.edit
import java.io.File
import java.security.KeyStore
import javax.crypto.KeyGenerator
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

/** 端末の安全な場所（Android Keystore）に鍵を作る。鍵は外に取り出せないので、ファイルを写されても読まれない */
private class KeystoreKeyVault(private val alias: String) : KeyVault {
    override fun getOrCreateKey(): SecretKey = openKeyStore().getKey(alias, null) as? SecretKey ?: createKey()

    override fun deleteKey() = openKeyStore().deleteEntry(alias)

    private fun createKey(): SecretKey {
        val purposes = KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
        val parameters = KeyGenParameterSpec.Builder(alias, purposes)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(KEY_BITS)
            .build()
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, PROVIDER).apply { init(parameters) }.generateKey()
    }

    private fun openKeyStore(): KeyStore = KeyStore.getInstance(PROVIDER).apply { load(null) }

    private companion object {
        const val PROVIDER = "AndroidKeyStore"
        const val KEY_BITS = 256
    }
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
