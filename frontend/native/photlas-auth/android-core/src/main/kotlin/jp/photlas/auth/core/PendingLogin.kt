package jp.photlas.auth.core

import java.time.Duration
import java.time.Instant
import kotlinx.serialization.KSerializer
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.descriptors.PrimitiveKind
import kotlinx.serialization.descriptors.PrimitiveSerialDescriptor
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder

private val LIFETIME: Duration = Duration.ofMinutes(10)

/**
 * 始めたけれど、まだ終わっていない Google・LINE のログイン。
 *
 * ログインの画面を出している間にアプリが閉じられても続けられるよう、端末の安全な場所に保存する。
 */
@Serializable
data class PendingLogin(
    val codeVerifier: String,
    @SerialName("startedAtMillis")
    @Serializable(with = InstantAsMillisSerializer::class)
    val startedAt: Instant,
) {
    /** 時計が始めたときより前に戻っていれば、期限を確かめられないので、切れているとみなす */
    internal fun isExpired(now: Instant): Boolean = now < startedAt || now >= startedAt + LIFETIME
}

internal object InstantAsMillisSerializer : KSerializer<Instant> {
    override val descriptor = PrimitiveSerialDescriptor("jp.photlas.auth.InstantAsMillis", PrimitiveKind.LONG)

    override fun serialize(encoder: Encoder, value: Instant) = encoder.encodeLong(value.toEpochMilli())

    override fun deserialize(decoder: Decoder): Instant = Instant.ofEpochMilli(decoder.decodeLong())
}
