import { Geolocation, type Position } from '@capacitor/geolocation'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getCurrentLocation, queryLocationPermission, watchLocation } from './geolocation'
import { isNativeApp } from './nativeApp'

vi.mock('./nativeApp', () => ({ isNativeApp: vi.fn() }))
vi.mock('@capacitor/geolocation', () => ({
  Geolocation: { checkPermissions: vi.fn(), getCurrentPosition: vi.fn(), watchPosition: vi.fn(), clearWatch: vi.fn() },
}))

/** Spec#163: 現在地の取り方（Web はブラウザの機能、アプリは Capacitor のプラグイン）のテスト */
const TOKYO = { coords: { latitude: 35.68, longitude: 139.76 } } as Position
const TOKYO_LOCATION = { lat: 35.68, lng: 139.76 }

describe('geolocation', () => {
  const browserGeolocation = { getCurrentPosition: vi.fn(), watchPosition: vi.fn(), clearWatch: vi.fn() }
  const queryPermission = vi.fn()

  beforeEach(() => {
    vi.resetAllMocks()
    vi.stubGlobal('navigator', { geolocation: browserGeolocation, permissions: { query: queryPermission } })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  describe('アプリ', () => {
    beforeEach(() => {
      vi.mocked(isNativeApp).mockReturnValue(true)
    })

    afterEach(() => {
      // ブラウザの機能も使うと、許可の確認が2回出ることがある
      expect(browserGeolocation.getCurrentPosition).not.toHaveBeenCalled()
      expect(browserGeolocation.watchPosition).not.toHaveBeenCalled()
      expect(queryPermission).not.toHaveBeenCalled()
    })

    it('Spec#163 - 許可の状態を、許可を求めずに調べる', async () => {
      vi.mocked(Geolocation.checkPermissions).mockResolvedValue({ location: 'prompt', coarseLocation: 'prompt' })

      await expect(queryLocationPermission()).resolves.toBe('prompt')
    })

    it('Spec#163 - 端末の位置情報がオフなら、許可されていないものとして扱う', async () => {
      vi.mocked(Geolocation.checkPermissions).mockRejectedValue(new Error('Location services are not enabled'))

      await expect(queryLocationPermission()).resolves.toBe('denied')
    })

    it('Spec#163 - 現在地を1回取る。取れなければ null を返す', async () => {
      vi.mocked(Geolocation.getCurrentPosition).mockResolvedValueOnce(TOKYO)
      vi.mocked(Geolocation.getCurrentPosition).mockRejectedValueOnce(new Error('denied'))

      await expect(getCurrentLocation({ enableHighAccuracy: true })).resolves.toEqual(TOKYO_LOCATION)
      await expect(getCurrentLocation({ enableHighAccuracy: true })).resolves.toBeNull()
      expect(Geolocation.getCurrentPosition).toHaveBeenCalledWith({ enableHighAccuracy: true })
    })

    it('Spec#163 - 現在地が変わるたびに知らせ、止めるとプラグインの見守りも止める', async () => {
      const handleUpdate = vi.fn()
      vi.mocked(Geolocation.watchPosition).mockResolvedValue('watch-1')

      const stop = watchLocation(handleUpdate)
      const notify = vi.mocked(Geolocation.watchPosition).mock.calls[0][1]
      notify(TOKYO)
      notify(null, new Error('denied'))
      stop()
      notify(TOKYO)

      expect(handleUpdate.mock.calls).toEqual([[TOKYO_LOCATION]])
      await vi.waitFor(() => expect(Geolocation.clearWatch).toHaveBeenCalledWith({ id: 'watch-1' }))
    })

    it('Spec#163 - 見守りを始められなくても、例外を投げない', async () => {
      vi.mocked(Geolocation.watchPosition).mockRejectedValue(new Error('not enabled'))

      const stop = watchLocation(vi.fn())
      stop()
      await new Promise(resolve => setTimeout(resolve))

      expect(Geolocation.clearWatch).not.toHaveBeenCalled()
    })
  })

  describe('Web', () => {
    beforeEach(() => {
      vi.mocked(isNativeApp).mockReturnValue(false)
    })

    afterEach(() => {
      expect(Geolocation.getCurrentPosition).not.toHaveBeenCalled()
      expect(Geolocation.watchPosition).not.toHaveBeenCalled()
    })

    it('Spec#163 - 許可の状態を調べる。調べられないブラウザでは unknown を返す', async () => {
      queryPermission.mockResolvedValueOnce({ state: 'granted' })
      queryPermission.mockRejectedValueOnce(new TypeError('not supported'))

      await expect(queryLocationPermission()).resolves.toBe('granted')
      await expect(queryLocationPermission()).resolves.toBe('unknown')
      vi.stubGlobal('navigator', {})
      await expect(queryLocationPermission()).resolves.toBe('unknown')
    })

    it('Spec#163 - 現在地を1回取る。取れない・使えないときは null を返す', async () => {
      browserGeolocation.getCurrentPosition.mockImplementationOnce(resolve => resolve(TOKYO))
      browserGeolocation.getCurrentPosition.mockImplementationOnce((_resolve, reject) => reject(new Error('denied')))

      await expect(getCurrentLocation({ enableHighAccuracy: true })).resolves.toEqual(TOKYO_LOCATION)
      await expect(getCurrentLocation({ enableHighAccuracy: true })).resolves.toBeNull()
      vi.stubGlobal('navigator', {})
      await expect(getCurrentLocation({ enableHighAccuracy: true })).resolves.toBeNull()
    })

    it('Spec#163 - 現在地が変わるたびに知らせ、止めるとブラウザの見守りも止める', () => {
      const handleUpdate = vi.fn()
      browserGeolocation.watchPosition.mockImplementation(notify => { notify(TOKYO); return 5 })

      watchLocation(handleUpdate)()

      expect(handleUpdate).toHaveBeenCalledWith(TOKYO_LOCATION)
      expect(browserGeolocation.clearWatch).toHaveBeenCalledWith(5)
    })
  })
})
