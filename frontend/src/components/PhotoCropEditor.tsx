import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import Cropper from 'react-easy-crop'
import type { Area, CropperProps, MediaSize, Point } from 'react-easy-crop'
import type { PhotoCrop } from '../utils/photoDraft'
import type { PhotoFile } from '../utils/photoFile'

const MIN_ZOOM = 1
const MAX_ZOOM = 3
const ZOOM_STEP = 0.1

const CROPPER_STYLE: CropperProps['style'] = {
  cropAreaStyle: {
    border: '3px solid rgba(255, 255, 255, 0.5)',
    // Spec#131: 枠を必ず画像より手前に出す
    zIndex: 1,
  },
  // Spec#131: react-easy-crop の既定（will-change: transform）だと、iOS Safari が画像を枠の上に描いて枠が見えなくなる
  mediaStyle: { willChange: 'auto' },
}

interface PhotoCropEditorProps {
  file: PhotoFile
  crop: PhotoCrop
  onChange: (crop: PhotoCrop) => void
}

/** Spec#131: サムネイルになる正方形の範囲を決める */
export function PhotoCropEditor({ file, crop, onChange }: Readonly<PhotoCropEditorProps>) {
  const { t } = useTranslation()
  const imageUrl = useObjectUrl(file)
  const [offset, setOffset] = useState<Point>({ x: 0, y: 0 })
  const [zoom, setZoom] = useState(crop.zoom)
  // 端数のある大きさだと、iOS Safari で枠の線が見えなくなることがあるため、整数にして渡す（Spec#131）
  const [cropSize, setCropSize] = useState<CropperProps['cropSize']>(undefined)
  const zoomRef = useRef(crop.zoom)
  // 開いただけ・画像を読み込んだだけでも範囲の通知が来るので、操作したかを覚えて、それまでは値を変えない
  const isTouchedRef = useRef(false)

  const markTouched = () => {
    isTouchedRef.current = true
  }

  const handleZoomChange = (next: number) => {
    zoomRef.current = next
    setZoom(next)
  }

  const handleMediaLoaded = ({ width, height }: MediaSize) => {
    const side = Math.floor(Math.min(width, height))
    setCropSize({ width: side, height: side })
    setOffset({
      x: (0.5 - crop.centerX) * width * crop.zoom,
      y: (0.5 - crop.centerY) * height * crop.zoom,
    })
  }

  const handleCropComplete = (area: Area) => {
    if (!isTouchedRef.current) return
    onChange({
      centerX: (area.x + area.width / 2) / 100,
      centerY: (area.y + area.height / 2) / 100,
      zoom: zoomRef.current,
    })
  }

  return (
    <div
      onPointerDownCapture={markTouched}
      onTouchStartCapture={markTouched}
      onWheelCapture={markTouched}
      onKeyDownCapture={markTouched}
    >
      <div data-testid="photo-crop-area" className="relative h-80 bg-gray-900">
        {imageUrl && (
          <Cropper
            image={imageUrl}
            crop={offset}
            zoom={zoom}
            minZoom={MIN_ZOOM}
            maxZoom={MAX_ZOOM}
            aspect={1}
            showGrid
            cropSize={cropSize}
            onMediaLoaded={handleMediaLoaded}
            onCropChange={setOffset}
            onZoomChange={handleZoomChange}
            onCropComplete={handleCropComplete}
            style={CROPPER_STYLE}
          />
        )}
      </div>
      <label className="mt-2 flex items-center gap-2 text-sm text-gray-500">
        {t('photo.zoom')}
        <input
          type="range"
          min={MIN_ZOOM}
          max={MAX_ZOOM}
          step={ZOOM_STEP}
          value={zoom}
          onChange={(event) => {
            markTouched()
            handleZoomChange(Number(event.target.value))
          }}
          className="flex-1"
        />
      </label>
    </div>
  )
}

/** ファイルを表示するための URL を作り、使い終わったら解放する */
function useObjectUrl(file: PhotoFile): string | null {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    // アプリで選んだ写真は、ネイティブ側の一時ファイルをそのまま表示できる（Spec#165）
    if (!(file instanceof File)) {
      setUrl(file.url)
      return
    }
    const next = URL.createObjectURL(file)
    setUrl(next)
    return () => URL.revokeObjectURL(next)
  }, [file])
  return url
}
