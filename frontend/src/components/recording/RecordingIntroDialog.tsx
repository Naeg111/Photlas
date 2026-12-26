import { useTranslation } from 'react-i18next'
import { Button } from '../ui/button'
import { RecordingDialog } from './RecordingDialog'

interface RecordingIntroDialogProps {
  onCancel: () => void
  onAgree: () => void
}

/** Spec#166（3.4）: ログインしてから初めて記録を始めるときの説明 */
export function RecordingIntroDialog({ onCancel, onAgree }: Readonly<RecordingIntroDialogProps>) {
  const { t } = useTranslation()
  return (
    <RecordingDialog title={t('recording.intro.title')} onClose={onCancel}>
      <ul className="list-disc space-y-2 pl-5 text-sm">
        <li>{t('recording.intro.stored')}</li>
        <li>{t('recording.intro.sent')}</li>
        <li>{t('recording.intro.expires')}</li>
        <li>{t('recording.intro.erased')}</li>
        <li>{t('recording.intro.timeQr')}</li>
      </ul>
      <div className="flex gap-3">
        <Button variant="outline" className="flex-1" onClick={onCancel}>{t('recording.intro.cancel')}</Button>
        <Button className="flex-1" onClick={onAgree}>{t('recording.intro.start')}</Button>
      </div>
    </RecordingDialog>
  )
}
