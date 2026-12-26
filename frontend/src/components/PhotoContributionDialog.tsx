import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLeaveGuard } from '../hooks/useLeaveGuard'
import { usePhotoBatch, type PhotoBatch, type UsePhotoBatchOptions } from '../hooks/usePhotoBatch'
import { fetchTags } from '../utils/tagsApi'
import { DialogScrollArea } from './DialogScrollArea'
import type { KeywordTag } from './KeywordSection'
import { PhotoMatchingScreen } from './matching/PhotoMatchingScreen'
import { PhotoBatchCloseDialog } from './PhotoBatchCloseDialog'
import { PhotoBatchList } from './PhotoBatchList'
import { PhotoDraftEditor } from './PhotoDraftEditor'
import { PhotoLocationPicker } from './PhotoLocationPicker'
import { Button } from './ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './ui/dialog'

type PostingCallbacks = Pick<UsePhotoBatchOptions, 'onUnauthorized' | 'onPhotosPosted'>

interface PhotoContributionDialogProps extends PostingCallbacks {
  open: boolean
  onOpenChange: (open: boolean) => void
}

/** 今見せている画面。編集（edit）と地図（map）は、一覧の写真1枚について開く */
type View = { kind: 'list' } | { kind: 'edit' | 'map'; photoId: string }

const LIST_VIEW: View = { kind: 'list' }

const TITLE_KEYS: Readonly<Record<View['kind'], string>> = {
  list: 'photo.contributeTitle',
  edit: 'photoBatch.editTitle',
  map: 'photoBatch.setLocationOnMap',
}

/**
 * 写真の投稿画面（Spec#162: 1回に20枚まで）。
 *
 * 閉じたら解析と送信を止め、入力した内容も破棄するため、開いているあいだだけ中身を作る。
 */
export function PhotoContributionDialog({ open, ...props }: Readonly<PhotoContributionDialogProps>) {
  return open ? <PhotoContributionScreen {...props} /> : null
}

