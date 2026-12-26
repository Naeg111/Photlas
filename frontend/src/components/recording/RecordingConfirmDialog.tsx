import { useTranslation } from 'react-i18next'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '../ui/alert-dialog'

interface RecordingConfirmDialogProps {
  title: string
  description?: string
  confirmLabel: string
  onCancel: () => void
  onConfirm: () => void
}

/** Spec#164: 記録を止める・消す前などの確認。押したことは、エラーの記録に残さない */
export function RecordingConfirmDialog({
  title,
  description,
  confirmLabel,
  onCancel,
  onConfirm,
}: Readonly<RecordingConfirmDialogProps>) {
  const { t } = useTranslation()
  return (
    <AlertDialog open onOpenChange={(isOpen) => !isOpen && onCancel()}>
      <AlertDialogContent data-recording {...(!description && { 'aria-describedby': undefined })}>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          {description && <AlertDialogDescription>{description}</AlertDialogDescription>}
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm}>{confirmLabel}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
