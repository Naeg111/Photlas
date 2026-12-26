/**
 * Spec#162: 投稿画面の写真1枚分のデータと、その決まり
 *
 * 画面から切り離した純粋な関数にしてある。どの関数も、渡された写真を書き換えずに新しい値を返す。
 */

import type { KeywordTag } from '../components/KeywordSection'
import type { MatchConfidence, PhotoMatch } from '../native/photoMatching'
import {
  CATEGORY_LABELS,
  DEVICE_TYPE_SMARTPHONE,
  LOCATION_CONFIDENCE_HIGH,
  LOCATION_CONFIDENCE_LOW,
  LOCATION_CONFIDENCE_MEDIUM,
  LOCATION_SOURCE_EXIF_GPS,
  LOCATION_SOURCE_MANUAL,
  LOCATION_SOURCE_RECORDING,
  SHOT_AT_OFFSET_SOURCE_CAMERA_CLOCK,
  SHOT_AT_OFFSET_SOURCE_EXIF,
} from './codeConstants'
import { PHOTO_BATCH } from './constants'
import type { ExifData } from './extractExif'
import { geoDistance, MAX_GPS_DISTANCE_METERS } from './geoDistance'
import type { PhotoAnalyzeResponse, SuggestedTag } from './photoAnalyzeApi'
import type { PhotoFile } from './photoFile'
import type { CreatePhotoRequest } from './photoPostingApi'

export interface LatLng {
  lat: number
  lng: number
}

/**
 * 詳細カテゴリーを誰が選んだか（投稿 API の aiOriginatedTagIds と、3つを超えたときに残す順に使う）
 * - user: 写真ごとにユーザーが選んだ
 * - common: 「全体に当てはめる」で足した
 * - ai: AI が提案した
 */
export type KeywordSource = 'user' | 'common' | 'ai'

export interface DraftKeyword {
  tagId: number
  source: KeywordSource
  /** AI の提案に付いてくる表示名。タグの一覧を取れなかったときの表示に使う */
  displayName?: string
}

/** トリミングの範囲。中心は画像の幅・高さに対する割合（0〜1） */
export interface PhotoCrop {
  centerX: number
  centerY: number
  zoom: number
}

/** 一覧に出す縮小画像。トリミングの範囲を計算するため、縦横の大きさも持つ */
export interface PhotoThumbnail {
  url: string
  width: number
  height: number
}

/** 解析・送信の進み具合。waiting は解析と送信の順番待ち */
export type PhotoDraftStatus = 'idle' | 'waiting' | 'analyzing' | 'sending' | 'completed' | 'failed'

/**
 * 投稿できない理由
 * - analyze_quota: 解析が24時間の上限に達した（項目を全部入れれば、解析なしで投稿できる）
 * - quarantined: 写真より先に、審査で「隔離」の結果が届いた（投稿できるようにはならない）
 */
export type PostBlock = 'analyze_quota' | 'quarantined'

/** AI が埋めた項目か（画面の「AI」の印） */
export interface AiFilledFields {
  category: boolean
  weather: boolean
  keywords: boolean
}

/** AI が埋めた値。埋めなかった項目は null・空 */
export interface AiFilledValues {
  category: string | null
  weather: number | null
  tagIds: number[]
}

export interface PhotoDraft {
  id: string
  file: PhotoFile
  exif: ExifData
  /** 位置の記録から推定した結果（アプリだけ。Spec#165）。GPS のある写真などは null */
  match: PhotoMatch | null
  thumbnail: PhotoThumbnail
  position: LatLng | null
  placeName: string
  crop: PhotoCrop
  /** カテゴリー名（CATEGORY_LABELS の日本語名。投稿 API にもこの名前で送る） */
  category: string | null
  weather: number | null
  deviceType: number | null
  keywords: DraftKeyword[]
  /** 「全体に当てはめる」で、詳細カテゴリーが3つに入りきらなかった */
  hasKeywordOverflow: boolean
  aiFilled: AiFilledFields
  /** AI が埋めた値。ユーザーが直しても変えない（直したかを計測で比べるため） */
  aiValues: AiFilledValues
  analyzeToken: string | null
  status: PhotoDraftStatus
  postBlock: PostBlock | null
}

