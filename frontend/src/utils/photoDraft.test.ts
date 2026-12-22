import { describe, it, expect } from 'vitest'
import type { KeywordTag } from '../components/KeywordSection'
import type { PhotoAnalyzeResponse } from './photoAnalyzeApi'
import {
  applyAiValues,
  applyCommonValues,
  createPhotoDraft,
  editPhotoDraft,
  getMissingFields,
  hasAiFilledField,
  isSamePhoto,
  isTooFarFromGps,
  needsAnalysis,
  sortByTakenAt,
  toCreatePhotoRequest,
  type CommonValues,
  type PhotoDraft,
} from './photoDraft'
import { DEVICE_TYPE_SLR, DEVICE_TYPE_SMARTPHONE, WEATHER_RAIN, WEATHER_SUNNY } from './codeConstants'
import type { ExifData } from './extractExif'

/**
 * Spec#162: 投稿画面の写真1枚分のデータの決まり（期待値は spec の 3.1〜3.5 から）
 */

const TOKYO_STATION = { lat: 35.6812, lng: 139.7671 }

function tag(tagId: number, displayName = `タグ${tagId}`): KeywordTag {
  return { tagId, slug: `tag-${tagId}`, displayName, categoryCodes: [201], sortOrder: tagId }
}
const TAGS = [1, 2, 3, 4, 5, 6].map((id) => tag(id))

function draft(overrides: Partial<PhotoDraft> = {}, exif: Partial<ExifData> = {}): PhotoDraft {
  const base = createPhotoDraft({
    id: 'photo-1',
    file: new File(['x'], 'photo.jpg', { type: 'image/jpeg' }),
    exif: { takenAt: '2025-11-11T14:30:00', ...exif },
    thumbnail: { url: 'blob:thumb', width: 400, height: 300 },
  })
  return { ...base, ...overrides }
}

function analyzed(overrides: Partial<PhotoAnalyzeResponse> = {}): PhotoAnalyzeResponse {
  return {
    categories: [204, 201],
    weather: WEATHER_SUNNY,
    confidence: {},
    analyzeToken: 'token-1',
    parentFallbacks: [],
    exifRulesFired: [],
    suggestedTags: [
      { tagId: 1, slug: 'tag-1', displayName: 'タグ1', confidence: 70 },
      { tagId: 2, slug: 'tag-2', displayName: 'タグ2', confidence: 90 },
      { tagId: 3, slug: 'tag-3', displayName: 'タグ3', confidence: 80 },
      { tagId: 4, slug: 'tag-4', displayName: 'タグ4', confidence: 60 },
    ],
    ...overrides,
  }
}

const NO_COMMON: CommonValues = { category: null, weather: null, deviceType: null, keywordIds: [] }
const ids = (photo: PhotoDraft) => photo.keywords.map((keyword) => keyword.tagId)

describe('createPhotoDraft', () => {
  it('GPS のある写真は場所が入り、スマートフォンの写真は機材種別が入る', () => {
    const photo = draft({}, { latitude: 35, longitude: 139, isSmartphone: true })
    expect(photo.position).toEqual({ lat: 35, lng: 139 })
    expect(photo.deviceType).toBe(DEVICE_TYPE_SMARTPHONE)
    expect(getMissingFields(photo)).toEqual({ location: false, deviceType: false, category: true })
  })

  it('GPS のない写真は、場所が未指定のままになる', () => {
    const photo = draft()
    expect(photo.position).toBeNull()
    expect(getMissingFields(photo)).toEqual({ location: true, deviceType: true, category: true })
  })
})

describe('並び順と同じ写真の判定', () => {
  it('撮影日時の古い順に並べる', () => {
    const newer = draft({ id: 'newer' }, { takenAt: '2025-11-12T00:00:00' })
    const older = draft({ id: 'older' }, { takenAt: '2024-01-01T00:00:00' })
    expect(sortByTakenAt([newer, older]).map((photo) => photo.id)).toEqual(['older', 'newer'])
  })

  it('ファイル名・大きさ・撮影日時がすべて同じときだけ、同じ写真とみなす', () => {
    const photo = draft()
    const sameName = (content: string) => new File([content], 'photo.jpg')
    expect(isSamePhoto(photo, sameName('y'), '2025-11-11T14:30:00')).toBe(true)
    expect(isSamePhoto(photo, sameName('yy'), '2025-11-11T14:30:00')).toBe(false)
    expect(isSamePhoto(photo, sameName('y'), '2025-11-11T14:30:01')).toBe(false)
    expect(isSamePhoto(photo, new File(['y'], 'other.jpg'), '2025-11-11T14:30:00')).toBe(false)
  })
})

