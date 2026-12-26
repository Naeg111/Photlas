package jp.photlas.recording.core

import java.security.GeneralSecurityException
import java.security.ProviderException
import javax.crypto.AEADBadTagException
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import jp.photlas.recording.core.TrackStoreException.Reason
import kotlinx.serialization.KSerializer
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json

/**
 * 親の鍵（記録ごとの鍵を包む鍵）の置き場所。Android では Keystore。鍵そのものは、アプリからも取り出せない。
 *
 * 使えないときは、例外を投げてよい。
 */
interface ParentKeyVault {
    /** まだ作っていないか、もう使えなくなっていれば null。今だけ読めないときは、例外を投げる */
    fun load(): SecretKey?

    fun create(): SecretKey

    fun delete()
}

/**
 * 記録の中身を1件ずつ暗号化する（AES-GCM）。
 *
 * 暗号文は、暗号の始まりの値（IV）12バイトと、暗号化した中身。IV は毎回ちがう値を、暗号の仕組みに作らせる。
 */
internal class RecordCipher(private val key: SecretKey) {
    /** @param place どこに置く中身か。別の場所の暗号文と入れ替えられたら、読むときに気づけるようにする */
    fun seal(content: ByteArray, place: String): ByteArray = guarded {
        val cipher = Cipher.getInstance(TRANSFORMATION).apply {
            init(Cipher.ENCRYPT_MODE, key)
            updateAAD(place.encodeToByteArray())
        }
        cipher.iv + cipher.doFinal(content)
    }

    fun open(sealed: ByteArray, place: String): ByteArray = guarded {
        if (sealed.size <= IV_BYTES) throw TrackStoreException(Reason.UNREADABLE)
        val cipher = Cipher.getInstance(TRANSFORMATION).apply {
            init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(TAG_BITS, sealed, 0, IV_BYTES))
            updateAAD(place.encodeToByteArray())
        }
        cipher.doFinal(sealed, IV_BYTES, sealed.size - IV_BYTES)
    }

    fun <T> sealValue(value: T, serializer: KSerializer<T>, place: String): ByteArray =
        seal(Json.encodeToString(serializer, value).encodeToByteArray(), place)

    fun <T> openValue(sealed: ByteArray, serializer: KSerializer<T>, place: String): T = try {
        Json.decodeFromString(serializer, open(sealed, place).decodeToString())
    } catch (_: SerializationException) {
        throw TrackStoreException(Reason.UNREADABLE)
    }

    /** 鍵が合わないのか、鍵の置き場所を今だけ使えないのかを見分ける。今だけのときに、記録を消してしまわないため */
    private inline fun <T> guarded(work: () -> T): T = try {
        work()
    } catch (_: AEADBadTagException) {
        throw TrackStoreException(Reason.UNREADABLE)
    } catch (_: GeneralSecurityException) {
        throw TrackStoreException(Reason.UNAVAILABLE)
    } catch (_: ProviderException) {
        throw TrackStoreException(Reason.UNAVAILABLE)
    }

    companion object {
        private const val ALGORITHM = "AES"
        private const val TRANSFORMATION = "AES/GCM/NoPadding"
        private const val KEY_BITS = 256
        private const val IV_BYTES = 12
        private const val TAG_BITS = 128

        /** 記録ごとの鍵。包んで保存するので、中身を取り出せる形で作る */
        fun makeKey(): SecretKey = KeyGenerator.getInstance(ALGORITHM).apply { init(KEY_BITS) }.generateKey()

        fun of(key: ByteArray) = RecordCipher(SecretKeySpec(key, ALGORITHM))
    }
}
