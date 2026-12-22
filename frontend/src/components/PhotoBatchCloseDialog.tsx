import { useTranslation } from 'react-i18next'
import type { BatchPhase } from '../hooks/usePhotoBatch'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from './ui/alert-dialog'

interface PhotoBatchCloseDialogProps {
  open: boolean
  phase: BatchPhase
  /** まだ投稿できていない写真の枚数 */
  restCount: number
  onCancel: () => void
  onConfirm: () => void
}

/** Spec#162 3.19: 投稿画面を途中で閉じるときの確認。段階によって、失うものが違うので文を変える */
export function PhotoBatchCloseDialog({
  open,
  phase,
  restCount,
  onCancel,
  onConfirm,
}: Readonly<PhotoBatchCloseDialogProps>) {
  const { t } = useTranslation()
  const isSending = phase === 'sending'

  const getTitle = (): string => {
    if (isSending) return t('photoBatch.stopSending.title')
    if (phase === 'leftover') return t('photoBatch.discardRest.title', { count: restCount })
    return t('photoBatch.discard.title')
  }

  return (
    <AlertDialog open={open} onOpenChange={(isOpen) => !isOpen && onCancel()}>
      <AlertDialogContent {...(!isSending && { 'aria-describedby': undefined })}>
        <AlertDialogHeader>
          <AlertDialogTitle>{getTitle()}</AlertDialogTitle>
          {isSending && <AlertDialogDescription>{t('photoBatch.stopSending.description')}</AlertDialogDescription>}
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('common.back')}</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm}>
            {t(isSending ? 'photoBatch.stopSending.action' : 'photoBatch.discard.action')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
