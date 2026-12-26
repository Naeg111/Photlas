import type { ReactNode } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../ui/dialog'

interface RecordingDialogProps {
  title: string
  /** 読み上げだけに使う説明。中身を読めば分かるときは要らない */
  description?: string
  onClose: () => void
  children: ReactNode
}

/**
 * Spec#164: 記録まわりの画面の、共通の枠。
 * URL を変えないので、開いたことが Google Analytics に送られない。
 * `data-recording` の中の操作は、エラーの記録にも残さない（`config/sentry.ts`）。
 */
export function RecordingDialog({ title, description, onClose, children }: Readonly<RecordingDialogProps>) {
  return (
    <Dialog open onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent
        data-recording
        className="flex max-h-[90dvh] max-w-[398px] flex-col overflow-y-auto"
        {...(!description && { 'aria-describedby': undefined })}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription className="sr-only">{description}</DialogDescription>}
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  )
}