describe('isTooFarFromGps', () => {
  const gps = { latitude: TOKYO_STATION.lat, longitude: TOKYO_STATION.lng }

  it('GPS から1km を超えた場所だけを、遠すぎるとする', () => {
    expect(isTooFarFromGps(draft({}, gps))).toBe(false)
    expect(isTooFarFromGps(draft({ position: { lat: 35.689, lng: TOKYO_STATION.lng } }, gps))).toBe(false)
    expect(isTooFarFromGps(draft({ position: { lat: 35.691, lng: TOKYO_STATION.lng } }, gps))).toBe(true)
  })

  it('GPS のない写真には、距離の制限がない', () => {
    expect(isTooFarFromGps(draft({ position: { lat: 0, lng: 0 } }))).toBe(false)
  })
})

describe('needsAnalysis', () => {
  const filled: Partial<PhotoDraft> = {
    category: '夜景',
    weather: WEATHER_RAIN,
    keywords: [{ tagId: 1, source: 'user' }],
  }

  it.each([
    ['カテゴリーが空', { category: null }],
    ['天気が空', { weather: null }],
    ['詳細カテゴリーが0個', { keywords: [] }],
  ])('%s の写真は解析する', (_label, empty) => {
    expect(needsAnalysis(draft({ ...filled, ...empty }))).toBe(true)
  })

  it('3つとも入っている写真は解析しない', () => {
    expect(needsAnalysis(draft(filled))).toBe(false)
  })
})

describe('applyAiValues', () => {
  it('空の項目を AI の値で埋め、詳細カテゴリーは確からしい順に3つまで入れる', () => {
    const photo = applyAiValues(draft(), analyzed(), TAGS)
    expect(photo.category).toBe('夜景')
    expect(photo.weather).toBe(WEATHER_SUNNY)
    expect(ids(photo)).toEqual([2, 3, 1])
    expect(photo.aiFilled).toEqual({ category: true, weather: true, keywords: true })
    expect(photo.analyzeToken).toBe('token-1')
    expect(hasAiFilledField(photo)).toBe(true)
  })

  it('ユーザーが入れた値は変えず、詳細カテゴリーが1つでもあれば足さない。それでもトークンは付ける', () => {
    const photo = applyAiValues(
      draft({ category: '自然風景', weather: WEATHER_RAIN, keywords: [{ tagId: 6, source: 'common' }] }),
      analyzed(),
      TAGS
    )
    expect(photo.category).toBe('自然風景')
    expect(photo.weather).toBe(WEATHER_RAIN)
    expect(ids(photo)).toEqual([6])
    expect(hasAiFilledField(photo)).toBe(false)
    expect(photo.analyzeToken).toBe('token-1')
  })

  it('AI が決められなかった項目は空のままで、印も付かない', () => {
    const photo = applyAiValues(draft(), analyzed({ categories: [], weather: null, suggestedTags: [] }), TAGS)
    expect(photo.category).toBeNull()
    expect(hasAiFilledField(photo)).toBe(false)
  })
})

