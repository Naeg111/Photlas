package jp.photlas.recording

import android.content.ContentResolver
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import android.webkit.MimeTypeMap
import java.io.InputStream
import jp.photlas.recording.core.matching.IncomingPhoto

/**
 * 写真を選ぶ、OS のファイルの選択画面。
 *
 * 写真の選択画面は、アプリに渡す前に、写真から撮影場所（GPS）を消すので使わない（Spec#165 の 2026-12-27 No.3）。
 * ファイルの選択画面には、選べる枚数の上限を渡せない。
 */
internal fun makePhotoChooserIntent(): Intent = Intent(Intent.ACTION_OPEN_DOCUMENT)
    .addCategory(Intent.CATEGORY_OPENABLE)
    .setType("image/*")
    .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)

/** @receiver 選択画面から返ってきたもの。1枚だけ選ぶと、入る場所が変わる */
internal fun Intent.chosenUris(): List<Uri> {
    val items = clipData?.let { clip -> (0 until clip.itemCount).mapNotNull { clip.getItemAt(it).uri } }
    // file: は、アプリの中のファイルも指せる。選択画面は返さないので、受け取らない
    return (items ?: listOfNotNull(data)).filter { it.scheme == ContentResolver.SCHEME_CONTENT }
}

/** ファイルの選択画面で選んだ写真1枚 */
internal class ChosenPhoto(private val uri: Uri, private val resolver: ContentResolver) : IncomingPhoto {
    override val name: String get() = findDisplayName() ?: "photo"
    override val mimeType: String by lazy { resolver.getType(uri).orEmpty() }
    override val fileExtension: String
        get() = MimeTypeMap.getSingleton().getExtensionFromMimeType(mimeType) ?: "bin"

    override fun open(): InputStream? = resolver.openInputStream(uri)

    /** 写真を渡す側のアプリ（クラウドなど）の失敗は、いろいろな例外で届く。名前が分からなくても、写真は使える */
    private fun findDisplayName(): String? = try {
        resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
            ?.use { if (it.moveToFirst()) it.getString(0) else null }
    } catch (_: RuntimeException) {
        null
    }
}
