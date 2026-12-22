package com.photlas.backend.service;

import java.time.LocalDateTime;

/**
 * Spec#162: AI の審査で写真が隔離されたことを知らせるイベント。投稿者へのメールに使う。
 *
 * @param userId    投稿者の ID
 * @param createdAt 投稿した日時
 */
public record PhotoQuarantinedEvent(Long userId, LocalDateTime createdAt) {
}
