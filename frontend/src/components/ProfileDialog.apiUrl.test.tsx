import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import ProfileDialog from './ProfileDialog'
import { setTestAuthToken } from '../test/authToken'

// アプリでは、画面と API の場所が違う。相対パスで送ると、API ではなくアプリの中を見に行ってしまう
const API_V1_URL = 'https://api.example.com/api/v1'
vi.mock('../config/api', () => ({ API_BASE_URL: 'https://api.example.com', API_V1_URL: 'https://api.example.com/api/v1' }))
vi.mock('../contexts/AuthContext', () => ({ useAuth: () => ({ updateUser: vi.fn() }) }))
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }))

const fetchMock = vi.fn()
const sentUrls = () => fetchMock.mock.calls.map(([url]) => String(url))

function renderProfile(isOwnProfile: boolean) {
  const userProfile = { userId: 7, username: 'taro', profileImageUrl: null, snsLinks: [] }
  render(
    <ProfileDialog open onClose={vi.fn()} userProfile={userProfile} isOwnProfile={isOwnProfile} onPhotoClick={vi.fn()} />
  )
}

/** Spec#163: プロフィールの通信が、API の場所に送られることのテスト */
describe('ProfileDialog の通信の送り先', () => {
  beforeEach(() => {
    setTestAuthToken('test-token')
    fetchMock.mockReset().mockResolvedValue(new Response('{}', { status: 500 }))
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('Spec#163 - 自分のプロフィール・投稿・お気に入りを API から取る', async () => {
    renderProfile(true)
    await userEvent.click(screen.getByRole('tab', { name: 'お気に入り' }))

    await waitFor(() => expect(sentUrls()).toEqual(expect.arrayContaining([
      `${API_V1_URL}/users/me`,
      expect.stringContaining(`${API_V1_URL}/users/me/photos?`),
      expect.stringContaining(`${API_V1_URL}/users/me/favorites?`),
    ])))
  })

  it('Spec#163 - ほかの人のプロフィールと投稿を API から取る', async () => {
    renderProfile(false)

    await waitFor(() => expect(sentUrls()).toEqual(expect.arrayContaining([
      `${API_V1_URL}/users/7`,
      expect.stringContaining(`${API_V1_URL}/users/7/photos?`),
    ])))
  })

  it('Spec#163 - 表示名の変更を API に送る', async () => {
    renderProfile(true)
    await userEvent.click(screen.getByRole('button', { name: '変更' }))
    await userEvent.clear(screen.getByTestId('username-input'))
    await userEvent.type(screen.getByTestId('username-input'), 'jiro')
    await userEvent.click(screen.getByTestId('save-all-changes-button'))

    await waitFor(() => expect(sentUrls()).toContain(`${API_V1_URL}/users/me/username`))
  })
})
