import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { RecordingStatus } from '../../native/photlasRecording'
import { formatElapsed } from '../../utils/formatElapsed'
import { Button } from '../ui/button'
import { RecordingConfirmDialog } from './RecordingConfirmDialog'
import { RecordingDialog } from './RecordingDialog'

interface RecordingProgressDialogProps {
  status: RecordingStatus
  onOpenTimeQr: () => void
  onStop: () => void
  onClose: () => void
}

/** Spec#164（3.1）: 記録中の画面。移動の軌跡（地図）は出さない */
export function RecordingProgressDialog({ status, onOpenTimeQr, onStop, onClose }: Readonly<RecordingProgressDialogProps>) {
  const { t } = useTranslation()
  const [isConfirming, setIsConfirming] = useState(false)

  return (
    <RecordingDialog title={t('recording.screen.title')} description={t('recording.screen.description')} onClose={onClose}>
      <dl className="grid grid-cols-2 gap-2 text-center">
        <div>
          <dt className="text-sm text-muted-foreground">{t('recording.screen.elapsed')}</dt>
          <dd className="text-2xl tabular-nums">{formatElapsed(status.elapsedSeconds)}</dd>
        </div>
        <div>
          <dt className="text-sm text-muted-foreground">{t('recording.screen.points')}</dt>
          <dd className="text-2xl tabular-nums">{status.pointCount}</dd>
        </div>
      </dl>
      <Button variant="outline" onClick={onOpenTimeQr}>{t('recording.screen.openTimeQr')}</Button>
      <Button variant="destructive" onClick={() => setIsConfirming(true)}>{t('recording.screen.stop')}</Button>
      {isConfirming && (
        <RecordingConfirmDialog
          title={t('recording.stopConfirm.title')}
          description={t('recording.stopConfirm.description')}
          confirmLabel={t('recording.stopConfirm.confirm')}
          onCancel={() => setIsConfirming(false)}
          onConfirm={onStop}
        />
      )}
    </RecordingDialog>
  )
}