/** 「まとめて入力」の欄の値。選んでいない項目は null・空 */
export interface CommonValues {
  category: string | null
  weather: number | null
  deviceType: number | null
  keywordIds: number[]
}

/** 1枚分の編集で変えられる項目 */
export type PhotoDraftEdit = Partial<
  Pick<PhotoDraft, 'position' | 'placeName' | 'crop' | 'category' | 'weather' | 'deviceType'>
> & { keywordIds?: number[] }

export interface MissingFields {
  location: boolean
  deviceType: boolean
  category: boolean
}

export const DEFAULT_CROP: PhotoCrop = { centerX: 0.5, centerY: 0.5, zoom: 1 }

const NOT_AI_FILLED: AiFilledFields = { category: false, weather: false, keywords: false }
const NO_AI_VALUES: AiFilledValues = { category: null, weather: null, tagIds: [] }

/** 並び順が分からないタグを後ろに回すための値 */
const UNKNOWN_SORT_ORDER = 9999

/** 3つを超えたときに残す順 */
const KEYWORD_PRIORITY: readonly KeywordSource[] = ['user', 'common', 'ai']

interface NewPhoto {
  id: string
  file: PhotoFile
  exif: ExifData
  thumbnail: PhotoThumbnail
}

export function createPhotoDraft({ id, file, exif, thumbnail }: NewPhoto): PhotoDraft {
  return {
    id,
    file,
    exif,
    match: null,
    thumbnail,
    position: getGpsPosition(exif),
    placeName: '',
    crop: DEFAULT_CROP,
    category: null,
    weather: null,
    // Spec#46: スマートフォンで撮った写真は、機材種別を自動で入れる
    deviceType: exif.isSmartphone ? DEVICE_TYPE_SMARTPHONE : null,
    keywords: [],
    hasKeywordOverflow: false,
    aiFilled: NOT_AI_FILLED,
    aiValues: NO_AI_VALUES,
    analyzeToken: null,
    status: 'idle',
    postBlock: null,
  }
}

function getGpsPosition(exif: ExifData): LatLng | null {
  if (exif.latitude == null || exif.longitude == null) return null
  return { lat: exif.latitude, lng: exif.longitude }
}

/** 自動で入れた撮影場所（写真の GPS か、位置の記録から推定した場所）。ここから1km まで動かせる */
function getOriginPosition(draft: PhotoDraft): LatLng | null {
  return draft.match ? { lat: draft.match.latitude, lng: draft.match.longitude } : getGpsPosition(draft.exif)
}

/** 推定した撮影場所を入れる。推定し直したときは、動かしたピンも新しい場所に戻す */
export function applyPhotoMatch(draft: PhotoDraft, match: PhotoMatch): PhotoDraft {
  return { ...draft, match, position: { lat: match.latitude, lng: match.longitude } }
}

/** 撮影日時。推定した写真は、カメラの時計のずれを直した、撮影した場所の時刻 */
export function getTakenAt(draft: PhotoDraft): string {
  return draft.match?.takenAt ?? draft.exif.takenAt
}

/** 撮影場所の初めの値が、写真の GPS から入ったか（Spec#146） */
export function isLocationFromExif(draft: PhotoDraft): boolean {
  return getGpsPosition(draft.exif) !== null
}

/** 撮影日時の古い順に並べる。takenAt は桁のそろった文字列なので、文字列のまま比べられる */
export function sortByTakenAt(drafts: readonly PhotoDraft[]): PhotoDraft[] {
  return [...drafts].sort((a, b) => {
    const [takenAt, other] = [getTakenAt(a), getTakenAt(b)]
    if (takenAt === other) return 0
    return takenAt < other ? -1 : 1
  })
}

export function isSamePhoto(draft: Pick<PhotoDraft, 'file' | 'exif'>, file: PhotoFile, takenAt: string): boolean {
  return draft.file.name === file.name && draft.file.size === file.size && draft.exif.takenAt === takenAt
}

