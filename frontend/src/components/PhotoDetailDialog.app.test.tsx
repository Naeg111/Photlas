import { render, screen } from '@testing-library/react'
import PhotoDetailDialog from './PhotoDetailDialog'

vi.mock('../utils/nativeApp', () => ({ isNativeApp: () => true, getAppPlatform: () => 'ios' }))
vi.mock('react-map-gl', () => ({ default: () => null, Map: () => null, Marker: () => null }))
vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: null, isAuthenticated: false, getAuthToken: () => null }),
}))

const PHOTO = {
  photoId: 12,
  imageUrls: { thumbnail: 'https://example.com/t.jpg', standard: 'https://example.com/s.jpg', original: 'https://example.com/o.jpg' },
  shotAt: '2026-01-15T14:30:00',
  isFavorited: false,
  favoriteCount: 0,
  user: { userId: 7, username: 'taro' },
  spot: { spotId: 3, latitude: 35.6762, longitude: 139.6503 },
}

function answer(url: string): unknown {
  if (url.includes('/spots/photos')) return { ids: [PHOTO.photoId], total: 1 }
  if (url.includes('/photos/batch')) return [PHOTO]
  if (url.includes('/tags')) return { tags: [{ tagId: 1, slug: 'sakura', displayName: '桜' }] }
  return url.includes(`/photos/${PHOTO.photoId}`) ? PHOTO : {}
}

/** Spec#163: アプリでの写真詳細のテスト */
describe('PhotoDetailDialog（アプリ）', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('Spec#163 - タグのページはアプリの中にないので、Web の URL へのリンクにする', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => Response.json(answer(url))))

    // 写真の取得は、閉じた状態から開いたときに始まる
    const { rerender } = render(<PhotoDetailDialog open={false} spotIds={[3]} onClose={vi.fn()} />)
    rerender(<PhotoDetailDialog open spotIds={[3]} onClose={vi.fn()} />)

    const link = await screen.findByRole('link', { name: /桜/ })
    expect(link).toHaveAttribute('href', expect.stringMatching(/^https:\/\/photlas\.jp\/tags\/sakura\?lang=/))
  })
})
