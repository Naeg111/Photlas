import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SearchBoxCore, SessionToken } from '@mapbox/search-js-core'
import { MapPin } from 'lucide-react'
import { MAPBOX_ACCESS_TOKEN } from '../config/mapbox'
import { useDebouncedCallback } from '../hooks/useDebouncedCallback'
import { MAPBOX_LANGUAGE_MAP, type SupportedLanguage } from '../i18n'
import { PHOTO_UPLOAD } from '../utils/constants'
import type { LatLng } from '../utils/photoDraft'
import { sortSuggestionsByRelevance } from '../utils/sortSuggestions'
import { Input } from './ui/input'
import { Label } from './ui/label'

/** 入力が止まってから、候補を探すまでの時間（ミリ秒） */
const SEARCH_DEBOUNCE_MS = 300

/** 施設名・店名の検索の候補 */
interface PlaceSuggestion {
  name: string
  full_address?: string
  mapbox_id: string
}

interface PlaceNameFieldProps {
  value: string
  /** 写真の場所。近くの施設を優先して候補に出す */
  position: LatLng | null
  onChange: (value: string) => void
}

/** 場所の名前（施設名・店名）の入力欄。候補から選んでも、自由に入力してもよい */
export function PlaceNameField({ value, position, onChange }: Readonly<PlaceNameFieldProps>) {
  const { t } = useTranslation()
  const { suggestions, search, clear } = usePlaceSuggestions(position)

  const handleChange = (next: string) => {
    onChange(next)
    if (next.trim()) search(next)
    else clear()
  }

  const handleSelect = (suggestion: PlaceSuggestion) => {
    onChange(suggestion.name.slice(0, PHOTO_UPLOAD.PLACE_NAME_MAX_LENGTH))
    clear()
  }

  return (
    <div className="space-y-3">
      <Label htmlFor="placeName" className="flex items-center gap-2 text-base">
        <MapPin className="h-4 w-4" />
        {t('photo.locationName')}
      </Label>
      <div className="relative">
        <Input
          id="placeName"
          value={value}
          onChange={(event) => handleChange(event.target.value)}
          placeholder={t('photo.locationNamePlaceholder')}
          maxLength={PHOTO_UPLOAD.PLACE_NAME_MAX_LENGTH}
        />
        {suggestions.length > 0 && <SuggestionList suggestions={suggestions} onSelect={handleSelect} />}
      </div>
      <p className="text-sm text-gray-500">
        {value.length}/{PHOTO_UPLOAD.PLACE_NAME_MAX_LENGTH}
        {t('common.characters')}
      </p>
    </div>
  )
}

interface SuggestionListProps {
  suggestions: PlaceSuggestion[]
  onSelect: (suggestion: PlaceSuggestion) => void
}

function SuggestionList({ suggestions, onSelect }: Readonly<SuggestionListProps>) {
  return (
    <ul className="absolute left-0 right-0 top-full z-50 mt-1 max-h-48 overflow-y-auto rounded-lg border border-gray-200 bg-white shadow-lg">
      {suggestions.map((suggestion) => (
        <li key={suggestion.mapbox_id} className="border-b border-gray-100 last:border-b-0">
          <button
            type="button"
            className="w-full px-3 py-2 text-left text-sm hover:bg-gray-50"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onSelect(suggestion)}
          >
            <span className="block font-medium">{suggestion.name}</span>
            {suggestion.full_address && (
              <span className="block text-xs text-gray-500">{suggestion.full_address}</span>
            )}
          </button>
        </li>
      ))}
    </ul>
  )
}

/** Mapbox Search Box API で、施設の候補を探す */
function usePlaceSuggestions(position: LatLng | null) {
  const { i18n } = useTranslation()
  const [suggestions, setSuggestions] = useState<PlaceSuggestion[]>([])
  const searchBox = useMemo(
    () => (MAPBOX_ACCESS_TOKEN ? new SearchBoxCore({ accessToken: MAPBOX_ACCESS_TOKEN }) : null),
    []
  )
  const sessionTokenRef = useRef(new SessionToken())
  // 最後の検索より前に始めた検索の結果が、あとから届いても使わない
  const searchIdRef = useRef(0)

  const clear = () => {
    searchIdRef.current += 1
    setSuggestions([])
    sessionTokenRef.current = new SessionToken()
  }

  const fetchSuggestions = async (query: string, searchId: number) => {
    if (!searchBox) return
    try {
      const result = await searchBox.suggest(query, {
        sessionToken: sessionTokenRef.current,
        language: MAPBOX_LANGUAGE_MAP[i18n.language as SupportedLanguage] ?? 'en',
        types: 'poi',
        ...(position && { proximity: [position.lng, position.lat] as [number, number] }),
      })
      if (searchId !== searchIdRef.current) return
      setSuggestions(sortSuggestionsByRelevance((result.suggestions ?? []) as PlaceSuggestion[], query))
    } catch {
      // 候補が出ないだけで、名前は自由に入力できるので、エラーは出さない
      if (searchId === searchIdRef.current) setSuggestions([])
    }
  }
  const fetchSuggestionsLater = useDebouncedCallback(fetchSuggestions, SEARCH_DEBOUNCE_MS)

  const search = (query: string) => {
    searchIdRef.current += 1
    fetchSuggestionsLater(query, searchIdRef.current)
  }

  // 候補の外側を押したら閉じる
  const isOpen = suggestions.length > 0
  useEffect(() => {
    if (!isOpen) return
    const handleClick = () => setSuggestions([])
    document.addEventListener('click', handleClick)
    return () => document.removeEventListener('click', handleClick)
  }, [isOpen])

  return { suggestions, search, clear }
}
