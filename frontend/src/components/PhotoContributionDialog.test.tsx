import { render, screen, waitFor, act } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { toast } from 'sonner'
import i18n from '../i18n'
import { PhotoContributionDialog } from './PhotoContributionDialog'
import type { ExifData } from '../utils/extractExif'
import { acceptedExif } from '../test/exifResult'
import { ApiError } from '../utils/apiClient'
import { _resetRateLimitNotifyDebounce } from '../utils/notifyIfRateLimited'
import { getLastPickedLocation, setLastPickedLocation, clearLastPickedLocation } from '../utils/lastPickedLocation'

// sonner (toast) のモック
vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), {
    error: vi.fn(),
    success: vi.fn(),
  }),
}))

/**
 * PhotoContributionDialog コンポーネントのテスト
 * Spec#27: パネル・ダイアログ群の移行
 *
 * 写真投稿ダイアログ - design-assetsベースでS3 Presigned URL連携を統合
 */

// motion/react のモック
vi.mock('motion/react', () => ({
  motion: {
    div: ({ children, ...props }: any) => <div {...props}>{children}</div>,
  },
  AnimatePresence: ({ children }: any) => <>{children}</>,
}))

// react-map-gl のモック（InlineMapPickerの依存）
vi.mock('react-map-gl', () => ({
  default: ({ children }: any) => <div data-testid="mapbox-map">{children}</div>,
  Map: ({ children }: any) => <div data-testid="mapbox-map">{children}</div>,
  Marker: ({ children }: any) => <div>{children}</div>,
}))

// @mapbox/search-js-core のモック
vi.mock('@mapbox/search-js-core', () => ({
  SearchBoxCore: vi.fn(() => ({
    suggest: vi.fn().mockResolvedValue({ suggestions: [] }),
    retrieve: vi.fn().mockResolvedValue({ features: [] }),
  })),
  SessionToken: vi.fn(),
}))

// extractExif のモック
const mockExtractExif = vi.fn()
vi.mock('../utils/extractExif', () => ({
  extractExif: (...args: unknown[]) => mockExtractExif(...args),
}))

// react-easy-crop のモック（Spec#49）
// Spec#131 Cycle2: 渡された objectFit を data 属性に記録して
// テストから検証できるようにする
// Spec#131（モバイル枠表示修正）: cropSize と onMediaLoaded をテストから
// 検証・発火できるように拡張
// Spec#131（z-index 修正）: style.cropAreaStyle も捕捉し、iOS Safari の
// GPU compositing 順を上書きするための zIndex 指定をテストで検証
// Spec#131（will-change 解除）: style.mediaStyle も捕捉し、画像の GPU
// レイヤー昇格を抑止するための willChange='auto' 指定をテストで検証
let lastCropperCropSize: { width: number; height: number } | undefined
let lastCropperStyle: {
  cropAreaStyle?: Record<string, unknown>
  mediaStyle?: Record<string, unknown>
} | undefined
vi.mock('react-easy-crop', () => ({
  default: ({ onCropComplete, onMediaLoaded, zoom, objectFit, cropSize, style }: {
    onCropComplete: (croppedArea: unknown, croppedAreaPixels: unknown) => void
    onMediaLoaded?: (mediaSize: {
      width: number
      height: number
      naturalWidth: number
      naturalHeight: number
    }) => void
    zoom: number
    objectFit?: string
    cropSize?: { width: number; height: number }
    style?: {
      cropAreaStyle?: Record<string, unknown>
      mediaStyle?: Record<string, unknown>
    }
  }) => {
    lastCropperCropSize = cropSize
    lastCropperStyle = style
    return (
      <div
        data-testid="cropper-component"
        data-object-fit={objectFit ?? ''}
        data-crop-size-width={cropSize?.width ?? ''}
        data-crop-size-height={cropSize?.height ?? ''}
      >
        <button
          data-testid="mock-crop-trigger"
          onClick={() =>
            onCropComplete(
              { x: 10, y: 20, width: 60, height: 60 },
              { x: 100, y: 200, width: 600, height: 600 }
            )
          }
        >
          Mock Crop
        </button>
        <button
          data-testid="mock-media-loaded"
          onClick={() =>
            onMediaLoaded?.({
              // モバイル想定: コンテナ 327×320 にポートレート画像が
              // contain で描画されたケース。短辺 = 240.5 → 端数あり。
              width: 240.5,
              height: 320,
              naturalWidth: 3000,
              naturalHeight: 4000,
            })
          }
        >
          Mock Media Loaded
        </button>
        <span data-testid="crop-zoom">{zoom}</span>
      </div>
    )
  },
}))

// InlineMapPickerのモック（EXIF GPS テスト用にpositionを追跡）
let lastMapPickerPosition: { lat: number; lng: number } | null = null
// Spec#158: 能動選択通知（onUserPositionChange）をテストから発火できるよう捕捉
let capturedOnUserPositionChange: ((pos: { lat: number; lng: number }) => void) | undefined
vi.mock('./InlineMapPicker', () => ({
  InlineMapPicker: ({ position, onUserPositionChange }: { position: { lat: number; lng: number } | null; onUserPositionChange?: (pos: { lat: number; lng: number }) => void }) => {
    lastMapPickerPosition = position
    capturedOnUserPositionChange = onUserPositionChange
    return (
      <div data-testid="inline-map-picker">
        {position && (
          <span data-testid="map-position">
            緯度: {position.lat.toFixed(4)}, 経度: {position.lng.toFixed(4)}
          </span>
        )}
      </div>
    )
  },
}))

// URL.createObjectURLのモック
const mockCreateObjectURL = vi.fn(() => 'blob:mock-url')
const mockRevokeObjectURL = vi.fn()
global.URL.createObjectURL = mockCreateObjectURL
global.URL.revokeObjectURL = mockRevokeObjectURL

