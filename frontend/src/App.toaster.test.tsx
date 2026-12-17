import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import App from './App'
import { ROLE_ADMIN } from './utils/codeConstants'

/**
 * お知らせ（sonner のトースト）が、どのページでも 1 件だけ表示されることのテスト
 *
 * 以前は表示部品の Toaster がトップ画面とモデレーション画面にしかなく、ほかのページで toast を呼んでも
 * 何も出なかった。ページ単体のテストは toast をモックしていて気づけないため、ここでは sonner をモックせず、
 * App のルートから開いて、画面に出たお知らせを確かめる。
 */

vi.mock('./components/MapView', () => ({ default: () => null }))

vi.mock('react-map-gl', () => ({
  default: () => null,
  Marker: () => null,
  AttributionControl: () => null,
}))

vi.mock('@mapbox/search-js-core', () => ({
  SearchBoxCore: vi.fn(),
  GeocodingCore: vi.fn(),
  SessionToken: vi.fn(),
}))

const ADMIN_USER = { userId: 1, email: 'admin@example.com', username: 'admin', role: ROLE_ADMIN }

const DELETED_USER_DETAIL = {
  email: 'deleted@example.com',
  original_username: 'deleteduser',
  deleted_at: '2026-03-01T00:00:00',
  deletion_hold_until: null,
  remaining_days: 65,
  photo_count: 0,
  violations: [],
  sanctions: [],
}

const MODERATION_QUEUE = {
  content: [
    {
      photo_id: 1,
      image_url: 'https://example.com/photo1.jpg',
      thumbnail_url: null,
      user_id: 10,
      username: 'testuser1',
      created_at: '2026-03-10T12:00:00',
      report_count: 0,
      report_reasons: [],
    },
  ],
  total_elements: 1,
  total_pages: 1,
}

const originalFetch = global.fetch
const mockFetch = vi.fn()

function respondJson(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function logInAsAdmin() {
  vi.mocked(localStorage.getItem).mockImplementation((key: string) => {
    if (key === 'auth_token') return 'fake-token'
    if (key === 'auth_user') return JSON.stringify(ADMIN_USER)
    return null
  })
}

function renderAppAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>
  )
}

/** 画面に出ているお知らせの文言 */
function displayedToasts() {
  return Array.from(document.querySelectorAll('[data-sonner-toast]'), (el) => el.textContent)
}

describe('App - お知らせの表示', () => {
  beforeEach(() => {
    vi.mocked(localStorage.getItem).mockReturnValue(null)
    vi.mocked(sessionStorage.getItem).mockReturnValue(null)
    mockFetch.mockReset()
    global.fetch = mockFetch
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('退会済みユーザー詳細の取得に失敗したら、お知らせが 1 件だけ出る', async () => {
    logInAsAdmin()
    mockFetch.mockImplementation(async () => respondJson({}, 500))

    renderAppAt('/manage/deleted-users/1')

    await waitFor(() => expect(displayedToasts()).toEqual(['データの取得に失敗しました']))
  })

  it('退会済みユーザーを削除したら、移った先の一覧ページでお知らせが 1 件だけ出る', async () => {
    const user = userEvent.setup()
    logInAsAdmin()
    mockFetch.mockImplementation(async (url: string, init?: RequestInit) => {
      if (init?.method === 'DELETE') return respondJson({})
      return respondJson(url.endsWith('/admin/deleted-users/1') ? DELETED_USER_DETAIL : { content: [] })
    })

    renderAppAt('/manage/deleted-users/1')
    await user.click(await screen.findByRole('button', { name: '即時削除' }))
    await user.type(screen.getByPlaceholderText('メールアドレスを入力して確認'), DELETED_USER_DETAIL.email)
    await user.click(screen.getByRole('button', { name: '完全に削除する' }))

    expect(await screen.findByRole('heading', { name: '退会済みユーザー管理' })).toBeInTheDocument()
    await waitFor(() => expect(displayedToasts()).toEqual(['ユーザーを削除しました']))
  })

  it('モデレーション画面で写真を承認したら、お知らせが二重にならず 1 件だけ出る', async () => {
    const user = userEvent.setup()
    logInAsAdmin()
    mockFetch.mockImplementation(async (_url: string, init?: RequestInit) =>
      respondJson(init?.method === 'POST' ? {} : MODERATION_QUEUE)
    )

    renderAppAt('/manage/moderation')
    await user.click(await screen.findByRole('button', { name: '承認' }))

    await waitFor(() => expect(displayedToasts()).toEqual(['写真を承認しました']))
  })

  it('位置情報の確認ページからログインしたら、お知らせが 1 件だけ出る', async () => {
    const user = userEvent.setup()
    mockFetch.mockImplementation(async (url: string) =>
      url.endsWith('/auth/login')
        ? respondJson({ user: { id: 2, email: 'user@example.com', username: 'user' }, token: 'fake-token' })
        : respondJson({}, 404)
    )

    renderAppAt('/review-location?token=review-token')
    await user.click(await screen.findByRole('button', { name: 'ログイン' }))
    await user.type(await screen.findByLabelText('メールアドレス'), 'user@example.com')
    await user.type(screen.getByLabelText('パスワード'), 'Password1')
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'ログイン' }))

    await waitFor(() => expect(displayedToasts()).toEqual(['ログインしました']))
  })
})
