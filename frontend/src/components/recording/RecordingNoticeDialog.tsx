import { useTranslation } from 'react-i18next'
import type { RecordingNotice } from '../../native/photlasRecording'
import { Button } from '../ui/button'
import { RecordingDialog } from './RecordingDialog'

interface RecordingNoticeDialogProps {
  notices: RecordingNotice[]
  onClose: () => void
}

/** Spec#164（3.1）: 記録が止まった・消えたことの知らせ。重なったら、まとめて出す */
export function RecordingNoticeDialog({ notices, onClose }: Readonly<RecordingNoticeDialogProps>) {
  const { t } = useTranslation()
  return (
    <RecordingDialog title={t('recording.notice.title')} onClose={onClose}>
      <ul className="space-y-2 text-sm">
        {notices.map((notice) => <li key={notice}>{t(`recording.notice.${notice}`)}</li>)}
      </ul>
      <Button variant="outline" onClick={onClose}>{t('common.close')}</Button>
    </RecordingDialog>
  )
}
