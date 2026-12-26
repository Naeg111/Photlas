import { useRef } from 'react'
import type { ChangeEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { ImagePlus, Upload } from 'lucide-react'
import { PHOTO_UPLOAD } from '../utils/constants'
import { Button } from './ui/button'

interface PhotoSelectAreaProps {
  /** すでに写真を選んでいるか（「写真を追加」にする） */
  hasPhotos: boolean
  /** 残り枚数の取得中・写真の読み取り中 */
  isLoading: boolean
  isDisabled: boolean
  /** 24時間の上限までの残り枚数。取れなかったときは null */
  remaining: number | null
  onSelect: (files: File[]) => void
  /** アプリで、OS の写真選択画面を開く（Spec#165）。ないときは、ブラウザのファイルの選択を使う */
  onPick?: () => void
}

/** Spec#162 3.1: 写真を選ぶ欄 */
export function PhotoSelectArea({
  hasPhotos,
  isLoading,
  isDisabled,
  remaining,
  onSelect,
  onPick,
}: Readonly<PhotoSelectAreaProps>) {
  const { t } = useTranslation()
  const inputRef = useRef<HTMLInputElement>(null)

  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? [])
    // 空に戻さないと、同じ写真を選び直したときに change イベントが起きず、何も反応しない
    event.target.value = ''
    onSelect(files)
  }

  return (
    <div
      className={`flex flex-col items-center gap-2 rounded-lg border-2 border-dashed text-sm text-gray-500 ${
        hasPhotos ? 'p-4' : 'px-6 py-16'
      }`}
    >
      {!hasPhotos && <Upload className="mb-2 h-12 w-12 text-gray-400" />}
      <Button variant="outline" disabled={isDisabled} onClick={onPick ?? (() => inputRef.current?.click())}>
        {hasPhotos && <ImagePlus className="h-4 w-4" />}
        {t(hasPhotos ? 'photoBatch.addPhotos' : 'photo.selectPhoto')}
      </Button>
      {isLoading && <p>{t('common.loading')}</p>}
      {remaining !== null && <p>{t('photoBatch.remaining', { count: remaining })}</p>}
      {!hasPhotos && <p>{t('photo.photoFormat', { maxSize: PHOTO_UPLOAD.MAX_FILE_SIZE_DISPLAY })}</p>}
      {!onPick && (
        <input
          ref={inputRef}
          type="file"
          multiple
          accept={PHOTO_UPLOAD.ALLOWED_FILE_TYPES.join(',')}
          className="hidden"
          disabled={isDisabled}
          onChange={handleChange}
        />
      )}
    </div>
  )
}
