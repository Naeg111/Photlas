import type { PhotoDraft } from '../utils/photoDraft'

/** トリミングした範囲（短い辺 ÷ 拡大 を一辺とする正方形）だけを見せる */
export function PhotoDraftThumbnail({ draft: { thumbnail, crop } }: Readonly<{ draft: PhotoDraft }>) {
  const side = Math.min(thumbnail.width, thumbnail.height) / crop.zoom
  const toPercent = (length: number) => `${(length / side) * 100}%`
  return (
    <div className="relative h-24 w-24 shrink-0 overflow-hidden rounded bg-gray-100">
      <img
        data-testid="photo-thumbnail"
        src={thumbnail.url}
        alt=""
        className="absolute max-w-none"
        style={{
          width: toPercent(thumbnail.width),
          height: toPercent(thumbnail.height),
          left: toPercent(side / 2 - crop.centerX * thumbnail.width),
          top: toPercent(side / 2 - crop.centerY * thumbnail.height),
        }}
      />
    </div>
  )
}