export function getMissingFields(draft: PhotoDraft): MissingFields {
  return {
    location: draft.position === null,
    deviceType: draft.deviceType === null,
    category: draft.category === null,
  }
}

/** Spec#146・Spec#165: 指定した場所が、写真の GPS か推定した場所から1km を超えているか */
export function isTooFarFromOrigin(draft: PhotoDraft): boolean {
  const origin = getOriginPosition(draft)
  if (!origin || !draft.position) return false
  return geoDistance(origin.lat, origin.lng, draft.position.lat, draft.position.lng) > MAX_GPS_DISTANCE_METERS
}

/** AI が埋める項目（カテゴリー・天気・詳細カテゴリー）に、空のものがあるか */
export function needsAnalysis(draft: PhotoDraft): boolean {
  return draft.category === null || draft.weather === null || draft.keywords.length === 0
}

export function hasAiFilledField(draft: PhotoDraft): boolean {
  return draft.aiFilled.category || draft.aiFilled.weather || draft.aiFilled.keywords
}

/** 直すことも送ることもできない写真か（投稿済み、または審査で断られた） */
export function isLockedDraft(draft: PhotoDraft): boolean {
  return draft.status === 'completed' || draft.postBlock === 'quarantined'
}

/** 「投稿する」（解析）へ進める写真か。カテゴリーは、空でも AI が埋める */
export function isReadyToAnalyze(draft: PhotoDraft): boolean {
  const missing = getMissingFields(draft)
  return !missing.location && !missing.deviceType && !isTooFarFromOrigin(draft)
}

/** 必須の項目がそろい、送れる写真か */
export function isReadyToSend(draft: PhotoDraft): boolean {
  return isReadyToAnalyze(draft) && draft.category !== null
}

/** これから送る対象か（投稿済みの写真と「投稿できない」写真は送らない） */
export function isSendTarget(draft: PhotoDraft): boolean {
  return draft.status !== 'completed' && draft.postBlock === null
}

/** 解析の上限で投稿できない写真は、AI に頼る項目がなくなれば投稿できる */
function releaseAnalyzeBlock(draft: PhotoDraft): PhotoDraft {
  if (draft.postBlock !== 'analyze_quota' || needsAnalysis(draft)) return draft
  return { ...draft, postBlock: null }
}

/** ユーザーが1枚分の編集画面で直した値を入れる。直した項目からは「AI」の印を外す */
export function editPhotoDraft(draft: PhotoDraft, { keywordIds, ...values }: PhotoDraftEdit): PhotoDraft {
  const edited: PhotoDraft = {
    ...draft,
    ...values,
    aiFilled: {
      category: draft.aiFilled.category && values.category === undefined,
      weather: draft.aiFilled.weather && values.weather === undefined,
      keywords: draft.aiFilled.keywords && keywordIds === undefined,
    },
  }
  if (keywordIds !== undefined) {
    edited.keywords = selectKeywords(draft.keywords, keywordIds)
    edited.hasKeywordOverflow = false
  }
  return releaseAnalyzeBlock(edited)
}

/** 選び直した結果に合わせる。残したものの出どころは変えず、足したものはユーザーが選んだことにする */
function selectKeywords(current: DraftKeyword[], selectedIds: number[]): DraftKeyword[] {
  return selectedIds.map(
    (tagId) => current.find((keyword) => keyword.tagId === tagId) ?? { tagId, source: 'user' }
  )
}

