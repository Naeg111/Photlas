package jp.photlas.recording.core.matching

import java.io.File
import kotlinx.serialization.json.Json

/** Swift・Kotlin・画面側（TypeScript）が、同じ計算をすることを確かめるための共通のデータ（`native/photlas-recording/test-data/`） */
object SharedTestData {
    val json = Json { ignoreUnknownKeys = true }

    inline fun <reified T> load(name: String): T = json.decodeFromString(File("../test-data/$name.json").readText())
}
