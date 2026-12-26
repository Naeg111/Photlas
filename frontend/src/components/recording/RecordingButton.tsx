import { Footprints } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { Recording } from '../../hooks/useRecording'
import { formatElapsed } from '../../utils/formatElapsed'
import { Button } from '../ui/button'

interface RecordingButtonProps {
  recording: Recording
}

/** Spec#164（3.1）: 地図の「記録」ボタン。記録中は、経過時間（時:分）を出す。アプリだけに出る */
export function RecordingButton({ recording }: Readonly<RecordingButtonProps>) {
  const { t } = useTranslation()
  if (!recording.isAvailable) return null

  if (!recording.status.isRecording) {
    return (
      <Button
        data-recording
        variant="secondary"
        className="size-[42px] rounded-full shadow-lg hover:bg-secondary"
        onClick={recording.press}
        aria-label={t('recording.button')}
      >
        <Footprints className="w-5 h-5" />
      </Button>
    )
  }

  const time = formatElapsed(recording.status.elapsedSeconds)
  return (
    <Button
      data-recording
      className="h-[42px] w-14 flex-col gap-0 rounded-full bg-red-600 p-0 text-white shadow-lg hover:bg-red-600"
      onClick={recording.press}
      aria-label={t('recording.buttonRecordingLabel', { time })}
    >
      <span className="text-[10px] leading-tight">{t('recording.buttonRecording')}</span>
      <span className="text-sm leading-tight tabular-nums">{time}</span>
    </Button>
  )
}
