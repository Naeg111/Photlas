import { isNativeApp } from './nativeApp'
import { WEB_ORIGIN } from './webPageUrl'

/**
 * Spec#58: 写真を共有するときの URL。
 * Spec#163: アプリの中の住所（capacitor://localhost）は、受け取った人が開けないので、Web の URL にする。
 */
export function getPhotoShareUrl(photoId: number): string {
  const origin = isNativeApp() ? WEB_ORIGIN : globalThis.location.origin
  return `${origin}/photo-viewer/${photoId}`
}
