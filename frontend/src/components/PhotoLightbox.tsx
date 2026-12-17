import { useEffect, useRef, useState, useCallback } from 'react'
import { createPortal } from 'react-dom'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { motion, AnimatePresence } from 'motion/react'
import { X } from 'lucide-react'
import { Button } from './ui/button'
import { LIGHTBOX } from '../utils/constants'
import { isFrontLayerTarget } from '../utils/isFrontLayerTarget'
import { clampLightboxPan, type Point } from '../utils/lightboxPan'
import { toast } from 'sonner'
import { useTranslation } from 'react-i18next'
import { useLatest } from '../hooks/useLatest'

/**
 * PhotoLightbox コンポーネント
 * Spec#27: パネル・ダイアログ群の移行
 * Spec#88: オリジナル画像のfetch+ReadableStreamローディング表示
 */

/** ローディング画面を表示するまでの遅延（ms） */
const LOADING_DELAY_MS = 200

function getCursorStyle(scale: number, isDragging: boolean): string {
  if (scale <= 1) return 'default'
  return isDragging ? 'grabbing' : 'grab'
}

interface PhotoLightboxProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  imageUrl: string
}

export function PhotoLightbox({ open, onOpenChange, imageUrl }: PhotoLightboxProps) {
  const { t } = useTranslation()
  // fetchImage を t に依存させず、開いている間に言語が変わっても画像を取り直さないよう、ref 経由で今の言語の t を使う
  const tRef = useLatest(t)
  const [scale, setScale] = useState<number>(LIGHTBOX.INITIAL_SCALE)
  const [position, setPosition] = useState({ x: 0, y: 0 })
  const [isDragging, setIsDragging] = useState(false)
  const [dragStart, setDragStart] = useState({ x: 0, y: 0 })
  const pinchRef = useRef<{ initialDistance: number; initialScale: number } | null>(null)
  const imageRef = useRef<HTMLImageElement>(null)
  /** 開く前にフォーカスがあった要素。閉じたときにここへ戻す */
  const previousFocusRef = useRef<HTMLElement | null>(null)
  const openRef = useLatest(open)

  /** 画像の表示サイズと画面サイズからパン量を丸める。画像が画面に収まるときは中央（0, 0）に戻る。 */
  const clampPan = useCallback((pan: Point, currentScale: number): Point => {
    const image = imageRef.current
    if (!image) return pan
    return clampLightboxPan(
      pan,
      currentScale,
      { width: image.offsetWidth, height: image.offsetHeight },
      { width: window.innerWidth, height: window.innerHeight }
    )
  }, [])

  // 拡大率が変わったら、はみ出せる量の上限も変わるためパン量を丸め直す。
  // これをしないと「拡大 → 端までドラッグ → 縮小」で画像が画面の端に残ってしまう。
  useEffect(() => {
    setPosition((prev) => {
      const next = clampPan(prev, scale)
      return next.x === prev.x && next.y === prev.y ? prev : next
    })
  }, [scale, clampPan])

  // Spec#88: ローディング状態管理
  const [isLoading, setIsLoading] = useState(false)
  const [showLoading, setShowLoading] = useState(false)
  const [progress, setProgress] = useState(0)
  const [blobUrl, setBlobUrl] = useState<string | null>(null)
  const [loadError, setLoadError] = useState(false)
  const abortControllerRef = useRef<AbortController | null>(null)

  // Spec#88: fetch + ReadableStream でオリジナル画像を読み込む
  const fetchImage = useCallback(async (url: string) => {
    setIsLoading(true)
    setShowLoading(false)
    setProgress(0)
    setLoadError(false)

    // 200ms後にまだロード中ならローディング画面を表示
    const delayTimer = setTimeout(() => {
      setShowLoading(true)
    }, LOADING_DELAY_MS)

    const controller = new AbortController()
    abortControllerRef.current = controller

    try {
      const response = await fetch(url, { signal: controller.signal })
      if (!response.ok) throw new Error('Image fetch failed')

      const contentLength = response.headers.get('Content-Length')
      const total = contentLength ? parseInt(contentLength, 10) : 0

      if (!response.body) {
        // ReadableStream非対応の場合はBlobとして読み込み
        const blob = await response.blob()
        const objectUrl = URL.createObjectURL(blob)
        clearTimeout(delayTimer)
        setBlobUrl(objectUrl)
        setIsLoading(false)
        setShowLoading(false)
        return
      }

      const reader = response.body.getReader()
      const chunks: Uint8Array[] = []
      let received = 0

      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        chunks.push(value)
        received += value.length
        if (total > 0) {
          setProgress(Math.min(received / total, 1))
        }
      }

      const blob = new Blob(chunks)
      const objectUrl = URL.createObjectURL(blob)
      clearTimeout(delayTimer)
      setBlobUrl(objectUrl)
      setIsLoading(false)
      setShowLoading(false)
      setProgress(1)
    } catch (err) {
      clearTimeout(delayTimer)
      if ((err as Error).name === 'AbortError') return
      setLoadError(true)
      setIsLoading(false)
      setShowLoading(false)
      toast.error(tRef.current('photo.imageLoadFailed'))
    }
  }, [])

  useEffect(() => {
    if (!open) {
      setScale(LIGHTBOX.INITIAL_SCALE)
      setPosition({ x: 0, y: 0 })
      // Blob URL のクリーンアップ
      if (blobUrl) {
        URL.revokeObjectURL(blobUrl)
        setBlobUrl(null)
      }
      setIsLoading(false)
      setShowLoading(false)
      setProgress(0)
      setLoadError(false)
      return
    }

    // 画像を押したまま閉じると、離したことを検知できず、ドラッグ中のまま残る。消えかけの間にも押せるので、開くときに戻す
    setIsDragging(false)

    // open時にfetch開始
    if (imageUrl) {
      fetchImage(imageUrl)
    }

    // 閉じたとき・imageUrl が変わったとき・画面を離れたときに、途中の読み込みを中断する。
    // 中断しないと、前の画像が後から読み終わったときに、今の画像と置き換わってしまう。
    // onOpenChange は親の再描画のたびに新しい関数になりうるので、この effect の依存に入れない（画像を取り直してしまう）
    return () => {
      abortControllerRef.current?.abort()
      abortControllerRef.current = null
    }
  }, [open, imageUrl, fetchImage])

  // 閉じた瞬間に、開く前の要素へフォーカスを戻す。
  // Radix に任せると、戻る先は DialogTrigger だけで、戻る時期も消えるアニメーションの後になるため、自分で行う
  useEffect(() => {
    if (!open) return
    return () => previousFocusRef.current?.focus({ preventScroll: true })
  }, [open])

  // Blob URL のクリーンアップ（アンマウント時）
  useEffect(() => {
    return () => {
      if (blobUrl) {
        URL.revokeObjectURL(blobUrl)
      }
    }
  }, [blobUrl])

  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault()
    const delta = e.deltaY > 0 ? -LIGHTBOX.ZOOM_DELTA : LIGHTBOX.ZOOM_DELTA
    setScale((prev) => Math.max(LIGHTBOX.MIN_SCALE, Math.min(LIGHTBOX.MAX_SCALE, prev + delta)))
  }

  const handleMouseDown = (e: React.MouseEvent) => {
    if (scale > 1) {
      setIsDragging(true)
      setDragStart({ x: e.clientX - position.x, y: e.clientY - position.y })
    }
  }

  const handleMouseMove = (e: React.MouseEvent) => {
    if (isDragging) {
      setPosition(clampPan({
        x: e.clientX - dragStart.x,
        y: e.clientY - dragStart.y,
      }, scale))
    }
  }

  const handleMouseUp = () => {
    setIsDragging(false)
  }

  const getTouchDistance = (touches: React.TouchList) => {
    const dx = touches[0].clientX - touches[1].clientX
    const dy = touches[0].clientY - touches[1].clientY
    return Math.hypot(dx, dy)
  }

  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length === 2) {
      setIsDragging(false)
      pinchRef.current = {
        initialDistance: getTouchDistance(e.touches),
        initialScale: scale,
      }
    } else if (e.touches.length === 1 && scale > 1) {
      setIsDragging(true)
      setDragStart({
        x: e.touches[0].clientX - position.x,
        y: e.touches[0].clientY - position.y,
      })
    }
  }

  const handleTouchMove = (e: React.TouchEvent) => {
    if (e.touches.length === 2 && pinchRef.current) {
      e.preventDefault()
      const currentDistance = getTouchDistance(e.touches)
      const ratio = currentDistance / pinchRef.current.initialDistance
      const newScale = pinchRef.current.initialScale * ratio
      setScale(Math.max(LIGHTBOX.MIN_SCALE, Math.min(LIGHTBOX.MAX_SCALE, newScale)))
    } else if (isDragging && e.touches.length === 1) {
      setPosition(clampPan({
        x: e.touches[0].clientX - dragStart.x,
        y: e.touches[0].clientY - dragStart.y,
      }, scale))
    }
  }

  const handleTouchEnd = () => {
    pinchRef.current = null
    setIsDragging(false)
  }

  // 閉じるボタンではなく全体にフォーカスを置く。写真を開く Enter を押し続けたときに、すぐ閉じてしまわないようにするため。
  // Radix がフォーカスの閉じ込めを始めた後に移す必要があるので、useEffect ではなくこのイベントで行う
  // （先に移すと閉じ込めが効かず、最初の Shift+Tab で後ろの画面に抜けてしまう）
  const handleOpenAutoFocus = (e: Event) => {
    e.preventDefault()
    previousFocusRef.current = document.activeElement as HTMLElement | null
    const lightbox = e.currentTarget as HTMLElement
    lightbox.focus({ preventScroll: true })
  }

  // 閉じた後も、消えるアニメーションが終わるまでライトボックスは残る。その間に押されてフォーカスが入ると、
  // 後ろの写真詳細が「外にフォーカスが移った」と判断して閉じてしまうので、フォーカスを入れない。
  // 指でタップしたときも、フォーカスが移る前に mousedown が起きるので、これで防げる。
  // pointer-events: none にすると、押した操作が後ろの写真詳細に届いてしまうので使わない
  const handleLightboxMouseDown = (e: React.MouseEvent) => {
    if (!openRef.current) e.preventDefault()
  }

  // 手前に出たメッセージ（トースト。Spec#161）や縦向きの案内を押しただけで「外側を押した」とみなされ、閉じてしまうのを防ぐ
  const handleInteractOutside = (e: Event) => {
    if (isFrontLayerTarget(e.target)) e.preventDefault()
  }

  // 表示する画像URL: BlobURL → フォールバック(エラー時はimageUrl直接) → なし
  const displayImageUrl = blobUrl ?? (loadError ? imageUrl : null)

  // Radix の Dialog に載せて、開いている間は後ろの画面を Tab キーや読み上げソフトで操作できないようにする。
  // Escape キーで閉じる処理も Radix が行い、写真詳細のダイアログに重ねていても手前のこれだけを閉じる
  return createPortal(
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <AnimatePresence>
        {open && (
          <DialogPrimitive.Content
            asChild
            forceMount
            aria-describedby={undefined}
            onOpenAutoFocus={handleOpenAutoFocus}
            onInteractOutside={handleInteractOutside}
          >
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 bg-black/90 z-[60] pointer-events-auto focus:outline-none"
              onMouseDown={handleLightboxMouseDown}
              onClick={() => onOpenChange(false)}
            >
              <DialogPrimitive.Title className="sr-only">{t('photo.lightboxTitle')}</DialogPrimitive.Title>

              {/* Spec#88: ローディング画面 */}
              {showLoading && isLoading && (
                <div
                  data-testid="lightbox-loading"
                  className="absolute inset-0 flex flex-col items-center justify-center z-10"
                  onClick={(e) => e.stopPropagation()}
                >
                  <svg
                    viewBox="56 60 400 400"
                    fill="none"
                    xmlns="http://www.w3.org/2000/svg"
                    style={{ width: '21.0vmin', height: '21.0vmin' }}
                  >
                    <path
                      d="M256 80C180 80 120 140 120 216c0 96 136 228 136 228s136-132 136-228C392 140 332 80 256 80z"
                      fill="white"
                    />
                    <rect x="182" y="190" width="148" height="86" rx="12" fill="black" />
                    <rect x="224" y="170" width="56" height="28" rx="6" fill="black" />
                    <circle cx="256" cy="230" r="30" fill="white" />
                    <circle cx="256" cy="230" r="18" fill="black" />
                    <circle cx="316" cy="208" r="6" fill="white" opacity="0.6" />
                  </svg>
                  {/* プログレスバー: アイコン幅の110% */}
                  <div
                    data-testid="lightbox-progress-bar"
                    className="mt-4"
                    style={{ width: 'calc(21.0vmin * 1.1)' }}
                  >
                    <div className="h-1 border border-white rounded-full overflow-hidden">
                      <div
                        className="h-full bg-white transition-all duration-150"
                        style={{ width: `${progress * 100}%` }}
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* 画像表示 */}
              {displayImageUrl && (
                <div
                  role="presentation" className="absolute inset-0 flex items-center justify-center overflow-hidden"
                  onClick={(e) => e.stopPropagation()}
                  onWheel={handleWheel}
                  onMouseDown={handleMouseDown}
                  onMouseMove={handleMouseMove}
                  onMouseUp={handleMouseUp}
                  onMouseLeave={handleMouseUp}
                  onTouchStart={handleTouchStart}
                  onTouchMove={handleTouchMove}
                  onTouchEnd={handleTouchEnd}
                  style={{ cursor: getCursorStyle(scale, isDragging), touchAction: 'none' }}
                >
                  <motion.div
                    style={{
                      scale,
                      x: position.x,
                      y: position.y,
                    }}
                    transition={{ type: 'spring', stiffness: 300, damping: 30 }}
                  >
                    <img
                      ref={imageRef}
                      src={displayImageUrl}
                      alt={t('photo.fullSizeAlt')}
                      loading="eager"
                      className="max-w-[90vw] max-h-[90vh] object-contain"
                    />
                  </motion.div>
                </div>
              )}

              <Button
                variant="ghost"
                size="icon"
                className="absolute top-[calc(1rem+env(safe-area-inset-top,0px))] right-4 text-white hover:bg-white/20 z-10"
                aria-label={t('common.close')}
                onClick={(e) => {
                  e.stopPropagation()
                  onOpenChange(false)
                }}
              >
                <X className="w-6 h-6" />
              </Button>

              <div className="absolute bottom-4 left-1/2 transform -translate-x-1/2 text-white text-sm bg-black/50 px-4 py-2 rounded-full pointer-events-none">
                {t('photo.zoomLevel', { percent: Math.round(scale * 100) })}
              </div>
            </motion.div>
          </DialogPrimitive.Content>
        )}
      </AnimatePresence>
    </DialogPrimitive.Root>,
    document.body
  )
}