describe('PhotoContributionDialog', () => {
  const defaultProps = {
    open: true,
    onOpenChange: vi.fn(),
    onSubmit: vi.fn(),
  }

  beforeEach(() => {
    vi.clearAllMocks()
    mockExtractExif.mockResolvedValue(acceptedExif())
    _resetRateLimitNotifyDebounce()
    // Spec#158: モジュールレベルの記憶がテスト間で漏れないよう毎回クリア
    clearLastPickedLocation()
    capturedOnUserPositionChange = undefined
  })

  describe('UI Elements - UI要素', () => {
    it('renders dialog when open prop is true', () => {
      render(<PhotoContributionDialog {...defaultProps} />)

      expect(screen.getByRole('dialog')).toBeInTheDocument()
    })

    it('does not render dialog when open prop is false', () => {
      render(<PhotoContributionDialog {...defaultProps} open={false} />)

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })

    it('renders dialog title', () => {
      render(<PhotoContributionDialog {...defaultProps} />)

      expect(screen.getByRole('heading', { name: '写真を投稿' })).toBeInTheDocument()
    })

    it('renders photo selection area', () => {
      render(<PhotoContributionDialog {...defaultProps} />)

      expect(screen.getByText('写真（必須）')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: '写真を選択' })).toBeInTheDocument()
    })

    it('renders file format information', () => {
      render(<PhotoContributionDialog {...defaultProps} />)

      expect(screen.getByText('JPEG、PNG、HEIC（最大100MB）')).toBeInTheDocument()
    })

    it('Spec#93 追加対応: 英語の設定では、ファイル形式と上限サイズが英語で表示される', async () => {
      await i18n.changeLanguage('en')
      try {
        render(<PhotoContributionDialog {...defaultProps} />)

        expect(screen.getByText('JPEG, PNG, HEIC (max 100MB)')).toBeInTheDocument()
        expect(screen.queryByText(/JPEG、PNG、HEIC/)).not.toBeInTheDocument()
      } finally {
        await i18n.changeLanguage('ja')
      }
    })

    it('Spec#74 - タイトル入力フィールドが表示されない', () => {
      render(<PhotoContributionDialog {...defaultProps} />)

      expect(screen.queryByText('タイトル')).not.toBeInTheDocument()
      expect(screen.queryByPlaceholderText(/夕暮れの東京タワー/)).not.toBeInTheDocument()
    })

    it('renders location selection area', () => {
      render(<PhotoContributionDialog {...defaultProps} />)

      expect(screen.getByText('撮影場所（必須）')).toBeInTheDocument()
    })

    it('renders category selection area', () => {
      render(<PhotoContributionDialog {...defaultProps} />)

      expect(screen.getByText(/カテゴリー（必須/)).toBeInTheDocument()
    })

    it('「場所の名前」ラベルが表示される', () => {
      render(<PhotoContributionDialog {...defaultProps} />)

      expect(screen.getByText('場所の名前')).toBeInTheDocument()
    })

    it('場所の名前の入力欄に正しいプレースホルダーが表示される', () => {
      render(<PhotoContributionDialog {...defaultProps} />)

      expect(screen.getByPlaceholderText('例：東京スカイツリー、富士山')).toBeInTheDocument()
    })

    it('位置情報の自動設定に関する説明が表示される', () => {
      render(<PhotoContributionDialog {...defaultProps} />)

      const label = screen.getByText('写真に位置情報が登録されている場合は自動で設定されます')
      expect(label).toBeInTheDocument()
      // 文字色が「地図をドラッグして...」と同じtext-gray-500であること
      expect(label.className).toContain('text-gray-500')
    })

    it('renders all 15 genre options', () => {
      render(<PhotoContributionDialog {...defaultProps} />)

      // Spec#159: 星空→星に改名、レジャー・施設(215)を追加（「その他」は機材種別と重複のため getAllByText で別途確認）
      const categories = ['自然風景', '街並み', '建造物', '夜景', 'グルメ', '植物', '動物', '野鳥', '自動車', 'バイク', '鉄道', '飛行機', '星', 'レジャー・施設']
      categories.forEach(category => {
        expect(screen.getByText(category)).toBeInTheDocument()
      })
      // 「その他」はカテゴリと機材種別の両方に存在するため、getAllByTextで確認
      expect(screen.getAllByText('その他').length).toBeGreaterThanOrEqual(1)
    })

    it('カテゴリー名は言語設定に追従して翻訳される（日本語→英語）', async () => {
      render(<PhotoContributionDialog {...defaultProps} />)
      // 既定(ja) では日本語カテゴリー名
      expect(screen.getByText('自然風景')).toBeInTheDocument()

      try {
        await act(async () => { await i18n.changeLanguage('en') })
        expect(screen.queryByText('自然風景')).not.toBeInTheDocument()
        expect(screen.getByText('Nature')).toBeInTheDocument()
        expect(screen.getByText('Cityscape')).toBeInTheDocument()
      } finally {
        // 後続テストは日本語前提のため必ず戻す
        await act(async () => { await i18n.changeLanguage('ja') })
      }
    })

    it('renders cancel button', () => {
      render(<PhotoContributionDialog {...defaultProps} />)

      expect(screen.getByRole('button', { name: 'キャンセル' })).toBeInTheDocument()
    })

    it('renders submit button', () => {
      render(<PhotoContributionDialog {...defaultProps} />)

      expect(screen.getByRole('button', { name: '投稿する' })).toBeInTheDocument()
    })

  })

  describe('Photo Selection - 写真選択', () => {
    it('displays preview when file is selected', async () => {
      const user = userEvent.setup()
      render(<PhotoContributionDialog {...defaultProps} />)

      const file = new File(['test'], 'test.jpg', { type: 'image/jpeg' })
      const input = document.querySelector('input[type="file"]') as HTMLInputElement

      await user.upload(input, file)

      await waitFor(() => {
        expect(screen.getByTestId('photo-crop-area')).toBeInTheDocument()
      })
    })

    it('shows remove button when photo is selected', async () => {
      const user = userEvent.setup()
      render(<PhotoContributionDialog {...defaultProps} />)

      const file = new File(['test'], 'test.jpg', { type: 'image/jpeg' })
      const input = document.querySelector('input[type="file"]') as HTMLInputElement

      await user.upload(input, file)

      await waitFor(() => {
        // 削除ボタン（Xアイコン）が表示される
        const removeButton = screen.getByRole('button', { name: /削除|remove/i }) ||
                            document.querySelector('button[class*="destructive"]')
        expect(removeButton).toBeInTheDocument()
      })
    })
  })

  describe('Category Selection - カテゴリ選択', () => {
    it('allows selecting a category', async () => {
      const user = userEvent.setup()
      render(<PhotoContributionDialog {...defaultProps} />)

      const categoryButton = screen.getByText('自然風景').closest('div[class*="cursor-pointer"]') ||
                            screen.getByLabelText('風景')

      if (categoryButton) {
        await user.click(categoryButton)
      }

      // カテゴリが選択されていることを確認（チェックボックスの状態）
      const checkbox = screen.getByRole('checkbox', { name: /自然風景/ })
      expect(checkbox).toBeChecked()
    })

    it('Spec#159 ②: カテゴリーは単一選択（2つ目を選ぶと1つ目が外れる）', async () => {
      const user = userEvent.setup()
      render(<PhotoContributionDialog {...defaultProps} />)

      const landscapeDiv = screen.getByText('自然風景').closest('div[class*="cursor-pointer"]')
      const cityDiv = screen.getByText('街並み').closest('div[class*="cursor-pointer"]')

      if (landscapeDiv) await user.click(landscapeDiv)
      if (cityDiv) await user.click(cityDiv)

      // 単一選択: 後から選んだ「街並み」だけが選択され、「自然風景」は外れる
      await waitFor(() => {
        const landscapeCheckbox = screen.getByRole('checkbox', { name: /自然風景/ })
        const cityCheckbox = screen.getByRole('checkbox', { name: /街並み/ })
        expect(landscapeCheckbox).not.toBeChecked()
        expect(cityCheckbox).toBeChecked()
      })
    })

    it('Spec#159 ②: 3カテゴリーを順に選ぶと最後の1つだけが選択される', async () => {
      const user = userEvent.setup()
      render(<PhotoContributionDialog {...defaultProps} />)

      const landscapeDiv = screen.getByText('自然風景').closest('div[class*="cursor-pointer"]')!
      const cityDiv = screen.getByText('街並み').closest('div[class*="cursor-pointer"]')!
      const buildingDiv = screen.getByText('建造物').closest('div[class*="cursor-pointer"]')!

      await user.click(landscapeDiv)
      await user.click(cityDiv)
      await user.click(buildingDiv)

      expect(screen.getByRole('checkbox', { name: /自然風景/ })).not.toBeChecked()
      expect(screen.getByRole('checkbox', { name: /街並み/ })).not.toBeChecked()
      expect(screen.getByRole('checkbox', { name: /建造物/ })).toBeChecked()
    })

    it('最後の1つは再クリックしても解除されない', async () => {
      const user = userEvent.setup()
      render(<PhotoContributionDialog {...defaultProps} />)

      const landscapeDiv = screen.getByText('自然風景').closest('div[class*="cursor-pointer"]')!
      await user.click(landscapeDiv)

      const checkbox = screen.getByRole('checkbox', { name: /自然風景/ })
      expect(checkbox).toBeChecked()

      // 最後の1つは解除できない
      await user.click(landscapeDiv)
      expect(checkbox).toBeChecked()
    })

    it('カテゴリのラベルをクリックして選択できる', async () => {
      const user = userEvent.setup()
      render(<PhotoContributionDialog {...defaultProps} />)

      const label = screen.getByText('自然風景')
      await user.click(label)

      const checkbox = screen.getByRole('checkbox', { name: /自然風景/ })
      expect(checkbox).toBeChecked()
    })

    it('チェックボックスはpointer-events:noneで親divへクリックを透過する', () => {
      render(<PhotoContributionDialog {...defaultProps} />)

      const checkbox = screen.getByRole('checkbox', { name: /自然風景/ })
      expect(checkbox).toHaveStyle({ pointerEvents: 'none' })
    })
  })

  // ============================================================
  // ダイアログを閉じた時の状態リセット
  // ============================================================

  describe('ダイアログクローズ時の状態リセット', () => {
    it('ダイアログを閉じて再度開くとカテゴリの選択状態がリセットされる', async () => {
      const user = userEvent.setup()
      const { rerender } = render(<PhotoContributionDialog {...defaultProps} />)

      // カテゴリを選択
      const landscapeDiv = screen.getByText('自然風景').closest('div[class*="cursor-pointer"]')!
      await user.click(landscapeDiv)
      expect(screen.getByRole('checkbox', { name: /自然風景/ })).toBeChecked()

      // ダイアログを閉じる
      rerender(<PhotoContributionDialog {...defaultProps} open={false} />)

      // 再度開く
      rerender(<PhotoContributionDialog {...defaultProps} open={true} />)

      // カテゴリがリセットされている
      expect(screen.getByRole('checkbox', { name: /自然風景/ })).not.toBeChecked()
    })

    it('ダイアログを閉じて再度開くと機材種別の選択状態がリセットされる', async () => {
      const user = userEvent.setup()
      const { rerender } = render(<PhotoContributionDialog {...defaultProps} />)

      // 機材種別を選択
      const slrButton = screen.getByText('一眼レフ').closest('div[class*="cursor-pointer"]')!
      await user.click(slrButton)

      // ダイアログを閉じる
      rerender(<PhotoContributionDialog {...defaultProps} open={false} />)

      // 再度開く
      rerender(<PhotoContributionDialog {...defaultProps} open={true} />)

      // 機材種別がリセットされている（選択色クラスが含まれない）
      const slrButtonAfter = screen.getByText('一眼レフ').closest('div[class*="cursor-pointer"]')!
      expect(slrButtonAfter.className).not.toContain('bg-primary')
    })
  })

  describe('Submit Button State - 投稿ボタンの状態', () => {
    it('submit button is disabled when no photo is selected', () => {
      render(<PhotoContributionDialog {...defaultProps} />)

      const submitButton = screen.getByRole('button', { name: '投稿する' })
      expect(submitButton).toBeDisabled()
    })

    it('submit button is disabled when no category is selected', async () => {
      const user = userEvent.setup()
      render(<PhotoContributionDialog {...defaultProps} />)

      // 写真を選択
      const file = new File(['test'], 'test.jpg', { type: 'image/jpeg' })
      const input = document.querySelector('input[type="file"]') as HTMLInputElement
      await user.upload(input, file)

      // カテゴリ未選択の状態
      const submitButton = screen.getByRole('button', { name: '投稿する' })
      expect(submitButton).toBeDisabled()
    })
  })

  describe('Cancel Button - キャンセルボタン', () => {
    it('calls onOpenChange(false) when cancel button is clicked', async () => {
      const user = userEvent.setup()
      render(<PhotoContributionDialog {...defaultProps} />)

      await user.click(screen.getByRole('button', { name: 'キャンセル' }))

      expect(defaultProps.onOpenChange).toHaveBeenCalledWith(false)
    })
  })

  describe('Upload Status - アップロード状態', () => {
    it('shows uploading message during upload', async () => {
      const user = userEvent.setup()
      // onSubmitを遅延させてアップロード中の状態を確認できるようにする
      const slowSubmit = vi.fn(() => new Promise((resolve) => setTimeout(resolve, 1000)))
      render(<PhotoContributionDialog {...defaultProps} onSubmit={slowSubmit} />)

      // 全ての必須項目を入力
      const file = new File(['test'], 'test.jpg', { type: 'image/jpeg' })
      const input = document.querySelector('input[type="file"]') as HTMLInputElement
      await user.upload(input, file)

      // カテゴリを選択（親divをクリック）
      const categoryDiv = screen.getByText('自然風景').closest('div[class*="cursor-pointer"]')
      if (categoryDiv) await user.click(categoryDiv)

      // 機材種別を選択
      const deviceTypeDiv = screen.getByText('ミラーレス').closest('div[class*="cursor-pointer"]')
      if (deviceTypeDiv) await user.click(deviceTypeDiv)

      // 天気を選択
      const weatherDiv = screen.getByText('晴れ').closest('div[class*="cursor-pointer"]')
      if (weatherDiv) await user.click(weatherDiv)

      // InlineMapPickerが表示されていることを確認
      await waitFor(() => {
        expect(screen.getByTestId('inline-map-picker')).toBeInTheDocument()
      })

      // 投稿ボタンが有効になることを確認
      await waitFor(() => {
        const submitButton = screen.getByRole('button', { name: '投稿する' })
        expect(submitButton).not.toBeDisabled()
      })

      // 投稿ボタンをクリック
      const submitButton = screen.getByRole('button', { name: '投稿する' })
      await user.click(submitButton)

      // アップロード中のメッセージを確認
      await waitFor(() => {
        expect(screen.getByText('送信しています')).toBeInTheDocument()
      })
    })
  })

  describe('EXIF Auto-Extraction - EXIF自動抽出 (Spec#41)', () => {
    const fullExifData: ExifData = {
      takenAt: '2024-12-25T15:30:00',
      latitude: 34.6937,
      longitude: 135.5023,
      cameraBody: 'Canon EOS R5',
      cameraLens: 'RF24-70mm F2.8 L IS USM',
      focalLength35mm: 50,
      fValue: 'f/2.8',
      iso: 400,
      shutterSpeed: '1/1000',
      imageWidth: 8192,
      imageHeight: 5464,
    }

    it('should display EXIF info section when EXIF data is extracted', async () => {
      mockExtractExif.mockResolvedValue(acceptedExif(fullExifData))
      const user = userEvent.setup()
      render(<PhotoContributionDialog {...defaultProps} />)

      const file = new File(['test'], 'test.jpg', { type: 'image/jpeg' })
      const input = document.querySelector('input[type="file"]') as HTMLInputElement
      await user.upload(input, file)

      await waitFor(() => {
        expect(screen.getByText('Canon EOS R5')).toBeInTheDocument()
        expect(screen.getByText('RF24-70mm F2.8 L IS USM')).toBeInTheDocument()
        expect(screen.getByText('f/2.8')).toBeInTheDocument()
        expect(screen.getByText('1/1000')).toBeInTheDocument()
        expect(screen.getByText('ISO 400')).toBeInTheDocument()
        expect(screen.getByText('50mm')).toBeInTheDocument()
        expect(screen.getByText('8192 x 5464')).toBeInTheDocument()
      })
    })

    it('Spec#161 - 撮影日時しか読み取れない写真では、撮影日時だけを表示する', async () => {
      mockExtractExif.mockResolvedValue(acceptedExif())
      const user = userEvent.setup()
      render(<PhotoContributionDialog {...defaultProps} />)

      const file = new File(['test'], 'test.jpg', { type: 'image/jpeg' })
      const input = document.querySelector('input[type="file"]') as HTMLInputElement
      await user.upload(input, file)

      expect(await screen.findByText('2024年12月25日 15:30')).toBeInTheDocument()
      for (const label of ['カメラ', 'レンズ', '焦点距離', '絞り', 'シャッタースピード', 'ISO']) {
        expect(screen.queryByText(label)).not.toBeInTheDocument()
      }
    })

    it('should only display available EXIF fields', async () => {
      const partialExif: Partial<ExifData> = {
        cameraBody: 'Sony ILCE-7M4',
        fValue: 'f/4',
        iso: 800,
      }
      mockExtractExif.mockResolvedValue(acceptedExif(partialExif))
      const user = userEvent.setup()
      render(<PhotoContributionDialog {...defaultProps} />)

      const file = new File(['test'], 'test.jpg', { type: 'image/jpeg' })
      const input = document.querySelector('input[type="file"]') as HTMLInputElement
      await user.upload(input, file)

      await waitFor(() => {
        expect(screen.getByText('Sony ILCE-7M4')).toBeInTheDocument()
        expect(screen.getByText('f/4')).toBeInTheDocument()
        expect(screen.getByText('ISO 800')).toBeInTheDocument()
      })

      // 未取得のフィールドは非表示
      expect(screen.queryByText(/1\//)).not.toBeInTheDocument() // shutterSpeed
      expect(screen.queryByText(/mm$/)).not.toBeInTheDocument() // focalLength
    })

    it('should pass EXIF GPS data to onSubmit as position', async () => {
      mockExtractExif.mockResolvedValue(acceptedExif(fullExifData))
      const mockSubmit = vi.fn(() => Promise.resolve())
      const user = userEvent.setup()
      render(<PhotoContributionDialog {...defaultProps} onSubmit={mockSubmit} />)

      const file = new File(['test'], 'test.jpg', { type: 'image/jpeg' })
      const input = document.querySelector('input[type="file"]') as HTMLInputElement
      await user.upload(input, file)

      // 天気を選択
      await waitFor(() => {
        expect(screen.getByTestId('photo-crop-area')).toBeInTheDocument()
      })
      const weatherDiv = screen.getByText('晴れ').closest('div[class*="cursor-pointer"]')
      if (weatherDiv) await user.click(weatherDiv)

      // カテゴリを選択
      const categoryDiv = screen.getByText('自然風景').closest('div[class*="cursor-pointer"]')
      if (categoryDiv) await user.click(categoryDiv)

      // 機材種別を選択
      const deviceTypeDiv = screen.getByText('一眼レフ').closest('div[class*="cursor-pointer"]')
      if (deviceTypeDiv) await user.click(deviceTypeDiv)

      // 投稿
      await waitFor(() => {
        expect(screen.getByRole('button', { name: '投稿する' })).not.toBeDisabled()
      })
      await user.click(screen.getByRole('button', { name: '投稿する' }))

      // GPS座標がEXIFから取得された値でsubmitされることを確認
      await waitFor(() => {
        expect(mockSubmit).toHaveBeenCalledWith(
          expect.objectContaining({
            position: { lat: 34.6937, lng: 135.5023 },
          })
        )
      })
    })

    it('should use default position when EXIF has no GPS data', async () => {
      const noGpsExif: ExifData = {
        cameraBody: 'Canon EOS R5',
        fValue: 'f/2.8',
      }
      mockExtractExif.mockResolvedValue(acceptedExif(noGpsExif))
      const mockSubmit = vi.fn(() => Promise.resolve())
      const user = userEvent.setup()
      render(<PhotoContributionDialog {...defaultProps} onSubmit={mockSubmit} />)

      const file = new File(['test'], 'test.jpg', { type: 'image/jpeg' })
      const input = document.querySelector('input[type="file"]') as HTMLInputElement
      await user.upload(input, file)

      // 天気を選択
      await waitFor(() => {
        expect(screen.getByTestId('photo-crop-area')).toBeInTheDocument()
      })
      const weatherDiv = screen.getByText('晴れ').closest('div[class*="cursor-pointer"]')
      if (weatherDiv) await user.click(weatherDiv)

      // カテゴリを選択
      const categoryDiv = screen.getByText('自然風景').closest('div[class*="cursor-pointer"]')
      if (categoryDiv) await user.click(categoryDiv)

      // 機材種別を選択
      const deviceTypeDiv = screen.getByText('一眼レフ').closest('div[class*="cursor-pointer"]')
      if (deviceTypeDiv) await user.click(deviceTypeDiv)

      // 投稿
      await waitFor(() => {
        expect(screen.getByRole('button', { name: '投稿する' })).not.toBeDisabled()
      })
      await user.click(screen.getByRole('button', { name: '投稿する' }))

      // デフォルト位置（東京駅）が使用されることを確認
      await waitFor(() => {
        expect(mockSubmit).toHaveBeenCalledWith(
          expect.objectContaining({
            position: { lat: 35.6812, lng: 139.7671 },
          })
        )
      })
    })

    it('should pass EXIF data to onSubmit callback', async () => {
      mockExtractExif.mockResolvedValue(acceptedExif(fullExifData))
      const mockSubmit = vi.fn(() => Promise.resolve())
      const user = userEvent.setup()
      render(<PhotoContributionDialog {...defaultProps} onSubmit={mockSubmit} />)

      // 写真を選択
      const file = new File(['test'], 'test.jpg', { type: 'image/jpeg' })
      const input = document.querySelector('input[type="file"]') as HTMLInputElement
      await user.upload(input, file)

      // 天気を選択
      await waitFor(() => {
        expect(screen.getByTestId('photo-crop-area')).toBeInTheDocument()
      })
      const weatherDiv = screen.getByText('晴れ').closest('div[class*="cursor-pointer"]')
      if (weatherDiv) await user.click(weatherDiv)

      // カテゴリを選択
      const categoryDiv = screen.getByText('自然風景').closest('div[class*="cursor-pointer"]')
      if (categoryDiv) await user.click(categoryDiv)

      // 機材種別を選択
      const deviceTypeDiv = screen.getByText('一眼レフ').closest('div[class*="cursor-pointer"]')
      if (deviceTypeDiv) await user.click(deviceTypeDiv)

      // 投稿ボタンが有効になるのを待ってクリック
      await waitFor(() => {
        expect(screen.getByRole('button', { name: '投稿する' })).not.toBeDisabled()
      })
      await user.click(screen.getByRole('button', { name: '投稿する' }))

      await waitFor(() => {
        expect(mockSubmit).toHaveBeenCalledWith(
          expect.objectContaining({
            exif: expect.objectContaining({
              cameraBody: 'Canon EOS R5',
              cameraLens: 'RF24-70mm F2.8 L IS USM',
              focalLength35mm: 50,
              fValue: 'f/2.8',
              iso: 400,
              shutterSpeed: '1/1000',
              imageWidth: 8192,
              imageHeight: 5464,
            }),
            takenAt: '2024-12-25T15:30:00',
          })
        )
      })
    })

    it('Spec#161 - 撮影日時しか読み取れない写真も投稿でき、カメラの情報は空で渡す', async () => {
      mockExtractExif.mockResolvedValue(acceptedExif())
      const mockSubmit = vi.fn(() => Promise.resolve())
      const user = userEvent.setup()
      render(<PhotoContributionDialog {...defaultProps} onSubmit={mockSubmit} />)

      // 写真を選択
      const file = new File(['test'], 'screenshot.png', { type: 'image/png' })
      const input = document.querySelector('input[type="file"]') as HTMLInputElement
      await user.upload(input, file)

      // 天気を選択
      await waitFor(() => {
        expect(screen.getByTestId('photo-crop-area')).toBeInTheDocument()
      })
      const weatherDiv = screen.getByText('晴れ').closest('div[class*="cursor-pointer"]')
      if (weatherDiv) await user.click(weatherDiv)

      // カテゴリを選択
      const categoryDiv = screen.getByText('自然風景').closest('div[class*="cursor-pointer"]')
      if (categoryDiv) await user.click(categoryDiv)

      // 機材種別を選択
      const deviceTypeDiv = screen.getByText('コンパクトデジカメ').closest('div[class*="cursor-pointer"]')
      if (deviceTypeDiv) await user.click(deviceTypeDiv)

      // 投稿ボタンが有効になるのを待ってクリック
      await waitFor(() => {
        expect(screen.getByRole('button', { name: '投稿する' })).not.toBeDisabled()
      })
      await user.click(screen.getByRole('button', { name: '投稿する' }))

      await waitFor(() => {
        expect(mockSubmit).toHaveBeenCalledWith(
          expect.objectContaining({
            exif: expect.objectContaining({ cameraBody: undefined, fValue: undefined }),
            takenAt: '2024-12-25T15:30:00',
          })
        )
      })
    })
  })

  // ===== Spec#49: 写真クロップ機能テスト =====
  describe('Spec#49: 写真クロップ機能', () => {
    it('写真選択後にクロップUIが表示される', async () => {
      mockExtractExif.mockResolvedValue(acceptedExif())
      const user = userEvent.setup()
      render(<PhotoContributionDialog {...defaultProps} />)

      const file = new File(['test'], 'test.jpg', { type: 'image/jpeg' })
      const input = document.querySelector('input[type="file"]') as HTMLInputElement
      await user.upload(input, file)

      await waitFor(() => {
        expect(screen.getByTestId('photo-crop-area')).toBeInTheDocument()
      })
    })

    it('クロップデータがonSubmitに渡される', async () => {
      mockExtractExif.mockResolvedValue(acceptedExif())
      const mockSubmit = vi.fn(() => Promise.resolve())
      const user = userEvent.setup()
      render(<PhotoContributionDialog {...defaultProps} onSubmit={mockSubmit} />)

      // 写真を選択
      const file = new File(['test'], 'test.jpg', { type: 'image/jpeg' })
      const input = document.querySelector('input[type="file"]') as HTMLInputElement
      await user.upload(input, file)

      await waitFor(() => {
        expect(screen.getByTestId('photo-crop-area')).toBeInTheDocument()
      })

      // クロップを実行（モックのトリガーをクリック）
      await user.click(screen.getByTestId('mock-crop-trigger'))

      // 天気を選択
      const weatherDiv = screen.getByText('晴れ').closest('div[class*="cursor-pointer"]')
      if (weatherDiv) await user.click(weatherDiv)

      // カテゴリを選択
      const categoryDiv = screen.getByText('自然風景').closest('div[class*="cursor-pointer"]')
      if (categoryDiv) await user.click(categoryDiv)

      // 機材種別を選択
      const deviceTypeDiv = screen.getByText('ミラーレス').closest('div[class*="cursor-pointer"]')
      if (deviceTypeDiv) await user.click(deviceTypeDiv)

      // 投稿
      await waitFor(() => {
        expect(screen.getByRole('button', { name: '投稿する' })).not.toBeDisabled()
      })
      await user.click(screen.getByRole('button', { name: '投稿する' }))

      await waitFor(() => {
        expect(mockSubmit).toHaveBeenCalledWith(
          expect.objectContaining({
            cropCenterX: expect.any(Number),
            cropCenterY: expect.any(Number),
            cropZoom: expect.any(Number),
          })
        )
      })
    })
  })

  // ============================================================
  // 必須ラベル変更
  // ============================================================

  describe('必須ラベル表示', () => {
    it('「* は入力必須項目です」が表示されない', () => {
      render(<PhotoContributionDialog {...defaultProps} />)

      expect(screen.queryByText('* は入力必須項目です')).not.toBeInTheDocument()
    })

    it('必須項目に「（必須）」ラベルが表示される', () => {
      render(<PhotoContributionDialog {...defaultProps} />)

      expect(screen.getByText('写真（必須）')).toBeInTheDocument()
      expect(screen.getByText('撮影場所（必須）')).toBeInTheDocument()
    })
  })

  // ============================================================
  // ミニマップの高さ
  // LocationSuggestionDialogと同じ333pxに統一する
  // ============================================================

  describe('ミニマップの高さ', () => {
    it('ミニマップの高さがLocationSuggestionDialogと同じ333pxである', () => {
      render(<PhotoContributionDialog {...defaultProps} />)

      const mapPicker = screen.getByTestId('inline-map-picker')
      const container = mapPicker.parentElement!

      expect(container.className).toContain('h-[333px]')
    })
  })

  // Spec#96 PR2c: 429 レート制限ハンドリング（notifyIfRateLimited 経由のトースト）
  describe('Rate Limit (429) - レート制限', () => {
    it('onSubmit が ApiError(429) を throw したらレート制限トーストが表示される', async () => {
      const user = userEvent.setup()
      const rateLimitSubmit = vi.fn().mockRejectedValue(
        new ApiError('Rate limited', 429, 45)
      )
      render(<PhotoContributionDialog {...defaultProps} onSubmit={rateLimitSubmit} />)

      // 必須項目を入力
      const file = new File(['test'], 'test.jpg', { type: 'image/jpeg' })
      const input = document.querySelector('input[type="file"]') as HTMLInputElement
      await user.upload(input, file)

      const categoryDiv = screen.getByText('自然風景').closest('div[class*="cursor-pointer"]')
      if (categoryDiv) await user.click(categoryDiv)

      const deviceTypeDiv = screen.getByText('ミラーレス').closest('div[class*="cursor-pointer"]')
      if (deviceTypeDiv) await user.click(deviceTypeDiv)

      await waitFor(() => {
        const submitButton = screen.getByRole('button', { name: '投稿する' })
        expect(submitButton).not.toBeDisabled()
      })

      await user.click(screen.getByRole('button', { name: '投稿する' }))

      await waitFor(() => {
        expect(toast.error).toHaveBeenCalledWith('混雑しています（45 秒後に再取得）')
      })
    })

    it('retryAfterSeconds 欠落時はデフォルト60秒のトーストメッセージを表示する', async () => {
      const user = userEvent.setup()
      const rateLimitSubmit = vi.fn().mockRejectedValue(
        new ApiError('Rate limited', 429)
      )
      render(<PhotoContributionDialog {...defaultProps} onSubmit={rateLimitSubmit} />)

      const file = new File(['test'], 'test.jpg', { type: 'image/jpeg' })
      const input = document.querySelector('input[type="file"]') as HTMLInputElement
      await user.upload(input, file)

      const categoryDiv = screen.getByText('自然風景').closest('div[class*="cursor-pointer"]')
      if (categoryDiv) await user.click(categoryDiv)

      const deviceTypeDiv = screen.getByText('ミラーレス').closest('div[class*="cursor-pointer"]')
      if (deviceTypeDiv) await user.click(deviceTypeDiv)

      await waitFor(() => {
        const submitButton = screen.getByRole('button', { name: '投稿する' })
        expect(submitButton).not.toBeDisabled()
      })

      await user.click(screen.getByRole('button', { name: '投稿する' }))

      await waitFor(() => {
        expect(toast.error).toHaveBeenCalledWith('混雑しています（60 秒後に再取得）')
      })
    })
  })

  // ============================================================
  // Spec#131 Cycle4: Cycle2 の objectFit="cover" 方針を撤回。
  // 画像全体がコンテナ内にスクロールなしで収まり、クロップ枠は
  // 画像の中に収まる形（react-easy-crop 既定の contain）に戻す。
  // 動作確認の結果「画像を動かして選択範囲を変更する仕組みは
  // 直感的でない」というフィードバックを反映。
  // ============================================================
  describe('Spec#131 Cycle4: Cropper の objectFit 指定', () => {
    it('Cropper に objectFit="cover" が渡されない（既定の contain で表示）', async () => {
      const user = userEvent.setup()
      render(<PhotoContributionDialog {...defaultProps} />)

      const file = new File(['test'], 'test.jpg', { type: 'image/jpeg' })
      const input = document.querySelector('input[type="file"]') as HTMLInputElement
      await user.upload(input, file)

      await waitFor(() => {
        expect(screen.getByTestId('cropper-component')).toBeInTheDocument()
      })

      const cropper = screen.getByTestId('cropper-component')
      expect(cropper.getAttribute('data-object-fit')).not.toBe('cover')
    })
  })

  // ============================================================
  // Spec#131（モバイル枠表示バグ修正）:
  // contain モードで auto-computed の cropSize は短辺と端数を含む
  // 浮動小数になりやすく、retina + iOS Safari でアンチエイリアスにより
  // 枠線がほぼ視認できない事象が起きる。
  // 対策として onMediaLoaded で取得した mediaSize の短辺を整数値に
  // 切り捨てて cropSize プロパティへ明示指定する。
  // これによりサブピクセル要因が消え、PC と同じ視認性が得られる。
  // ============================================================
  describe('Spec#131: 明示的 cropSize 設定（モバイル枠表示修正）', () => {
    it('onMediaLoaded 発火後、Cropper の cropSize は短辺の整数値（floor）で設定される', async () => {
      const user = userEvent.setup()
      render(<PhotoContributionDialog {...defaultProps} />)

      const file = new File(['test'], 'test.jpg', { type: 'image/jpeg' })
      const input = document.querySelector('input[type="file"]') as HTMLInputElement
      await user.upload(input, file)

      await waitFor(() => {
        expect(screen.getByTestId('cropper-component')).toBeInTheDocument()
      })

      // mediaSize: { width: 240.5, height: 320 } を Cropper モックが通知
      await user.click(screen.getByTestId('mock-media-loaded'))

      await waitFor(() => {
        expect(lastCropperCropSize).toBeDefined()
      })

      // 短辺 240.5 を floor して 240、正方形
      expect(lastCropperCropSize).toEqual({ width: 240, height: 240 })
    })

    it('onMediaLoaded 発火前は cropSize 未指定（react-easy-crop の自動計算に委ねる）', async () => {
      const user = userEvent.setup()
      render(<PhotoContributionDialog {...defaultProps} />)

      const file = new File(['test'], 'test.jpg', { type: 'image/jpeg' })
      const input = document.querySelector('input[type="file"]') as HTMLInputElement
      await user.upload(input, file)

      await waitFor(() => {
        expect(screen.getByTestId('cropper-component')).toBeInTheDocument()
      })

      // onMediaLoaded はまだ発火していない
      expect(lastCropperCropSize).toBeUndefined()
    })
  })

  // ============================================================
  // Spec#131（z-index 修正・iOS Safari GPU compositing 対策）:
  // 画像（will-change: transform）が GPU 合成レイヤーに昇格して
  // 枠を上書きする事象。枠側にも明示的な z-index を立てることで
  // ブラウザのヒューリスティック判断に依存せず、必ず枠が画像の
  // 上に来るようにする。
  // ============================================================
  describe('Spec#131: cropAreaStyle.zIndex 指定（iOS Safari 合成順上書き）', () => {
    it('Cropper の cropAreaStyle に zIndex が設定されている（画像の compositing 層より上に固定するため）', async () => {
      const user = userEvent.setup()
      render(<PhotoContributionDialog {...defaultProps} />)

      const file = new File(['test'], 'test.jpg', { type: 'image/jpeg' })
      const input = document.querySelector('input[type="file"]') as HTMLInputElement
      await user.upload(input, file)

      await waitFor(() => {
        expect(screen.getByTestId('cropper-component')).toBeInTheDocument()
      })

      expect(lastCropperStyle).toBeDefined()
      expect(lastCropperStyle?.cropAreaStyle).toBeDefined()

      // zIndex が数値として設定され、画像 (z-index: auto = 0) より大きいこと
      const zIndex = lastCropperStyle?.cropAreaStyle?.zIndex
      expect(typeof zIndex).toBe('number')
      expect(zIndex as number).toBeGreaterThan(0)
    })
  })

  // ============================================================
  // Spec#131（will-change 解除・iOS Safari GPU 昇格抑止）:
  // z-index だけでは iOS Safari の GPU レイヤー前後関係を上書きできない
  // ことがあるため、画像側に `will-change: auto` をインラインで指定して
  // そもそも GPU レイヤーへの昇格自体を防ぐ。
  // インラインスタイルはクラスより優先されるため、react-easy-crop の
  // `.reactEasyCrop_Image { will-change: transform; }` を打ち消せる。
  // ============================================================
  describe('Spec#131: mediaStyle.willChange="auto" 指定（画像 GPU 昇格抑止）', () => {
    it('Cropper の mediaStyle.willChange が "auto" に設定されている（画像の GPU レイヤー昇格を抑止）', async () => {
      const user = userEvent.setup()
      render(<PhotoContributionDialog {...defaultProps} />)

      const file = new File(['test'], 'test.jpg', { type: 'image/jpeg' })
      const input = document.querySelector('input[type="file"]') as HTMLInputElement
      await user.upload(input, file)

      await waitFor(() => {
        expect(screen.getByTestId('cropper-component')).toBeInTheDocument()
      })

      expect(lastCropperStyle?.mediaStyle).toBeDefined()
      expect(lastCropperStyle?.mediaStyle?.willChange).toBe('auto')
    })
  })

  describe('Spec#158: 前回選択位置の記憶（seed / save）', () => {
    it('記憶があれば初期ピンにその位置を seed する', () => {
      setLastPickedLocation({ lat: 34.7025, lng: 135.4959 })

      render(<PhotoContributionDialog {...defaultProps} />)

      expect(lastMapPickerPosition).toEqual({ lat: 34.7025, lng: 135.4959 })
    })

    it('記憶が無ければ初期ピンは null（現在位置フォールバックに委ねる）', () => {
      render(<PhotoContributionDialog {...defaultProps} />)

      expect(lastMapPickerPosition).toBeNull()
    })

    it('能動的に選んだ位置は閉じる（アンマウント）時に記憶される', () => {
      const { unmount } = render(<PhotoContributionDialog {...defaultProps} />)

      // ユーザーが検索/ドラッグ/現在地で能動的に位置を選んだのを再現
      expect(capturedOnUserPositionChange).toBeTruthy()
      capturedOnUserPositionChange!({ lat: 35.0, lng: 139.0 })

      unmount()

      expect(getLastPickedLocation()).toEqual({ lat: 35.0, lng: 139.0 })
    })

    it('能動選択が無ければ閉じても記憶しない（自動現在地寄せは記憶対象外）', () => {
      const { unmount } = render(<PhotoContributionDialog {...defaultProps} />)

      // onUserPositionChange を呼ばずに閉じる
      unmount()

      expect(getLastPickedLocation()).toBeNull()
    })

    it('新しい能動選択で記憶が更新される', () => {
      setLastPickedLocation({ lat: 34.7025, lng: 135.4959 })
      const { unmount } = render(<PhotoContributionDialog {...defaultProps} />)

      capturedOnUserPositionChange!({ lat: 43.0621, lng: 141.3544 })
      unmount()

      expect(getLastPickedLocation()).toEqual({ lat: 43.0621, lng: 141.3544 })
    })
  })
})
