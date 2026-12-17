import { act, cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './dialog'
import { Toaster } from './sonner'

/**
 * Spec#161: ダイアログの手前に出るメッセージ（トースト）を押しても、ダイアログが閉じないようにする
 */
// jsdom には、sonner がスワイプの検出に使う関数がない
Element.prototype.setPointerCapture ??= vi.fn()

describe('Dialog とメッセージ（トースト）', () => {
  afterEach(() => {
    act(() => {
      toast.dismiss()
    })
    cleanup()
  })

  function renderDialog(onInteractOutside?: () => void) {
    const onOpenChange = vi.fn()
    render(
      <>
        <Toaster />
        <Dialog open onOpenChange={onOpenChange}>
          <DialogContent onInteractOutside={onInteractOutside}>
            <DialogTitle>写真を投稿</DialogTitle>
            <DialogDescription>説明</DialogDescription>
          </DialogContent>
        </Dialog>
      </>,
    )
    return onOpenChange
  }

  it('Spec#161 - メッセージを押しても、ダイアログは閉じない', async () => {
    const onOpenChange = renderDialog()
    act(() => {
      toast.error('写真を選べません')
    })

    await userEvent.click(await screen.findByText('写真を選べません'))

    expect(onOpenChange).not.toHaveBeenCalled()
  })

  it('ダイアログの外側を押すと、これまでどおり閉じる', async () => {
    const onOpenChange = renderDialog()

    await userEvent.click(document.querySelector('[data-slot="dialog-overlay"]')!)

    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('呼び出し側が渡した onInteractOutside も、これまでどおり呼ばれる', async () => {
    const handleInteractOutside = vi.fn()
    renderDialog(handleInteractOutside)

    await userEvent.click(document.querySelector('[data-slot="dialog-overlay"]')!)

    expect(handleInteractOutside).toHaveBeenCalled()
  })
})