function PhotoContributionScreen({
  onOpenChange,
  onUnauthorized,
  onPhotosPosted,
}: Readonly<Omit<PhotoContributionDialogProps, 'open'>>) {
  const { t } = useTranslation()
  const allTags = useKeywordTags()
  // Spec#163: 閉じたあとに続けてすること（リンクから開く画面へ移るなど）
  const proceedAfterCloseRef = useRef<(() => void) | null>(null)
  const close = () => {
    onOpenChange(false)
    proceedAfterCloseRef.current?.()
  }
  const batch = usePhotoBatch({ allTags, onFinished: close, onUnauthorized, onPhotosPosted })
  const { phase, drafts, matching } = batch

  const [view, setView] = useState<View>(LIST_VIEW)
  const [isCloseRequested, setIsCloseRequested] = useState(false)
  const listScrollTopRef = useRef(0)

  // 写真がない・すべて完了した・停止中のときは、閉じても失うものがない
  const hasPhotos = drafts.length > 0 || matching.isActive
  const isSafeToClose = !hasPhotos || phase === 'finished' || phase === 'suspended'
  const selectedPhoto = view.kind === 'list' ? undefined : drafts.find((draft) => draft.id === view.photoId)
  const showList = () => setView(LIST_VIEW)

  const requestClose = (proceedAfterClose: (() => void) | null = null) => {
    proceedAfterCloseRef.current = proceedAfterClose
    if (isSafeToClose) close()
    else setIsCloseRequested(true)
  }
  useLeaveGuard(requestClose)

  const cancelClose = () => {
    proceedAfterCloseRef.current = null
    setIsCloseRequested(false)
  }

  return (
    <Dialog open onOpenChange={() => (matching.isActive ? matching.requestClose() : requestClose())}>
      <DialogContent
        // 撮影場所の推定まわりの操作は、エラーの記録に残さない（config/sentry.ts）
        data-recording={matching.isActive || undefined}
        {...(matching.isActive && { 'aria-describedby': undefined })}
        className="max-h-[90vh]"
        style={{ display: 'flex', flexDirection: 'column', padding: 0, overflow: 'hidden', maxHeight: '90dvh' }}
        onOpenAutoFocus={(event) => event.preventDefault()}
      >
        {matching.isActive ? (
          <PhotoMatchingScreen matching={matching} />
        ) : (
          <>
            <DialogHeader className="shrink-0 px-6 pb-2 pt-6">
              <DialogTitle>{t(TITLE_KEYS[selectedPhoto ? view.kind : 'list'])}</DialogTitle>
              <DialogDescription className="sr-only">{t('photo.contributeDescription')}</DialogDescription>
            </DialogHeader>

            {phase === 'suspended' && (
              <DialogScrollArea>
                <p className="py-8 text-center">{t('errors.ACCOUNT_SUSPENDED')}</p>
              </DialogScrollArea>
            )}
            {phase !== 'suspended' && !selectedPhoto && (
              <PhotoBatchList
                batch={batch}
                allTags={allTags}
                scrollTopRef={listScrollTopRef}
                onEdit={(photoId) => setView({ kind: 'edit', photoId })}
                onOpenMap={(photoId) => setView({ kind: 'map', photoId })}
              />
            )}
            {selectedPhoto && view.kind === 'edit' && (
              <PhotoDraftEditor
                draft={selectedPhoto}
                allTags={allTags}
                onEdit={(edit) => batch.editDraft(selectedPhoto.id, edit)}
                onRestore={batch.replaceDraft}
              />
            )}
            {selectedPhoto && view.kind === 'map' && (
              <DialogScrollArea>
                <PhotoLocationPicker
                  position={selectedPhoto.position}
                  onSelect={(position) => {
                    batch.editDraft(selectedPhoto.id, { position })
                    showList()
                  }}
                />
              </DialogScrollArea>
            )}

            <div className="flex shrink-0 gap-3 border-t px-6 py-4">
              {selectedPhoto ? (
                <Button variant="outline" className="flex-1" onClick={showList}>
                  {t('photoBatch.backToList')}
                </Button>
              ) : (
                <ListActions batch={batch} onClose={() => requestClose()} />
              )}
            </div>
          </>
        )}

        <PhotoBatchCloseDialog
          open={isCloseRequested && !isSafeToClose}
          phase={phase}
          restCount={drafts.filter((draft) => draft.status !== 'completed').length}
          onCancel={cancelClose}
          onConfirm={close}
        />
      </DialogContent>
    </Dialog>
  )
}

/** 一覧の下のボタン。送信のあとに写真が残ったときは、カードごとに送り直すので「閉じる」だけにする */
function ListActions({ batch, onClose }: Readonly<{ batch: PhotoBatch; onClose: () => void }>) {
  const { t } = useTranslation()
  const { phase } = batch
  if (phase === 'leftover' || phase === 'suspended') {
    return (
      <Button variant="outline" className="flex-1" onClick={onClose}>
        {t('common.close')}
      </Button>
    )
  }

  const { label, isEnabled, run } = {
    input: { label: 'photo.post', isEnabled: batch.canPost, run: batch.post },
    analyzing: { label: 'photoBatch.status.analyzing', isEnabled: false, run: batch.post },
    confirm: { label: 'photoBatch.submit', isEnabled: batch.canSubmit, run: batch.submit },
    sending: { label: 'photoBatch.status.sending', isEnabled: false, run: batch.submit },
    finished: { label: 'photoBatch.status.completed', isEnabled: false, run: batch.submit },
  }[phase]
  return (
    <>
      <Button variant="outline" className="flex-1" onClick={onClose}>
        {t('common.cancel')}
      </Button>
      <Button className="flex-1" onClick={() => void run()} disabled={!isEnabled}>
        {t(label)}
      </Button>
    </>
  )
}

/** Spec#135: 詳細カテゴリーの一覧。取れなくても、AI の提案だけで投稿できるので、エラーは出さない */
function useKeywordTags(): KeywordTag[] {
  const { i18n } = useTranslation()
  const [tags, setTags] = useState<KeywordTag[]>([])
  useEffect(() => {
    const controller = new AbortController()
    fetchTags(i18n.language, { signal: controller.signal })
      .then((response) => setTags(response.tags))
      .catch(() => {})
    return () => controller.abort()
  }, [i18n.language])
  return tags
}