/** 「まとめて入力」の欄で選んだ項目だけを、写真に当てはめる */
export function applyCommonValues(
  draft: PhotoDraft,
  common: CommonValues,
  allTags: readonly KeywordTag[]
): PhotoDraft {
  if (isLockedDraft(draft)) return draft

  const { keywords, hasOverflow } = addCommonKeywords(draft.keywords, common.keywordIds, allTags)
  return releaseAnalyzeBlock({
    ...draft,
    category: common.category ?? draft.category,
    weather: common.weather ?? draft.weather,
    // スマホとカメラの写真を混ぜて投稿しても間違えないよう、入っている値は変えない
    deviceType: draft.deviceType ?? common.deviceType,
    keywords,
    hasKeywordOverflow: common.keywordIds.length > 0 ? hasOverflow : draft.hasKeywordOverflow,
    aiFilled: {
      category: draft.aiFilled.category && common.category === null,
      weather: draft.aiFilled.weather && common.weather === null,
      // 置き換えずに足すので、残った AI の値には印を残す
      keywords: draft.aiFilled.keywords && keywords.some((keyword) => keyword.source === 'ai'),
    },
  })
}

/** 共通の詳細カテゴリーを足し、3つを超えた分を、残す順に従って落とす */
function addCommonKeywords(
  current: DraftKeyword[],
  commonIds: number[],
  allTags: readonly KeywordTag[]
): { keywords: DraftKeyword[]; hasOverflow: boolean } {
  if (commonIds.length === 0) return { keywords: current, hasOverflow: false }

  const userIds = new Set(current.filter(({ source }) => source === 'user').map(({ tagId }) => tagId))
  const added = commonIds
    .filter((tagId) => !userIds.has(tagId))
    .map((tagId): DraftKeyword => ({ tagId, source: 'common' }))
  const addedIds = new Set(added.map(({ tagId }) => tagId))
  const merged = [...current.filter(({ tagId }) => !addedIds.has(tagId)), ...added]

  const ordered = KEYWORD_PRIORITY.flatMap((source) => merged.filter((keyword) => keyword.source === source))
  const keywords = limitKeywordGroups(ordered, allTags)
  return { keywords, hasOverflow: keywords.length < ordered.length }
}

/** 先頭から3つまで残す。表示名が同じもの（牧場の Farm と Ranch など）は、まとめて1つと数える（Spec#159） */
function limitKeywordGroups(keywords: DraftKeyword[], allTags: readonly KeywordTag[]): DraftKeyword[] {
  const nameById = new Map(allTags.map((tag) => [tag.tagId, tag.displayName]))
  const groups = new Set<string>()
  return keywords.filter(({ tagId }) => {
    const group = nameById.get(tagId) ?? `#${tagId}`
    if (!groups.has(group) && groups.size >= PHOTO_BATCH.MAX_KEYWORDS) return false
    groups.add(group)
    return true
  })
}

/** 空いている項目だけを AI の値で埋める。ユーザーが入れた値は変えない */
export function applyAiValues(
  draft: PhotoDraft,
  response: PhotoAnalyzeResponse,
  allTags: readonly KeywordTag[]
): PhotoDraft {
  const values: AiFilledValues = {
    category: draft.category === null ? findCategoryName(response.categories) : null,
    weather: draft.weather === null ? response.weather : null,
    tagIds: [],
  }
  // 1つでも入っていれば、AI の詳細カテゴリーは足さない
  const suggested = draft.keywords.length === 0 ? pickSuggestedTags(response.suggestedTags ?? [], allTags) : []
  values.tagIds = suggested.map((tag) => tag.tagId)

  return {
    ...draft,
    category: draft.category ?? values.category,
    weather: draft.weather ?? values.weather,
    keywords:
      suggested.length > 0
        ? suggested.map(({ tagId, displayName }) => ({ tagId, displayName, source: 'ai' }))
        : draft.keywords,
    aiFilled: {
      category: values.category !== null,
      weather: values.weather !== null,
      keywords: suggested.length > 0,
    },
    aiValues: values,
    analyzeToken: response.analyzeToken,
  }
}

/** AI は確からしい順に返す。Spec#159: カテゴリーは1つだけなので、最初の1件を使う */
function findCategoryName(categoryCodes: number[]): string | null {
  return categoryCodes.map((code) => CATEGORY_LABELS[code]).find((name) => name !== undefined) ?? null
}

