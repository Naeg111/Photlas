import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { toast } from 'sonner'
import { Toaster } from './sonner'

/**
 * Spec#161: ダイアログを開いているあいだも、メッセージ（トースト）が手前に見えるようにする
 */
describe('Toaster', () => {
  afterEach(() => {
    act(() => {
      toast.dismiss()
    })
    cleanup()
  })

  it('Spec#161 - アプリの要素（#root）の中ではなく、body の直下に描画する', async () => {
    // #root は position: fixed で、中の重なり順がその中に閉じ込められる。
    // ダイアログは body の直下に出るため、#root の中にあるとダイアログの裏に隠れてしまう
    const { container } = render(<Toaster />)

    act(() => {
      toast.error('写真を選べません')
    })

    const message = await screen.findByText('写真を選べません')
    expect(container).not.toContainElement(message)
    expect(message.closest('section')?.parentElement).toBe(document.body)
  })
})
