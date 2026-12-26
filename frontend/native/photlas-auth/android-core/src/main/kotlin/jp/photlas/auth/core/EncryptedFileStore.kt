package jp.photlas.auth.core

import java.io.File
import java.io.FileOutputStream
import java.nio.file.Files
import java.nio.file.StandardCopyOption.ATOMIC_MOVE
import java.nio.file.StandardCopyOption.REPLACE_EXISTING
import javax.crypto.Cipher
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import kotlinx.serialization.KSerializer
import kotlinx.serialization.json.Json

/** 暗号の鍵の置き場所（Android では Keystore。鍵そのものは、アプリからも取り出せない） */
interface KeyVault {
    fun getOrCreateKey(): SecretKey

    fun deleteKey()
}

/**
 * 値を暗号化して、ファイルに保存する。書き換えられたファイルは読まない。
 *
 * ファイルの中身は、暗号の始まりの値（IV）12バイトと、暗号化した JSON。
 */
class EncryptedFileStore<T : Any>(
    private val file: File,
    private val serializer: KSerializer<T>,
    private val keys: KeyVault,
) : SecureStore<T> {
    /** 書いている途中の中身を置く場所。書き終えてから [file] に置き換える */
    private val unfinishedFile = File(file.absoluteFile.parentFile, "${file.name}.tmp")

    override fun load(): T? = guarded {
        if (file.exists()) Json.decodeFromString(serializer, decrypt(file.readBytes())) else null
    }

    override fun save(value: T) = guarded { replaceFile(encrypt(Json.encodeToString(serializer, value))) }

    /** 鍵も消す。鍵が壊れていても、次に保存するときに新しい鍵で始められるようにするため */
    override fun clear() = guarded {
        Files.deleteIfExists(file.toPath())
        Files.deleteIfExists(unfinishedFile.toPath())
        keys.deleteKey()
    }

    private fun encrypt(text: String): ByteArray {
        // IV は毎回ちがう値を、暗号の仕組みに作らせる
        val cipher = Cipher.getInstance(TRANSFORMATION).apply { init(Cipher.ENCRYPT_MODE, keys.getOrCreateKey()) }
        return cipher.iv + cipher.doFinal(text.encodeToByteArray())
    }

    private fun decrypt(content: ByteArray): String {
        require(content.size > IV_BYTES) { "too short" }
        val parameters = GCMParameterSpec(TAG_BITS, content, 0, IV_BYTES)
        val cipher = Cipher.getInstance(TRANSFORMATION).apply {
            init(Cipher.DECRYPT_MODE, keys.getOrCreateKey(), parameters)
        }
        return cipher.doFinal(content, IV_BYTES, content.size - IV_BYTES).decodeToString()
    }

    /** 書いている途中で電源が切れても前の中身が残るよう、別のファイルに書き終えてから置き換える */
    private fun replaceFile(content: ByteArray) {
        Files.createDirectories(unfinishedFile.parentFile.toPath())
        FileOutputStream(unfinishedFile).use {
            it.write(content)
            it.fd.sync()
        }
        Files.move(unfinishedFile.toPath(), file.toPath(), ATOMIC_MOVE, REPLACE_EXISTING)
    }

    /** 端末の鍵の仕組みは、端末によっていろいろな例外を投げるので、1つの例外にまとめる */
    private inline fun <R> guarded(work: () -> R): R = try {
        work()
    } catch (exception: Exception) {
        // 例外の文に中身が混ざることがあるので、種類だけを残す
        throw StoreException("could not use ${file.name}: ${exception.javaClass.simpleName}")
    }

    private companion object {
        const val TRANSFORMATION = "AES/GCM/NoPadding"
        const val IV_BYTES = 12
        const val TAG_BITS = 128
    }
}
