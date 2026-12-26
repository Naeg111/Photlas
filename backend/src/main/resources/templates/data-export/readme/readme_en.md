# Photlas Export Data

User: {{username}}
Exported at: {{exportedAt}}

This archive contains the data Photlas holds about you. It is provided as the
fulfillment of the right to data portability under Article 20 of the GDPR.

## File layout

| File / directory             | Description |
|------------------------------|-------------|
| `README.md`                  | This file (archive layout and field descriptions) |
| `user.json`                  | Profile information (username, email, language, etc.) |
| `profile_image.*`            | Profile picture, if one is set |
| `photos.json`                | Metadata for the photos you uploaded |
| `photos/`                    | Original photo files (`{photoId}.{ext}`) |
| `favorites.json`             | Photos you favorited |
| `sns_links.json`             | SNS links shown on your profile |
| `oauth.json`                 | OAuth connections (Google / LINE) |
| `reports.json`               | Reports you submitted |
| `sanctions.json`             | Account sanctions (admin free-text reasons removed) |
| `violations.json`            | Content violations (admin free-text reasons removed) |
| `location_suggestions.json`  | Location corrections you suggested on others' photos |
| `spots.json`                 | Photo spots you created |
| `errors.json`                | Errors encountered while building this archive (empty if none) |
| `_complete.flag`             | Archive completeness marker (presence = complete) |

## Notable fields

### `photos.json` — `moderationStatus`
- `1001` = PENDING_REVIEW
- `1002` = PUBLISHED
- `1003` = QUARANTINED
- `1004` = REMOVED — the image file itself is intentionally not included

### `photos.json` — `locationSource` and `locationConfidence`
- `locationSource` shows how the photo location was determined (`1501` = GPS in the EXIF data of the photo, `1502` = location record kept in the mobile app, `1503` = chosen on the map).
- `locationConfidence` shows how accurate a location determined from the location record is expected to be (`1801` = high, `1802` = medium, `1803` = low). It is `null` for all other photos.

### Date format
- All timestamps in the JSON files are **UTC** ISO 8601 (ending with `Z`, e.g. `2026-03-10T05:30:00Z`).
- Exception: `shotAt` (date taken) in `photos.json` is not converted to UTC. It is the time shown on the camera's clock when the photo was taken, as is (for photos posted from the mobile app, the local time at the place where the photo was taken). It has no `Z`, e.g. `2026-11-11T14:30:00`.
- `shotAtOffsetMinutes` is how many minutes the `shotAt` time is ahead of UTC (e.g. `540` for `+09:00`). Subtract it from `shotAt` to get the UTC time at which the photo was taken. It is `null` when unknown.
- `shotAtOffsetSource` shows how `shotAtOffsetMinutes` was determined (`1601` = EXIF data of the photo, `1602` = matching in the mobile app). It is `null` when unknown.
- Only this file and the notification email show times in the local time zone derived from your registered language.

## Important notes

- This archive contains personal data (email, photo coordinates, device info, etc.). Be careful when sharing it with anyone else.
- If `_complete.flag` is missing from the archive, the download may have been interrupted. Please request the export again.
- Photos with REMOVED status appear only as metadata; the image bytes are not redistributed.
- For questions or additional disclosure requests, contact support@photlas.jp.
