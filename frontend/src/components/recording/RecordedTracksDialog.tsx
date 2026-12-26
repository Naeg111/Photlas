import { useCallback, useEffect, useState } from 'react'
import { Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { PhotlasRecording, type RecordedTrack } from '../../native/photlasRecording'
import { formatElapsed } from '../../utils/formatElapsed'
import { Button } from '../ui/button'
import { RecordingConfirmDialog } from './RecordingConfirmDialog'
import { RecordingDialog } from './RecordingDialog'

interface RecordedTracksDialogProps {
  /** 変わったら読み直す */
  revision: number
  onClose: () => void
}

/** 消そうとしている記録。1件なら、その番号 */
type DeletionTarget = number | 'all'

/** Spec#164（3.7）: 端末に残っている記録の一覧と、その削除 */
export function RecordedTracksDialog({ revision, onClose }: Readonly<RecordedTracksDialogProps>) {
  const { t } = useTranslation()
  const { tracks, hasFailed, reload } = useRecordedTracks(revision)
  const [target, setTarget] = useState<DeletionTarget | null>(null)

  const handleDelete = async () => {
    const deleted = target
    setTarget(null)
    try {
      if (deleted === 'all') await PhotlasRecording.deleteAllTracks()
      else if (deleted !== null) await PhotlasRecording.deleteTrack({ id: deleted })
    } catch {
      toast.error(t('recording.tracks.deleteFailed'))
    }
    await reload()
  }

  return (
    <RecordingDialog title={t('recording.tracks.title')} description={t('recording.tracks.description')} onClose={onClose}>
      {hasFailed && <p role="alert" className="text-sm">{t('recording.tracks.failed')}</p>}
      {tracks?.length === 0 && <p className="text-sm text-muted-foreground">{t('recording.tracks.empty')}</p>}
      {tracks !== null && tracks.length > 0 && (
        <>
          <ul className="divide-y">
            {tracks.map((track) => (
              <RecordedTrackItem key={track.id} track={track} onDelete={() => setTarget(track.id)} />
            ))}
          </ul>
          <Button variant="outline" onClick={() => setTarget('all')}>{t('recording.tracks.deleteAll')}</Button>
        </>
      )}
      {target !== null && (
        <RecordingConfirmDialog
          title={t(target === 'all' ? 'recording.tracks.deleteAllConfirmTitle' : 'recording.tracks.deleteConfirmTitle')}
          description={t('recording.tracks.deleteConfirmDescription')}
          confirmLabel={t('common.delete')}
          onCancel={() => setTarget(null)}
          onConfirm={handleDelete}
        />
      )}
    </RecordingDialog>
  )
}

interface RecordedTrackItemProps {
  track: RecordedTrack
  onDelete: () => void
}

function RecordedTrackItem({ track, onDelete }: Readonly<RecordedTrackItemProps>) {
  const { t, i18n } = useTranslation()
  const isOngoing = track.endReason === undefined
  // 旅行先の記録も、写真と照らし合わせやすいように、記録したときの現地の時刻で出す
  const date = new Intl.DateTimeFormat(i18n.language, {
    dateStyle: 'medium', timeStyle: 'short', timeZone: track.timeZone,
  }).format(track.startedAt)

  return (
    <li className="flex items-center justify-between gap-2 py-3 text-sm">
      <div>
        <p className="font-medium">{date}</p>
        <p className="text-muted-foreground">
          {t('recording.tracks.summary', { time: formatElapsed(track.durationSeconds), points: track.pointCount })}
        </p>
        {isOngoing && <p className="text-red-600">{t('recording.tracks.recording')}</p>}
        {track.endReason && track.endReason !== 'manual' && (
          <p className="text-muted-foreground">
            {t('recording.tracks.endReason', { reason: t(`recording.endReason.${track.endReason}`) })}
          </p>
        )}
      </div>
      {!isOngoing && (
        <Button variant="ghost" size="icon" onClick={onDelete} aria-label={t('recording.tracks.delete', { date })}>
          <Trash2 className="w-4 h-4" />
        </Button>
      )}
    </li>
  )
}

function useRecordedTracks(revision: number) {
  /** 新しい順。読み込む前は null */
  const [tracks, setTracks] = useState<RecordedTrack[] | null>(null)
  const [hasFailed, setHasFailed] = useState(false)

  const reload = useCallback(async () => {
    try {
      const { tracks: loaded } = await PhotlasRecording.listTracks()
      setTracks([...loaded].sort((a, b) => b.id - a.id))
      setHasFailed(false)
    } catch {
      setTracks(null)
      setHasFailed(true)
    }
  }, [])

  useEffect(() => {
    void reload()
  }, [reload, revision])

  return { tracks, hasFailed, reload }
}
