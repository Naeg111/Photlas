import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from '../i18n'
import { filledDraft, readyDraft } from '../test/photoBatch'
import { DEVICE_TYPE_SMARTPHONE, WEATHER_CLOUDY } from '../utils/codeConstants'
import { PHOTO_CATEGORIES } from '../utils/constants'
import type { PhotoDraft } from '../utils/photoDraft'
import { PhotoDraftEditor } from './PhotoDraftEditor'

/** Spec#162 3.2・3.3: 1枚分の編集画面 */

vi.mock('./PhotoCropEditor', () => ({
  PhotoCropEditor: ({ onChange }: any) => (
    <button onClick={() => onChange({ centerX: 0.4, centerY: 0.5, zoom: 2 })}>トリミングを変える</button>
  ),
}))
vi.mock('./InlineMapPicker', () => ({ InlineMapPicker: () => <div data-testid="inline-map-picker" /> }))
vi.mock('./PhotoLocationPicker', () => ({
  PhotoLocationPicker: ({ onSelect }: any) => <button onClick={() => onSelect({ lat: 1, lng: 2 })}>場所を決める</button>,
}))

const allTags = [
  { tagId: 1, slug: 'night-view', displayName: 'イルミネーション', categoryCodes: [204], sortOrder: 1 },
  { tagId: 2, slug: 'bridge', displayName: '橋', categoryCodes: [204], sortOrder: 2 },
]

function renderEditor(draft: PhotoDraft) {
  const handlers = { onEdit: vi.fn(), onRestore: vi.fn() }
  const view = render(<PhotoDraftEditor draft={draft} allTags={allTags} {...handlers} />)
  return { ...handlers, ...view }
}

const tile = (label: string) => screen.getByText(label, { selector: 'label' })

describe('PhotoDraftEditor', () => {
  beforeEach(() => vi.clearAllMocks())

  describe('項目を直す', () => {
    it('カテゴリーは1つだけ選べ、選び直すと入れ替わる。選んでいるものを押しても変わらない', async () => {
      const { onEdit } = renderEditor(filledDraft('a'))
      await userEvent.click(tile('夜景'))
      expect(onEdit).not.toHaveBeenCalled()
      await userEvent.click(tile('動物'))
      expect(onEdit).toHaveBeenCalledWith({ category: '動物' })
      expect(screen.getByRole('checkbox', { name: '夜景' })).toBeChecked()
      expect(screen.getAllByRole('checkbox', { checked: true })).toHaveLength(1)
    })

    it('天気は、選んでいるものをもう一度押すと消せる', async () => {
      const { onEdit } = renderEditor(filledDraft('a'))
      await userEvent.click(tile('曇り'))
      expect(onEdit).toHaveBeenLastCalledWith({ weather: WEATHER_CLOUDY })
      await userEvent.click(tile('晴れ'))
      expect(onEdit).toHaveBeenLastCalledWith({ weather: null })
    })

    it('機材種別・詳細カテゴリー・場所・場所の名前・トリミングを直せる', async () => {
      const { onEdit } = renderEditor(filledDraft('a'))
      await userEvent.click(tile('スマートフォン'))
      expect(onEdit).toHaveBeenLastCalledWith({ deviceType: DEVICE_TYPE_SMARTPHONE })
      await userEvent.click(screen.getByRole('button', { name: '橋' }))
      expect(onEdit).toHaveBeenLastCalledWith({ keywordIds: [1, 2] })
      await userEvent.click(screen.getByText('場所を決める'))
      expect(onEdit).toHaveBeenLastCalledWith({ position: { lat: 1, lng: 2 } })
      fireEvent.change(screen.getByLabelText('場所の名前'), { target: { value: '東京タワー' } })
      expect(onEdit).toHaveBeenLastCalledWith({ placeName: '東京タワー' })
      await userEvent.click(screen.getByText('トリミングを変える'))
      expect(onEdit).toHaveBeenLastCalledWith({ crop: { centerX: 0.4, centerY: 0.5, zoom: 2 } })
    })

    it('キーボードでも選べる', () => {
      const { onEdit } = renderEditor(filledDraft('a'))
      fireEvent.keyDown(screen.getByRole('button', { name: '動物' }), { key: 'Enter' })
      expect(onEdit).toHaveBeenCalledWith({ category: '動物' })
    })
  })

  it('選択肢に触れたままスクロールしたら、選ぶ前の写真に戻す', () => {
    const draft = filledDraft('a')
    const { onRestore } = renderEditor(draft)
    fireEvent.pointerDown(tile('動物'))
    fireEvent.scroll(screen.getByTestId('photo-editor'))
    expect(onRestore).toHaveBeenCalledWith(draft)
  })

  it('15種類のカテゴリーを、表示言語の名前で出す', async () => {
    renderEditor(readyDraft('a'))
    expect(screen.getAllByRole('checkbox')).toHaveLength(15)
    for (const category of PHOTO_CATEGORIES) {
      expect(screen.getByRole('checkbox', { name: category })).toBeInTheDocument()
    }
  })

  describe('撮影日時とカメラの情報', () => {
    it.each([
      ['ja', '2024年12月25日 15:30'],
      ['en', 'December 25, 2024 at 15:30'],
    ])('撮影日時を、表示言語（%s）の書き方で見せる', async (language, expected) => {
      await i18n.changeLanguage(language)
      try {
        renderEditor(readyDraft('a', {}, { takenAt: '2024-12-25T15:30:00' }))
        expect(screen.getByText(expected)).toBeInTheDocument()
      } finally {
        await i18n.changeLanguage('ja')
      }
    })

    it('読み取れたカメラの情報だけを見せる', () => {
      renderEditor(readyDraft('a', {}, { cameraBody: 'Canon EOS R5', iso: 400 }))
      expect(screen.getByText('Canon EOS R5')).toBeInTheDocument()
      expect(screen.getByText('ISO 400')).toBeInTheDocument()
      expect(screen.queryByText('レンズ')).not.toBeInTheDocument()
    })
  })

  describe('場所の案内（Spec#146）', () => {
    it('GPS のある写真は、1km 以内で直せることを案内する', () => {
      renderEditor(readyDraft('a', {}, { latitude: 35, longitude: 139 }))
      expect(screen.getByText(/1km以内で微調整できます/)).toBeInTheDocument()
    })

    it('GPS から1km を超えていたら、知らせる', () => {
      renderEditor(readyDraft('a', { position: { lat: 36, lng: 139 } }, { latitude: 35, longitude: 139 }))
      expect(screen.getByText('撮影場所はGPSの位置から1km以内で指定してください')).toBeInTheDocument()
    })

    it('場所が決まっていなければ、知らせる', () => {
      renderEditor(readyDraft('a', { position: null }))
      expect(screen.getByText('場所が未指定')).toBeInTheDocument()
    })
  })

  it('AI が埋めた項目の見出しに「AI」の印を付ける', () => {
    renderEditor(filledDraft('a', { aiFilled: { category: true, weather: false, keywords: false } }))
    expect(screen.getAllByText('AI')).toHaveLength(1)
    expect(screen.getByText('AI').parentElement).toHaveTextContent('カテゴリー（必須・1つ選択）')
  })
})
