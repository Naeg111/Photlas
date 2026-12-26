package jp.photlas.app

import android.content.Intent
import android.net.Uri
import android.webkit.ValueCallback
import android.webkit.WebChromeClient.FileChooserParams
import android.webkit.WebView
import com.getcapacitor.Bridge
import com.getcapacitor.BridgeWebChromeClient

/**
 * 写真を選ぶときに、OS の写真の選択画面ではなく、ファイルの選択画面を開く。
 *
 * 写真の選択画面は、アプリに渡す前に、写真から撮影場所（GPS）を消すため。
 * そのうえ WebView は、撮影場所を消した写真を読めない（どちらも、Android 16・WebView 133 のエミュレーターで確かめた）。
 */
class PhotoChooserClient(bridge: Bridge) : BridgeWebChromeClient(bridge) {
    override fun onShowFileChooser(
        webView: WebView,
        filePathCallback: ValueCallback<Array<Uri>>,
        fileChooserParams: FileChooserParams,
    ): Boolean = super.onShowFileChooser(webView, filePathCallback, DocumentChooserParams(fileChooserParams))
}

/** 開く画面だけを変える。選べる種類や枚数は、画面側の指定のままにする */
private class DocumentChooserParams(private val original: FileChooserParams) : FileChooserParams() {
    // もとの ACTION_GET_CONTENT だと、画像を選ぶときに、OS が写真の選択画面に切り替える
    override fun createIntent(): Intent = original.createIntent().setAction(Intent.ACTION_OPEN_DOCUMENT)

    override fun getMode(): Int = original.mode
    override fun getAcceptTypes(): Array<String> = original.acceptTypes
    override fun isCaptureEnabled(): Boolean = original.isCaptureEnabled
    override fun getTitle(): CharSequence? = original.title
    override fun getFilenameHint(): String? = original.filenameHint
}
