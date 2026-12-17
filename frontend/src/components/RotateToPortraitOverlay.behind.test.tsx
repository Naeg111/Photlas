import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PhotoLightbox } from './PhotoLightbox'
import { RotateToPortraitOverlay } from './RotateToPortraitOverlay'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './ui/dialog'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from './ui/sheet'

/**
 * 縦向きを促す案内を押しても、後ろで開いている画面が閉じないことのテスト。
 *
 * 案内は「縦に戻すと、そのままご利用いただけます」と伝えているため、書きかけの入力ごと閉じてはいけない。
 */
describe('RotateToPortraitOverlay と後ろの画面', () => {
  beforeEach(() => {
    vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => ({
      matches: true,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }) as unknown as MediaQueryList)
    vi.stubGlobal('fetch', vi.fn().mockReturnValue(new Promise(() => {})))
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  type OnOpenChange = (open: boolean) => void

  const screensBehind: Array<[string, (onOpenChange: OnOpenChange) => ReactElement]> = [
    ['ダイアログ', (onOpenChange) => (
      <Dialog open onOpenChange={onOpenChange}>
        <DialogContent>
          <DialogTitle>写真を投稿</DialogTitle>
          <DialogDescription>説明</DialogDescription>
        </DialogContent>
      </Dialog>
    )],
    ['メニュー・フィルター（Sheet）', (onOpenChange) => (
      <Sheet open onOpenChange={onOpenChange}>
        <SheetContent>
          <SheetTitle>メニュー</SheetTitle>
          <SheetDescription>説明</SheetDescription>
        </SheetContent>
      </Sheet>
    )],
    ['ライトボックス', (onOpenChange) => (
      <PhotoLightbox open onOpenChange={onOpenChange} imageUrl="https://example.com/photo.jpg" />
    )],
  ]

  it.each(screensBehind)('案内を押しても、%sは閉じない', async (_name, renderScreen) => {
    const onOpenChange = vi.fn()
    render(
      <>
        <RotateToPortraitOverlay />
        {renderScreen(onOpenChange)}
      </>,
    )

    // 画面を開いている間、body はクリックを受けない設定になる。案内が自分で受けないと、ここで押せずに失敗する
    await userEvent.click(screen.getByTestId('rotate-to-portrait-overlay'))

    expect(onOpenChange).not.toHaveBeenCalled()
  })
})
