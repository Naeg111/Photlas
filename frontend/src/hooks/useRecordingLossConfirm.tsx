import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { RecordingConfirmDialog } from '../components/recording/RecordingConfirmDialog'
import { isRecordingAvailable, PhotlasRecording } from '../native/photlasRecording'

interface RecordingLossConfirm {
  /** 記録が残っていれば、消えることを確かめる。続けてよければ true（記録がなければ、確かめずに true） */
  confirmRecordingLoss: () => Promise<boolean>
  /** 確認の画面。使う側のコンポーネントの中に置く */
  recordingLossDialog: ReactNode
}

/** Spec#164（3.8）: ログアウトする操作の前に、位置の記録も消えることを確かめる */
export function useRecordingLossConfirm(): RecordingLossConfirm {
  const { t } = useTranslation()
  /** 確認の答えを待っている処理。確かめていないときは null */
  const [pending, setPending] = useState<{ answer: (isConfirmed: boolean) => void } | null>(null)

  const confirmRecordingLoss = async (): Promise<boolean> => {
    if (!(await hasRecordedTracks())) return true
    return new Promise((resolve) => setPending({ answer: resolve }))
  }

  const close = (isConfirmed: boolean) => {
    pending?.answer(isConfirmed)
    setPending(null)
  }

  return {
    confirmRecordingLoss,
    recordingLossDialog: pending && (
      <RecordingConfirmDialog
        title={t('recording.lossConfirm.title')}
        description={t('recording.lossConfirm.description')}
        confirmLabel={t('recording.lossConfirm.confirm')}
        onCancel={() => close(false)}
        onConfirm={() => close(true)}
      />
    ),
  }
}

async function hasRecordedTracks(): Promise<boolean> {
  if (!isRecordingAvailable()) return false
  try {
    const { tracks } = await PhotlasRecording.listTracks()
    return tracks.length > 0
  } catch {
    // 読めなくても、残っているかもしれない。黙って消さないよう、確かめる
    return true
  }
}
