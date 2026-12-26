import { useState } from 'react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { isSureMatch, type PhotoMatching } from '../../hooks/usePhotoMatching'
import type { ClockOption, ClockQuestion } from '../../native/photoMatching'
import type { PhotoDraft } from '../../utils/photoDraft'
import { DialogScrollArea } from '../DialogScrollArea'
import { PhotoLocationPicker } from '../PhotoLocationPicker'
import { RecordingConfirmDialog } from '../recording/RecordingConfirmDialog'
import { Button } from '../ui/button'
import { DialogHeader, DialogTitle } from '../ui/dialog'
import { ClockQuestionView } from './ClockQuestionView'
import { MatchReview } from './MatchReview'

interface PhotoMatchingScreenProps {
  matching: PhotoMatching
}

/**
 * Spec#165: 投稿画面の一覧の前に出す、カメラの時計の質問と、撮影場所の確認。
 * 投稿画面と同じダイアログの中身を入れ替えて出す。
 */
export function PhotoMatchingScreen({ matching }: Readonly<PhotoMatchingScreenProps>) {
  const { t } = useTranslation()
  const { question } = matching
  return (
    <>
      {question ? <QuestionScreen matching={matching} question={question} /> : <ReviewScreen matching={matching} />}
      {matching.isDiscardAsked && (
        <RecordingConfirmDialog
          title={t('photoMatch.discard.title', { count: matching.pending.length })}
          confirmLabel={t('photoMatch.discard.action')}
          onCancel={matching.cancelClose}
          onConfirm={matching.discardAll}
        />
      )}
    </>
  )
}

function QuestionScreen({ matching, question }: Readonly<{ matching: PhotoMatching; question: ClockQuestion }>) {
  const { t } = useTranslation()
  return (
    <>
      <Header title={t('photoMatch.clock.title')} />
      <DialogScrollArea>
        <p className="mb-4 text-sm">{t('photoMatch.clock.question')}</p>
        <ClockQuestionView
          question={question}
          photos={matching.findPhotos(question.photoIds)}
          isDisabled={matching.isMatching}
          onSelect={(option) => void matching.answerQuestion(option)}
        />
      </DialogScrollArea>
      <Footer>
        <Button
          variant="outline"
          className="flex-1"
          disabled={matching.isMatching}
          onClick={() => void matching.answerQuestion(null)}
        >
          {t('photoMatch.clock.unknown')}
        </Button>
      </Footer>
    </>
  )
}

/** 確認の中で見せている画面。map は写真1枚の場所を直す地図、clock はカメラの時計の選び直し */
type ReviewView = { kind: 'list' | 'clock' } | { kind: 'map'; photoId: string }

function ReviewScreen({ matching }: Readonly<PhotoMatchingScreenProps>) {
  const [view, setView] = useState<ReviewView>({ kind: 'list' })
  const showList = () => setView({ kind: 'list' })
  const editing = view.kind === 'map' ? matching.pending.find((draft) => draft.id === view.photoId) : undefined
  const isListShown = !editing && view.kind !== 'clock'

  return (
    <>
      {/* 隠すだけにして、スクロールの位置と、読み込んだ地図の画像を残す */}
      <div hidden={!isListShown} className="contents">
        <ReviewList
          matching={matching}
          isShown={isListShown}
          onEdit={(photoId) => setView({ kind: 'map', photoId })}
          onReselectClock={() => setView({ kind: 'clock' })}
        />
      </div>
      {editing && <LocationScreen matching={matching} draft={editing} onClose={showList} />}
      {view.kind === 'clock' && <ReselectScreen matching={matching} onClose={showList} />}
    </>
  )
}

interface ReviewListProps extends PhotoMatchingScreenProps {
  isShown: boolean
  onEdit: (id: string) => void
  onReselectClock: () => void
}

function ReviewList({ matching, isShown, onEdit, onReselectClock }: Readonly<ReviewListProps>) {
  const { t } = useTranslation()
  return (
    <>
      {/* ダイアログの名前になる見出しは、見せている画面の1つだけにする */}
      {isShown && <Header title={t('photoMatch.review.title')} />}
      <DialogScrollArea>
        <MatchReview matching={matching} onEdit={onEdit} onReselectClock={onReselectClock} />
      </DialogScrollArea>
      <Footer>
        <Button variant="outline" className="flex-1" onClick={matching.requestClose}>{t('common.close')}</Button>
        <Button className="flex-1" disabled={!matching.pending.some(isSureMatch)} onClick={matching.confirmSure}>
          {t('photoMatch.review.confirmAll')}
        </Button>
      </Footer>
    </>
  )
}

interface ReviewSubScreenProps extends PhotoMatchingScreenProps {
  onClose: () => void
}

function LocationScreen({ matching, draft, onClose }: Readonly<ReviewSubScreenProps & { draft: PhotoDraft }>) {
  const { t } = useTranslation()
  return (
    <>
      <Header title={t('photoBatch.setLocationOnMap')} />
      <DialogScrollArea>
        <PhotoLocationPicker
          position={draft.position}
          onSelect={(position) => {
            matching.movePin(draft.id, position)
            onClose()
          }}
        />
      </DialogScrollArea>
      <Footer>
        <Button variant="outline" className="flex-1" onClick={onClose}>{t('photoBatch.backToList')}</Button>
      </Footer>
    </>
  )
}

function ReselectScreen({ matching, onClose }: Readonly<ReviewSubScreenProps>) {
  const { t } = useTranslation()
  const handleSelect = async (choice: ClockQuestion, option: ClockOption) => {
    if (!option.isSelected) await matching.reselectClock(choice, option)
    onClose()
  }
  return (
    <>
      <Header title={t('photoMatch.clock.title')} />
      <DialogScrollArea>
        <p className="mb-4 text-sm">{t('photoMatch.clock.question')}</p>
        <div className="space-y-6">
          {matching.clockChoices.map((choice) => (
            <ClockQuestionView
              key={choice.id}
              question={choice}
              photos={matching.findPhotos(choice.photoIds)}
              isDisabled={matching.isMatching}
              onSelect={(option) => void handleSelect(choice, option)}
            />
          ))}
        </div>
      </DialogScrollArea>
      <Footer>
        <Button variant="outline" className="flex-1" disabled={matching.isMatching} onClick={onClose}>
          {t('common.close')}
        </Button>
      </Footer>
    </>
  )
}

function Header({ title }: Readonly<{ title: string }>) {
  return (
    <DialogHeader className="shrink-0 px-6 pb-2 pt-6">
      <DialogTitle>{title}</DialogTitle>
    </DialogHeader>
  )
}

function Footer({ children }: Readonly<{ children: ReactNode }>) {
  return <div className="flex shrink-0 gap-3 border-t px-6 py-4">{children}</div>
}
