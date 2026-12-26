import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { runBackHandler } from '../hooks/useBackHandler'
import { AppNotice } from './AppNotice'
import { PlaceSearchDialog } from './PlaceSearchDialog'
import ProfileImageCropper from './ProfileImageCropper'
import { RegistrationWallOverlay } from './RegistrationWallOverlay'

const { minimizeApp } = vi.hoisted(() => ({ minimizeApp: vi.fn(async () => {}) }))
vi.mock('@capacitor/app', () => ({ App: { minimizeApp } }))
vi.mock('react-easy-crop', () => ({
  default: ({ onCropComplete }: { onCropComplete: (area: unknown, pixels: unknown) => void }) => (
    <button onClick={() => onCropComplete({}, { x: 0, y: 0, width: 1, height: 1 })}>切り抜く範囲</button>
  ),
}))

/** Spec#163: Escape キーでは閉じない、自前の重ね表示での Android の「戻る」（SPEC-0163 の 3.12）のテスト */
describe('自前の重ね表示での「戻る」', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('Spec#163 - 場所の検索は閉じる', () => {
    const handleOpenChange = vi.fn()
    render(<PlaceSearchDialog open onOpenChange={handleOpenChange} onPlaceSelect={vi.fn()} />)

    expect(runBackHandler()).toBe(true)
    expect(handleOpenChange).toHaveBeenCalledWith(false)
  })

  it('Spec#163 - 開いていない場所の検索は、「戻る」を受け持たない', () => {
    render(<PlaceSearchDialog open={false} onOpenChange={vi.fn()} onPlaceSelect={vi.fn()} />)

    expect(runBackHandler()).toBe(false)
  })

  it('Spec#163 - プロフィール画像の切り抜きはやめる。画像を作っている間は何もしない', async () => {
    const handleCancel = vi.fn()
    render(<ProfileImageCropper imageSrc="data:image/png;base64,AAAA" onCropComplete={vi.fn()} onCancel={handleCancel} />)

    expect(runBackHandler()).toBe(true)
    expect(handleCancel).toHaveBeenCalledOnce()

    await userEvent.click(screen.getByRole('button', { name: '切り抜く範囲' }))
    await userEvent.click(screen.getByRole('button', { name: '確定' }))
    expect(screen.getByTestId('cropper-loading')).toBeInTheDocument()
    expect(runBackHandler()).toBe(true)
    expect(handleCancel).toHaveBeenCalledOnce()
  })

  it.each([
    [true, true],
    [false, false],
  ])('Spec#163 - 登録の壁を出している間（%s）は、「戻る」を効かせない', (isOpen, isHandled) => {
    render(<RegistrationWallOverlay isOpen={isOpen} onClickSignUp={vi.fn()} onClickLogin={vi.fn()} onClickAbout={vi.fn()} />)

    expect(runBackHandler()).toBe(isHandled)
    expect(minimizeApp).not.toHaveBeenCalled()
  })

  it('Spec#163 - 更新のお願い・メンテナンス中では、「戻る」を効かせない', () => {
    render(<AppNotice title="メンテナンス中です" shouldBlockBack />)

    expect(runBackHandler()).toBe(true)
    expect(minimizeApp).not.toHaveBeenCalled()
  })

  it('Spec#163 - 通信できないときのお知らせでは、後ろの画面を動かさずに、アプリを裏に回す', () => {
    render(<AppNotice title="通信できませんでした" />)

    expect(runBackHandler()).toBe(true)
    expect(minimizeApp).toHaveBeenCalledOnce()
  })
})
