import { Geolocation } from '@capacitor/geolocation'
import { isNativeApp } from './nativeApp'

/**
 * Spec#163: 現在地の取り方をまとめたもの。
 *
 * アプリでは、WebView（アプリの中のブラウザ）の機能ではなく Capacitor のプラグインを使う。
 * WebView の機能だと、許可の確認が「アプリの許可」と「WebView の許可」の2回出ることがあるため。
 */

export interface UserLocation {
  lat: number
  lng: number
}

/** unknown は、許可の状態を調べられないブラウザ */
export type LocationPermission = 'granted' | 'denied' | 'prompt' | 'unknown'

interface HasCoordinates {
  coords: { latitude: number; longitude: number }
}

function toUserLocation({ coords }: HasCoordinates): UserLocation {
  return { lat: coords.latitude, lng: coords.longitude }
}

/** 位置情報の許可の状態を調べる。許可を求める確認は出さない */
export function queryLocationPermission(): Promise<LocationPermission> {
  return isNativeApp() ? queryAppPermission() : queryBrowserPermission()
}

async function queryAppPermission(): Promise<LocationPermission> {
  try {
    const { location } = await Geolocation.checkPermissions()
    return location === 'granted' || location === 'denied' ? location : 'prompt'
  } catch {
    // 端末の設定で位置情報がオフになっている
    return 'denied'
  }
}

async function queryBrowserPermission(): Promise<LocationPermission> {
  try {
    const { state } = await navigator.permissions.query({ name: 'geolocation' })
    return state
  } catch {
    // 調べる機能がないブラウザ（Safari 15 以前など）
    return 'unknown'
  }
}

/** 現在地を1回取る。まだ許可されていなければ、許可を求める確認が出る。取れなければ null */
export async function getCurrentLocation(options: PositionOptions): Promise<UserLocation | null> {
  try {
    return toUserLocation(await (isNativeApp() ? Geolocation.getCurrentPosition(options) : getBrowserPosition(options)))
  } catch {
    return null
  }
}

function getBrowserPosition(options: PositionOptions): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(resolve, reject, options)
  })
}

/**
 * 現在地が変わるたびに知らせる。まだ許可されていなければ、許可を求める確認が出る。取れないときは何も知らせない。
 * @returns 見守りを止める処理
 */
export function watchLocation(onUpdate: (location: UserLocation) => void): () => void {
  return isNativeApp() ? watchAppLocation(onUpdate) : watchBrowserLocation(onUpdate)
}

const WATCH_OPTIONS: PositionOptions = { enableHighAccuracy: true }

function watchAppLocation(onUpdate: (location: UserLocation) => void): () => void {
  let isStopped = false
  const watching = Geolocation.watchPosition(WATCH_OPTIONS, (position) => {
    if (position && !isStopped) onUpdate(toUserLocation(position))
  })
  // 始められなかったときは、現在地が出ないだけにする
  watching.catch(() => {})

  return () => {
    isStopped = true
    watching.then(id => Geolocation.clearWatch({ id })).catch(() => {})
  }
}

function watchBrowserLocation(onUpdate: (location: UserLocation) => void): () => void {
  if (!('geolocation' in navigator)) return () => {}
  const id = navigator.geolocation.watchPosition(
    position => onUpdate(toUserLocation(position)),
    () => {},
    WATCH_OPTIONS
  )
  // テストでは、終わるときに navigator.geolocation が差し替わっていることがある
  return () => navigator.geolocation?.clearWatch?.(id)
}
