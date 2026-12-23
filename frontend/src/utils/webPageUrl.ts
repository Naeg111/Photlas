import { isNativeApp } from './nativeApp'

/** 本番の Web の場所。アプリの中の住所（capacitor://localhost）の代わりに使う */
export const WEB_ORIGIN = 'https://photlas.jp'

/**
 * Spec#163: サーバーが作るページ（タグのページなど）へのリンク先。
 * アプリの中にはないページなので、アプリでは Web の URL にする（OS のブラウザで開く）。
 */
export function getWebPageUrl(path: string): string {
  return isNativeApp() ? `${WEB_ORIGIN}${path}` : path
}
