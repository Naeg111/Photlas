import { act, cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from './sheet'
import { Toaster } from './sonner'

/**
 * Spec#161: メニューやフィルター（Sheet）の手前に出るメッセージ（トースト）を押しても、閉じないようにする
 */
// jsdom には、sonner がスワイプの検出に使う関数がない
Element.prototype.setPointerCapture ??= vi.fn()

describe('Sheet とメッセージ（トースト）', () => {
  afterEach(() => {
    act(() => {
      toast.dismiss()
    })
    cleanup()
  })

  function renderSheet(onInteractOutside?: () => void) {
    const onOpenChange = vi.fn()
    render(
      <>
        <Toaster />
        <Sheet open onOpenChange={onOpenChange}>
          <SheetContent onInteractOutside={onInteractOutside}>
            <SheetTitle>メニュー</SheetTitle>
            <SheetDescription>説明</SheetDescription>
          </SheetContent>
        </Sheet>
      </>,
    )
    return onOpenChange
  }

  it('Spec#161 - メッセージを押しても、Sheet は閉じない', async () => {
    const onOpenChange = renderSheet()
    act(() => {
      toast.error('写真を選べません')
    })

    await userEvent.click(await screen.findByText('写真を選べません'))

    expect(onOpenChange).not.toHaveBeenCalled()
  })

  it('Sheet の外側を押すと、これまでどおり閉じる', async () => {
    const onOpenChange = renderSheet()

    await userEvent.click(document.querySelector('[data-slot="sheet-overlay"]')!)

    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('呼び出し側が渡した onInteractOutside も、これまでどおり呼ばれる', async () => {
    const handleInteractOutside = vi.fn()
    renderSheet(handleInteractOutside)

    await userEvent.click(document.querySelector('[data-slot="sheet-overlay"]')!)

    expect(handleInteractOutside).toHaveBeenCalled()
  })
})
