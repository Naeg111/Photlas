import { Page, expect } from '@playwright/test'

/**
 * Spec#55: Symbol Layer移行後のE2Eテスト用ヘルパー
 *
 * Symbol Layerで描画されたピンはDOMに存在しないため、
 * Mapbox GL JSの queryRenderedFeatures API を使用して
 * ピンの検出とクリックを行う。
 */

/** Symbol LayerのレイヤーID */
const UNCLUSTERED_LAYER_ID = 'unclustered-point'
const CLUSTER_LAYER_ID = 'clusters'
/** ピンの先端（座標の位置）から胴体までの高さ（px）。先端はピンの端なので、クリックが外れることがある */
const PIN_BODY_OFFSET_PX = 15

interface PinFeature {
  type: string
  geometry: { type: string; coordinates: [number, number] }
  properties: Record<string, any>
  /** 地図に描かれているピンの画像の名前（`pin-<色>-<件数>`。MapView の icon-image） */
  iconImage: string
}

interface PinsAndClusters {
  pins: PinFeature[]
  clusters: PinFeature[]
  pinCount: number
  clusterCount: number
}

/**
 * 地図が読み込まれ、起動時の自動の移動が終わるのを待つ。
 *
 * 地図は、起動するとズーム 0（地球全体）で表示され、少したってから現在地・国・東京のどれかへ自動で移る（Spec#106）。
 * これを待たずに地図を動かすと、後から自動の移動に上書きされる。移動のあいだは暗い幕が地図を覆い、クリックが
 * 地図に届かないので、幕が消えるのも待つ。
 */
export async function waitForMapReady(page: Page): Promise<void> {
  await expect(page.locator('.mapboxgl-map').first()).toBeVisible({ timeout: 15000 })
  await expect
    .poll(() => page.evaluate(() => (window as unknown as Record<string, any>).__photlas_map?.getZoom() ?? 0), {
      message: '起動時の自動の移動が終わる（ズームが 0 より大きくなる）',
      timeout: 20000,
    })
    .toBeGreaterThan(0)
  await expect(page.getByTestId('map-transition-overlay')).toHaveCount(0, { timeout: 10000 })
}

/**
 * 地図を指定の位置・ズームに移し、その範囲のピンが取得されるのを待つ（先に waitForMapReady を呼んでおく）。
 * ズーム 4 以下では、地図の自動回転（Spec#111）が始まるとピンが取得されないので、4 より大きい値を使う。
 */
export async function jumpToLocation(page: Page, lng: number, lat: number, zoom: number): Promise<void> {
  const spotsResponse = page.waitForResponse(/\/api\/v1\/spots\?/)
  await page.evaluate(
    ({ lng, lat, zoom }) => {
      const map = (window as unknown as Record<string, any>).__photlas_map
      map.jumpTo({ center: [lng, lat], zoom })
    },
    { lng, lat, zoom }
  )
  await spotsResponse
}

/**
 * 地図上に表示されているピンとクラスタを取得する
 */
export async function findPinsAndClusters(page: Page): Promise<PinsAndClusters> {
  const result = await page.evaluate(({ unclusteredLayer, clusterLayer }) => {
    const map = (window as unknown as Record<string, any>).__photlas_map
    if (!map?.queryRenderedFeatures) {
      return { pins: [], clusters: [] }
    }

    const toPinFeature = (f: any) => ({
      type: f.type,
      geometry: f.geometry,
      properties: f.properties,
      iconImage: f.layer?.layout?.['icon-image']?.primaryId?.name ?? '',
    })
    const pins = map.queryRenderedFeatures(undefined, { layers: [unclusteredLayer] }).map(toPinFeature)
    const clusters = map.queryRenderedFeatures(undefined, { layers: [clusterLayer] }).map(toPinFeature)

    return { pins, clusters }
  }, { unclusteredLayer: UNCLUSTERED_LAYER_ID, clusterLayer: CLUSTER_LAYER_ID })

  return {
    pins: result.pins,
    clusters: result.clusters,
    pinCount: result.pins.length,
    clusterCount: result.clusters.length,
  }
}

/**
 * 最初のピンをクリックする
 * Symbol Layerのフィーチャーからピクセル座標を算出してクリック
 */
export async function clickFirstPin(page: Page): Promise<boolean> {
  const point = await page.evaluate(({ layerId }) => {
    const map = (window as unknown as Record<string, any>).__photlas_map
    if (!map?.queryRenderedFeatures || !map?.project) return null

    const features = map.queryRenderedFeatures(undefined, { layers: [layerId] })
    if (features.length === 0) return null

    const coords = features[0].geometry.coordinates
    const projected = map.project(coords)
    return { x: projected.x, y: projected.y }
  }, { layerId: UNCLUSTERED_LAYER_ID })

  if (!point) return false

  await page.mouse.click(point.x, point.y - PIN_BODY_OFFSET_PX)
  return true
}

/**
 * 最初のクラスタをクリックする
 */
export async function clickFirstCluster(page: Page): Promise<boolean> {
  const point = await page.evaluate(({ layerId }) => {
    const map = (window as unknown as Record<string, any>).__photlas_map
    if (!map?.queryRenderedFeatures || !map?.project) return null

    const features = map.queryRenderedFeatures(undefined, { layers: [layerId] })
    if (features.length === 0) return null

    const coords = features[0].geometry.coordinates
    const projected = map.project(coords)
    return { x: projected.x, y: projected.y }
  }, { layerId: CLUSTER_LAYER_ID })

  if (!point) return false

  await page.mouse.click(point.x, point.y - PIN_BODY_OFFSET_PX)
  return true
}

/**
 * ピンまたはクラスタが表示されるのを待機する
 */
export async function waitForPinsOrClusters(page: Page, timeout: number = 10000): Promise<PinsAndClusters> {
  let result: PinsAndClusters = { pins: [], clusters: [], pinCount: 0, clusterCount: 0 }

  await expect(async () => {
    result = await findPinsAndClusters(page)
    expect(result.pinCount + result.clusterCount).toBeGreaterThan(0)
  }).toPass({ timeout })

  return result
}
