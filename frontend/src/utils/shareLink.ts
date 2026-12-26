import { Share } from '@capacitor/share'
import { isNativeApp } from './nativeApp'

interface SharedLink {
  title: string
  url: string
}

/** 共有画面を途中で閉じたときに、Android の部品が返す言葉 */
const APP_SHARE_CANCELED_MESSAGE = 'Share canceled'

/**
 * Spec#58: リンクを共有する。共有の機能がないブラウザでは、URL をコピーする。
 *
 * Spec#163: Android のアプリの中（WebView）には、ブラウザの共有の機能がないので、OS の共有画面を直接出す。
 */
export async function shareLink(link: SharedLink): Promise<void> {
  try {
    if (navigator.share) await navigator.share(link)
    else if (isNativeApp()) await Share.share(link)
    else await navigator.clipboard.writeText(link.url)
  } catch (error) {
    if (!isShareCanceled(error)) throw error
  }
}

function isShareCanceled(error: unknown): boolean {
  return error instanceof Error && (error.name === 'AbortError' || error.message === APP_SHARE_CANCELED_MESSAGE)
}