describe('editPhotoDraft（1枚分の編集）', () => {
  it('AI が埋めた項目を直すと、その項目だけ印が外れる', () => {
    const photo = editPhotoDraft(applyAiValues(draft(), analyzed(), TAGS), { category: '動物' })
    expect(photo.category).toBe('動物')
    expect(photo.aiFilled).toEqual({ category: false, weather: true, keywords: true })
  })

  it('天気は消せる', () => {
    const photo = editPhotoDraft(applyAiValues(draft(), analyzed(), TAGS), { weather: null })
    expect(photo.weather).toBeNull()
    expect(photo.aiFilled.weather).toBe(false)
  })

  it('詳細カテゴリーを直すと、残した AI の値は AI 由来のまま、足した値はユーザー由来になる', () => {
    const photo = editPhotoDraft(applyAiValues(draft(), analyzed(), TAGS), { keywordIds: [2, 6] })
    expect(photo.keywords).toEqual([
      expect.objectContaining({ tagId: 2, source: 'ai' }),
      expect.objectContaining({ tagId: 6, source: 'user' }),
    ])
    expect(photo.aiFilled.keywords).toBe(false)
  })

  it('解析の上限で投稿できない写真は、カテゴリー・天気・詳細カテゴリーを全部入れると投稿できるようになる', () => {
    const blocked = draft({ postBlock: 'analyze_quota' })
    const partly = editPhotoDraft(blocked, { category: '夜景', weather: WEATHER_RAIN })
    expect(partly.postBlock).toBe('analyze_quota')
    expect(editPhotoDraft(partly, { keywordIds: [1] }).postBlock).toBeNull()
  })

  it('審査で断られた写真は、項目を入れても投稿できないまま', () => {
    const blocked = draft({ postBlock: 'quarantined', category: '夜景', weather: WEATHER_RAIN })
    expect(editPhotoDraft(blocked, { keywordIds: [1] }).postBlock).toBe('quarantined')
  })
})

describe('applyCommonValues（全体に当てはめる）', () => {
  it('選んだ項目だけを当てはめ、カテゴリーと天気は置き換える', () => {
    const photo = draft({ category: '自然風景', weather: WEATHER_SUNNY })
    const applied = applyCommonValues(photo, { ...NO_COMMON, category: '夜景' }, TAGS)
    expect(applied.category).toBe('夜景')
    expect(applied.weather).toBe(WEATHER_SUNNY)
  })

  it('機材種別は、空の写真にだけ入る', () => {
    const common = { ...NO_COMMON, deviceType: DEVICE_TYPE_SLR }
    expect(applyCommonValues(draft(), common, TAGS).deviceType).toBe(DEVICE_TYPE_SLR)
    expect(applyCommonValues(draft({ deviceType: DEVICE_TYPE_SMARTPHONE }), common, TAGS).deviceType).toBe(
      DEVICE_TYPE_SMARTPHONE
    )
  })

  it('詳細カテゴリーは足し、3つを超えたら、写真ごと → 共通 → AI の順で残して印を付ける', () => {
    const photo = draft({
      keywords: [
        { tagId: 1, source: 'ai' },
        { tagId: 2, source: 'ai' },
        { tagId: 3, source: 'user' },
      ],
    })
    const applied = applyCommonValues(photo, { ...NO_COMMON, keywordIds: [4] }, TAGS)
    expect(applied.keywords.map(({ tagId, source }) => [tagId, source])).toEqual([
      [3, 'user'],
      [4, 'common'],
      [1, 'ai'],
    ])
    expect(applied.hasKeywordOverflow).toBe(true)
  })

  it('3つに収まれば、入りきらない印は付かない', () => {
    const applied = applyCommonValues(
      draft({ keywords: [{ tagId: 1, source: 'user' }] }),
      { ...NO_COMMON, keywordIds: [2, 3] },
      TAGS
    )
    expect(ids(applied)).toEqual([1, 2, 3])
    expect(applied.hasKeywordOverflow).toBe(false)
  })

  it('表示名が同じ詳細カテゴリー（牧場の Farm と Ranch など）は、まとめて1つと数える', () => {
    const tags = [tag(1, '牧場'), tag(2, '牧場'), tag(3), tag(4)]
    const applied = applyCommonValues(
      draft({ keywords: [{ tagId: 1, source: 'user' }, { tagId: 2, source: 'user' }] }),
      { ...NO_COMMON, keywordIds: [3, 4] },
      tags
    )
    expect(ids(applied)).toEqual([1, 2, 3, 4])
    expect(applied.hasKeywordOverflow).toBe(false)
  })

  it('AI が埋めた値を置き換え、置き換えた項目の印を外す', () => {
    const photo = applyAiValues(draft(), analyzed(), TAGS)
    const applied = applyCommonValues(photo, { ...NO_COMMON, weather: WEATHER_RAIN }, TAGS)
    expect(applied.weather).toBe(WEATHER_RAIN)
    expect(applied.aiFilled).toEqual({ category: true, weather: false, keywords: true })
  })

  it('AI の詳細カテゴリーと同じものを当てはめると、ユーザー由来になる', () => {
    const photo = applyAiValues(draft(), analyzed(), TAGS)
    const applied = applyCommonValues(photo, { ...NO_COMMON, keywordIds: [2] }, TAGS)
    expect(applied.keywords.map(({ tagId, source }) => [tagId, source])).toEqual([
      [2, 'common'],
      [3, 'ai'],
      [1, 'ai'],
    ])
    expect(applied.hasKeywordOverflow).toBe(false)
  })

  it.each([
    ['完了した写真', { status: 'completed' as const }],
    ['審査で断られた写真', { postBlock: 'quarantined' as const }],
  ])('%s には当てはめない', (_label, overrides) => {
    const photo = draft(overrides)
    expect(applyCommonValues(photo, { ...NO_COMMON, category: '夜景' }, TAGS)).toBe(photo)
  })

  it('解析の上限で投稿できない写真も、3つとも当てはめると投稿できるようになる', () => {
    const applied = applyCommonValues(
      draft({ postBlock: 'analyze_quota' }),
      { category: '夜景', weather: WEATHER_RAIN, deviceType: null, keywordIds: [1] },
      TAGS
    )
    expect(applied.postBlock).toBeNull()
  })
})

