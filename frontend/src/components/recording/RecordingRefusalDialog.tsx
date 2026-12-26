import { useTranslation } from 'react-i18next'
import { PhotlasRecording, type RecordingRefusal, type RecordingSettingsPage } from '../../native/photlasRecording'
import { Button } from '../ui/button'
import { RecordingDialog } from './RecordingDialog'

interface RecordingRefusalDialogProps {
  refusal: RecordingRefusal
  onClose: () => void
}

/** 端末の設定を変えれば、始められるようになる理由と、開くとよい設定の画面 */
const SETTINGS_PAGES: Partial<Record<RecordingRefusal, RecordingSettingsPage>> = {
  locationDenied: 'app',
  preciseLocationOff: 'app',
  locationOff: 'location',
  notificationsOff: 'app',
}

/** Spec#164（3.1）: 記録を始められない理由の知らせ */
export function RecordingRefusalDialog({ refusal, onClose }: Readonly<RecordingRefusalDialogProps>) {
  const { t } = useTranslation()
  const settingsPage = SETTINGS_PAGES[refusal]
  const handleOpenSettings = (page: RecordingSettingsPage) => {
    onClose()
    PhotlasRecording.openSettings({ page }).catch(() => {})
  }

  return (
    <RecordingDialog title={t('recording.refusal.title')} onClose={onClose}>
      <p className="text-sm">{t(`recording.refusal.${refusal}`)}</p>
      {settingsPage && (
        <Button onClick={() => handleOpenSettings(settingsPage)}>{t('recording.refusal.openSettings')}</Button>
      )}
      <Button variant="outline" onClick={onClose}>{t('common.close')}</Button>
    </RecordingDialog>
  )
}
