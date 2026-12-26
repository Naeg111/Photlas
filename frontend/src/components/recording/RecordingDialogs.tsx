import type { Recording } from '../../hooks/useRecording'
import { RecordedTracksDialog } from './RecordedTracksDialog'
import { RecordingIntroDialog } from './RecordingIntroDialog'
import { RecordingNoticeDialog } from './RecordingNoticeDialog'
import { RecordingProgressDialog } from './RecordingProgressDialog'
import { RecordingRefusalDialog } from './RecordingRefusalDialog'
import { TimeQrDialog } from './TimeQrDialog'

interface RecordingDialogsProps {
  recording: Recording
  /** 起動したときのロゴの画面が出ている間は false。知らせがロゴに重なって出ないようにする */
  canShowNotices: boolean
}

/** Spec#164: 位置の記録まわりの画面をまとめたもの。閉じると中身を作り直すので、前の人の表示が残らない */
export function RecordingDialogs({ recording, canShowNotices }: Readonly<RecordingDialogsProps>) {
  const { view, status, refusal, notices, revision, closeView } = recording
  return (
    <>
      {view === 'intro' && <RecordingIntroDialog onCancel={closeView} onAgree={recording.agree} />}
      {view === 'progress' && (
        <RecordingProgressDialog
          status={status}
          onOpenTimeQr={recording.openTimeQr}
          onStop={recording.stop}
          onClose={closeView}
        />
      )}
      {view === 'timeQr' && <TimeQrDialog onClose={closeView} />}
      {view === 'tracks' && <RecordedTracksDialog revision={revision} onClose={closeView} />}
      {refusal && <RecordingRefusalDialog refusal={refusal} onClose={recording.closeRefusal} />}
      {canShowNotices && notices.length > 0 && <RecordingNoticeDialog notices={notices} onClose={recording.closeNotices} />}
    </>
  )
}
