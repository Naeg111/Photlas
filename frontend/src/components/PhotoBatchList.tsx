import { useLayoutEffect, useRef } from 'react'
import type { MutableRefObject } from 'react'
import { useTranslation } from 'react-i18next'
import type { PhotoBatch } from '../hooks/usePhotoBatch'
import { useTapUndo } from '../hooks/useTapUndo'
import { hasAiFilledField } from '../utils/photoDraft'
import { DialogScrollArea } from './DialogScrollArea'
import type { KeywordTag } from './KeywordSection'
import { PhotoBulkInput } from './PhotoBulkInput'
import { PhotoDraftCard } from './PhotoDraftCard'
import { PhotoSelectArea } from './PhotoSelectArea'

interface PhotoBatchListProps {
  batch: PhotoBatch
  allTags: KeywordTag[]
  /** 編集画面から戻ったときに、元の位置まで戻すためのスクロール位置 */
  scrollTopRef: MutableRefObject<number>
  onEdit: (id: string) => void
  onOpenMap: (id: string) => void
}

/** Spec#162 3.2: 選んだ写真の一覧 */
export function PhotoBatchList({ batch, allTags, scrollTopRef, onEdit, onOpenMap }: Readonly<PhotoBatchListProps>) {
  const { t } = useTranslation()
  const { phase, drafts } = batch
  const { rememberUndo, scrollHandlers } = useTapUndo()
  const scrollRef = useRestoredScroll(scrollTopRef, phase === 'confirm')

  const handleScroll = () => {
    scrollTopRef.current = scrollRef.current?.scrollTop ?? 0
    scrollHandlers.onScroll()
  }

  return (
    <DialogScrollArea ref={scrollRef} data-testid="photo-list" {...scrollHandlers} onScroll={handleScroll}>
      <div className="space-y-4">
        {phase === 'confirm' && (
          <p className="font-medium">
            {t(drafts.some(hasAiFilledField) ? 'photoBatch.confirmAiTitle' : 'photoBatch.confirmTitle')}
          </p>
        )}
        {phase === 'input' && (
          <PhotoSelectArea
            hasPhotos={drafts.length > 0}
            isLoading={batch.isQuotaLoading || batch.isReading}
            isDisabled={!batch.canSelect}
            remaining={batch.remaining}
            onSelect={(files) => void batch.selectFiles(files)}
            onPick={batch.canPickFromDevice ? () => void batch.pickPhotos() : undefined}
          />
        )}
        {drafts.length > 0 && (
          <>
            <PhotoBulkInput
              allTags={allTags}
              isDeviceTypeShown={phase === 'input'}
              isDisabled={batch.isLocked}
              rememberUndo={rememberUndo}
              onApply={batch.applyCommon}
            />
            <ul className="space-y-3">
              {drafts.map((draft) => (
                <PhotoDraftCard
                  key={draft.id}
                  draft={draft}
                  phase={phase}
                  isLocked={batch.isLocked}
                  allTags={allTags}
                  onEdit={() => onEdit(draft.id)}
                  onOpenMap={() => onOpenMap(draft.id)}
                  onRemove={() => batch.removePhoto(draft.id)}
                  onResend={() => void batch.resend(draft.id)}
                />
              ))}
            </ul>
          </>
        )}
      </div>
    </DialogScrollArea>
  )
}

/** 一覧に戻ったら元の位置に、確認の段階に進んだら先頭（確かめてほしいことの見出し）にスクロールする */
function useRestoredScroll(scrollTopRef: MutableRefObject<number>, isConfirm: boolean) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const wasConfirmRef = useRef(isConfirm)

  useLayoutEffect(() => {
    if (isConfirm && !wasConfirmRef.current) scrollTopRef.current = 0
    wasConfirmRef.current = isConfirm
    if (scrollRef.current) scrollRef.current.scrollTop = scrollTopRef.current
  }, [isConfirm, scrollTopRef])

  return scrollRef
}
