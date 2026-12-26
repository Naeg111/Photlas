import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { LatLng } from '../../utils/photoDraft'
import { getStaticMapUrl } from '../../utils/staticMapUrl'

/** 地図の画像の大きさ。端に著作権の表示が入るので、切り取らず、画面が狭いときは縮める */
const MAP_SIZE = { width: 176, height: 96 }

interface EstimatedPlaceMapProps {
  position: LatLng
}

/** Spec#165（3.6）: 推定した撮影場所の、小さな地図の画像 */
export function EstimatedPlaceMap({ position }: Readonly<EstimatedPlaceMapProps>) {
  const { t } = useTranslation()
  const src = useUncachedImage(getStaticMapUrl(position, MAP_SIZE))
  return (
    <div
      className="overflow-hidden rounded bg-gray-100"
      style={{ aspectRatio: MAP_SIZE.width / MAP_SIZE.height, maxWidth: MAP_SIZE.width }}
    >
      {src && <img src={src} alt={t('photoMatch.review.mapAlt')} className="h-full w-full" />}
    </div>
  )
}

/**
 * 画像を、端末のキャッシュに残さずに読む。`<img>` に URL を直接入れると、推定した場所の入った URL が、
 * 暗号化されずに端末に残り、ログアウトしても消えないため。
 *
 * @returns 表示用の URL。読み終わるまでと、読めなかったときは undefined（地図がなくても、確認は続けられる）
 */
function useUncachedImage(url: string): string | undefined {
  const [src, setSrc] = useState<string>()
  useEffect(() => {
    const controller = new AbortController()
    let objectUrl: string | undefined
    const load = async () => {
      const response = await fetch(url, { cache: 'no-store', signal: controller.signal })
      if (!response.ok) return
      const image = await response.blob()
      if (controller.signal.aborted) return
      objectUrl = URL.createObjectURL(image)
      setSrc(objectUrl)
    }
    load().catch(() => {})
    return () => {
      controller.abort()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [url])
  return src
}
