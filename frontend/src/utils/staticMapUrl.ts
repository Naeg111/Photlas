import { MAPBOX_ACCESS_TOKEN, MAPBOX_STYLE } from '../config/mapbox'
import type { LatLng } from './photoDraft'

const ZOOM = 15
const PIN_COLOR = 'ef4444'

/** ピンを1つ立てた、地図の画像の URL。何枚も並べるときに、動かせる地図の代わりに使う */
export function getStaticMapUrl({ lat, lng }: LatLng, { width, height }: { width: number; height: number }): string {
  const style = MAPBOX_STYLE.replace('mapbox://styles/', '')
  const pin = `pin-s+${PIN_COLOR}(${lng},${lat})`
  const query = new URLSearchParams({ access_token: MAPBOX_ACCESS_TOKEN })
  return `https://api.mapbox.com/styles/v1/${style}/static/${pin}/${lng},${lat},${ZOOM}/${width}x${height}@2x?${query}`
}
