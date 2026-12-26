package jp.photlas.recording.core

import java.time.Instant
import kotlin.math.PI
import kotlin.math.asin
import kotlin.math.cos
import kotlin.math.min
import kotlin.math.sin
import kotlin.math.sqrt
import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.descriptors.PrimitiveKind
import kotlinx.serialization.descriptors.PrimitiveSerialDescriptor
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder

private const val EARTH_RADIUS_METERS = 6_371_000.0
private const val RADIANS_PER_DEGREE = PI / 180

/**
 * 保存する位置1つ分（記録点）。項目の名前は、保存した記録を読めなくなるので変えない。
 *
 * @property time 位置を受け取った時刻ではなく、測った時刻。端末の時計で表す。ミリ秒まで
 * @property accuracyMeters 誤差
 */
@Serializable
data class TrackPoint(
    @Serializable(InstantAsMillis::class) val time: Instant,
    val latitude: Double,
    val longitude: Double,
    val accuracyMeters: Double,
) {
    /** ほかの点までの距離。地球を球とみなして計算する */
    internal fun distanceMetersTo(other: TrackPoint): Double {
        val halfLatitude = sin((other.latitude - latitude) * RADIANS_PER_DEGREE / 2)
        val halfLongitude = sin((other.longitude - longitude) * RADIANS_PER_DEGREE / 2)
        val cosines = cos(latitude * RADIANS_PER_DEGREE) * cos(other.latitude * RADIANS_PER_DEGREE)
        val chord = halfLatitude * halfLatitude + cosines * halfLongitude * halfLongitude
        return 2 * EARTH_RADIUS_METERS * asin(min(1.0, sqrt(chord)))
    }
}

/** 時刻を、1970年からのミリ秒で保存する */
internal object InstantAsMillis : KSerializer<Instant> {
    override val descriptor = PrimitiveSerialDescriptor("InstantAsMillis", PrimitiveKind.LONG)

    override fun serialize(encoder: Encoder, value: Instant) = encoder.encodeLong(value.toEpochMilli())

    override fun deserialize(decoder: Decoder): Instant = Instant.ofEpochMilli(decoder.decodeLong())
}
