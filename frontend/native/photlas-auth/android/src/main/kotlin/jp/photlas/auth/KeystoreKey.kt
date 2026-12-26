package jp.photlas.auth

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.security.KeyStore
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey

/**
 * 端末の安全な場所（Android Keystore）に置く鍵。
 *
 * 鍵は外に取り出せないので、暗号化したファイルを写されても、ほかの端末では読まれない。
 */
class KeystoreKey(private val alias: String) {
    /** まだ作っていなければ null */
    fun load(): SecretKey? = openKeyStore().getKey(alias, null) as? SecretKey

    /** 前の鍵があれば、置き換える */
    fun create(): SecretKey {
        val purposes = KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
        val parameters = KeyGenParameterSpec.Builder(alias, purposes)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(KEY_BITS)
            .build()
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, PROVIDER).apply { init(parameters) }.generateKey()
    }

    fun delete() = openKeyStore().deleteEntry(alias)

    private fun openKeyStore(): KeyStore = KeyStore.getInstance(PROVIDER).apply { load(null) }

    private companion object {
        const val PROVIDER = "AndroidKeyStore"
        const val KEY_BITS = 256
    }
}
