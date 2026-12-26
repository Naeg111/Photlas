package jp.photlas.app

import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.res.Configuration
import android.os.Bundle
import com.getcapacitor.BridgeActivity

/** 短い辺がこの幅（dp）以上なら、タブレットとみなす。Android の画面の作り分けでも使われる境目 */
private const val TABLET_MIN_WIDTH_DP = 600

/** アプリの画面。中身は Capacitor が、同梱した Web の画面を出す */
class MainActivity : BridgeActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        if (isReopened(savedInstanceState)) intent = Intent(intent).setData(null)
        super.onCreate(savedInstanceState)
        applyOrientation(resources.configuration)
    }

    override fun load() {
        super.load()
        bridge.webView.webChromeClient = PhotoChooserClient(bridge)
    }

    /** 折りたたみの端末は、使っている途中で画面の大きさが変わる */
    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        applyOrientation(newConfig)
    }

    /**
     * 前に使っていたアプリを開き直したか。OS は、前に開いたときのリンクをもう一度渡してくる。
     *
     * そのまま渡すと、履歴から開き直しただけなのに、前の写真が開いたり、使い終わったログインの続きが始まったりする。
     */
    private fun isReopened(savedInstanceState: Bundle?): Boolean =
        savedInstanceState != null || intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0

    /** スマホは縦だけにする。横にすると画面が低くなり、地図や投稿の画面が崩れるため */
    private fun applyOrientation(configuration: Configuration) {
        val isTablet = configuration.smallestScreenWidthDp >= TABLET_MIN_WIDTH_DP
        requestedOrientation = if (isTablet) {
            ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
        } else {
            ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
        }
    }
}
