import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { PhotlasRecording } from '../../native/photlasRecording'
import { Button } from '../ui/button'
import { RecordingDialog } from './RecordingDialog'

interface TimeQrDialogProps {
  onClose: () => void
}

/** Spec#165（3.2）: カメラで撮ってもらう、時刻合わせ用の QR コードの画面 */
export function TimeQrDialog({ onClose }: Readonly<TimeQrDialogProps>) {
  const { t } = useTranslation()
  const { image, hasFailed } = useTimeQrCode()
  useBrightScreen()

  return (
    <RecordingDialog title={t('recording.timeQr.title')} onClose={onClose}>
      <p className="text-sm">{t('recording.timeQr.instruction')}</p>
      {/* 周りに白い余白がないと、読み取れないことがある */}
      <div className="mx-auto aspect-square w-full max-w-[300px] bg-white p-6">
        {image && <img src={image} alt={t('recording.timeQr.alt')} className="block h-auto w-full [image-rendering:pixelated]" />}
        {hasFailed && <p role="alert" className="text-sm">{t('recording.timeQr.failed')}</p>}
      </div>
      <Button variant="outline" onClick={onClose}>{t('recording.timeQr.later')}</Button>
    </RecordingDialog>
  )
}

/** 今の時刻の QR。30秒の区切りが来るたびに、新しいものに替える */
function useTimeQrCode() {
  const [image, setImage] = useState<string | null>(null)
  const [hasFailed, setHasFailed] = useState(false)

  useEffect(() => {
    let isActive = true
    let timer: ReturnType<typeof setTimeout>

    const showLatest = async () => {
      clearTimeout(timer)
      const code = await PhotlasRecording.getTimeQrCode().catch(() => null)
      if (!isActive) return
      setImage(code?.image ?? null)
      setHasFailed(code === null)
      if (code) timer = setTimeout(showLatest, code.remainingSeconds * 1_000)
    }
    // 裏にいる間に古くなった QR を、戻った直後に撮られないようにする
    const handleVisibilityChange = () => {
      setImage(null)
      if (!document.hidden) void showLatest()
    }

    void showLatest()
    document.addEventListener('visibilitychange', handleVisibilityChange)
    return () => {
      isActive = false
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
  }, [])

  return { image, hasFailed }
}

/** 出している間、画面を消さず、明るくする。できなくても QR は撮れるので、失敗は知らせない */
function useBrightScreen(): void {
  useEffect(() => {
    PhotlasRecording.setScreenBright({ isBright: true }).catch(() => {})
    return () => {
      PhotlasRecording.setScreenBright({ isBright: false }).catch(() => {})
    }
  }, [])
}
