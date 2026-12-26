import { useTranslation } from 'react-i18next'
import { PhotlasRecording, type RecordingRefusal } from '../../native/photlasRecording'
import { Button } from '../ui/button'
import { RecordingDialog } from './RecordingDialog'

interface RecordingRefusalDialogProps {
  refusal: RecordingRefusal
  onClose: () => void
}

/** 端末の設定を変えれば、始められるようになる理由 */
const SETTINGS_REFUSALS: RecordingRefusal[] = ['locationDenied', 'preciseLocationOff']

/** Spec#164（3.1）: 記録を始められない理由の知らせ */
export function RecordingRefusalDialog({ refusal, onClose }: Readonly<RecordingRefusalDialogProps>) {
  const { t } = useTranslation()
  const handleOpenSettings = () => {
    onClose()
    PhotlasRecording.openSettings().catch(() => {})
  }

  return (
    <RecordingDialog title={t('recording.refusal.title')} onClose={onClose}>
      <p className="text-sm">{t(`recording.refusal.${refusal}`)}</p>
      {SETTINGS_REFUSALS.includes(refusal) && (
        <Button onClick={handleOpenSettings}>{t('recording.refusal.openSettings')}</Button>
      )}
      <Button variant="outline" onClick={onClose}>{t('common.close')}</Button>
    </RecordingDialog>
  )
}