/** Spec#142: 確からしい順（同じなら並び順 → slug の順）に3つまで選ぶ */
function pickSuggestedTags(suggested: SuggestedTag[], allTags: readonly KeywordTag[]): SuggestedTag[] {
  const sortOrderById = new Map(allTags.map((tag) => [tag.tagId, tag.sortOrder]))
  const sortOrderOf = (tag: SuggestedTag) => sortOrderById.get(tag.tagId) ?? UNKNOWN_SORT_ORDER
  return [...suggested]
    .sort(
      (a, b) =>
        b.confidence - a.confidence || sortOrderOf(a) - sortOrderOf(b) || a.slug.localeCompare(b.slug)
    )
    .slice(0, PHOTO_BATCH.MAX_KEYWORDS)
}

const LOCATION_CONFIDENCE_CODES: Readonly<Record<MatchConfidence, number>> = {
  high: LOCATION_CONFIDENCE_HIGH,
  medium: LOCATION_CONFIDENCE_MEDIUM,
  low: LOCATION_CONFIDENCE_LOW,
}

type LocationFields = Pick<CreatePhotoRequest, 'locationSource' | 'locationConfidence'>
type TakenAtFields = Pick<CreatePhotoRequest, 'takenAt' | 'takenAtOffsetMinutes' | 'takenAtOffsetSource'>

/** 場所をどう決めたか。ピンを動かしても変えない */
function toLocationFields(draft: PhotoDraft): LocationFields {
  if (draft.match) {
    return {
      locationSource: LOCATION_SOURCE_RECORDING,
      locationConfidence: LOCATION_CONFIDENCE_CODES[draft.match.confidence],
    }
  }
  return { locationSource: isLocationFromExif(draft) ? LOCATION_SOURCE_EXIF_GPS : LOCATION_SOURCE_MANUAL }
}

function toTakenAtFields({ exif, match }: PhotoDraft): TakenAtFields {
  if (match) {
    return {
      takenAt: match.takenAt,
      takenAtOffsetMinutes: match.offsetMinutes,
      takenAtOffsetSource: match.isOffsetFromPhoto ? SHOT_AT_OFFSET_SOURCE_EXIF : SHOT_AT_OFFSET_SOURCE_CAMERA_CLOCK,
    }
  }
  const hasOffset = exif.takenAtOffsetMinutes !== undefined
  return {
    takenAt: exif.takenAt,
    takenAtOffsetMinutes: exif.takenAtOffsetMinutes,
    takenAtOffsetSource: hasOffset ? SHOT_AT_OFFSET_SOURCE_EXIF : undefined,
  }
}

/** 投稿 API に送る形にする。場所のない写真は送れない（呼ぶ前に isReadyToSend で確かめる） */
export function toCreatePhotoRequest(draft: PhotoDraft, s3ObjectKey: string): CreatePhotoRequest {
  const { exif, position, category } = draft
  if (!position || !category) throw new Error('場所かカテゴリーのない写真は投稿できません')

  const tagIds = draft.keywords.map((keyword) => keyword.tagId)
  const aiTagIds = draft.keywords.filter(({ source }) => source === 'ai').map(({ tagId }) => tagId)
  return {
    s3ObjectKey,
    placeName: draft.placeName || undefined,
    ...toTakenAtFields(draft),
    latitude: position.lat,
    longitude: position.lng,
    categories: [category],
    weather: draft.weather ?? undefined,
    deviceType: draft.deviceType ?? undefined,
    cameraBody: exif.cameraBody,
    cameraLens: exif.cameraLens,
    focalLength35mm: exif.focalLength35mm,
    fValue: exif.fValue,
    shutterSpeed: exif.shutterSpeed,
    iso: exif.iso,
    imageWidth: exif.imageWidth,
    imageHeight: exif.imageHeight,
    cropCenterX: draft.crop.centerX,
    cropCenterY: draft.crop.centerY,
    cropZoom: draft.crop.zoom,
    ...toLocationFields(draft),
    // Spec#135: 送らないと photo_tags に保存されない
    tagIds: tagIds.length > 0 ? tagIds : undefined,
    aiOriginatedTagIds: tagIds.length > 0 ? aiTagIds : undefined,
    analyzeToken: draft.analyzeToken ?? undefined,
  }
}