describe('AI が埋めた値の記録（計測用）', () => {
  it('AI が埋めた値だけを、あとから直しても覚えている', () => {
    const photo = editPhotoDraft(
      applyAiValues(draft({ weather: WEATHER_RAIN }), analyzed(), TAGS),
      { category: '動物' }
    )
    expect(photo.aiValues).toEqual({ category: '夜景', weather: null, tagIds: [2, 3, 1] })
  })
})

describe('toCreatePhotoRequest', () => {
  it('写真ごとの値を投稿 API の形にする', () => {
    const photo = draft(
      {
        category: '夜景',
        weather: WEATHER_RAIN,
        deviceType: DEVICE_TYPE_SLR,
        placeName: '東京スカイツリー',
        crop: { centerX: 0.25, centerY: 0.75, zoom: 2 },
        keywords: [{ tagId: 1, source: 'ai' }, { tagId: 2, source: 'user' }, { tagId: 3, source: 'common' }],
        analyzeToken: 'token-1',
      },
      { latitude: 35, longitude: 139, takenAtOffsetMinutes: 0, cameraBody: 'NIKON Z 6', iso: 100 }
    )
    expect(toCreatePhotoRequest(photo, 'uploads/1/a.jpg')).toEqual({
      s3ObjectKey: 'uploads/1/a.jpg',
      placeName: '東京スカイツリー',
      takenAt: '2025-11-11T14:30:00',
      takenAtOffsetMinutes: 0,
      takenAtOffsetSource: 1601,
      latitude: 35,
      longitude: 139,
      categories: ['夜景'],
      weather: WEATHER_RAIN,
      deviceType: DEVICE_TYPE_SLR,
      cameraBody: 'NIKON Z 6',
      iso: 100,
      cropCenterX: 0.25,
      cropCenterY: 0.75,
      cropZoom: 2,
      locationFromExif: true,
      tagIds: [1, 2, 3],
      aiOriginatedTagIds: [1],
      analyzeToken: 'token-1',
    })
  })

  it('入れていない項目は送らない', () => {
    const photo = draft({ category: '夜景', deviceType: DEVICE_TYPE_SLR, position: TOKYO_STATION })
    const request = toCreatePhotoRequest(photo, 'uploads/1/a.jpg')
    for (const key of ['placeName', 'weather', 'tagIds', 'aiOriginatedTagIds', 'analyzeToken', 'takenAtOffsetMinutes', 'takenAtOffsetSource'] as const) {
      expect(request[key]).toBeUndefined()
    }
    expect(request.locationFromExif).toBe(false)
    expect(request).toMatchObject({ cropCenterX: 0.5, cropCenterY: 0.5, cropZoom: 1 })
  })
})
