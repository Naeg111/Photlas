package com.photlas.backend.util;

import java.time.DateTimeException;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.time.format.ResolverStyle;
import java.util.Optional;

/**
 * Spec#161: 投稿 API で受け取る撮影日時（{@code takenAt}）の形式と範囲の決まり。
 *
 * <p>撮影日時はカメラの時計の時刻で、どの地域の時刻かは別の項目（{@code takenAtOffsetMinutes}）で受け取る。
 * 末尾に {@code Z} や {@code +09:00} が付いた値を受け付けると、その項目と食い違ったり、UTC に直した時刻が
 * 撮影日時として保存されたりするため、{@code 2026-11-11T14:30:00} の形だけを受け付ける。</p>
 */
public final class TakenAtFormat {

    /** STRICT にしないと、2月30日が2月28日などに丸められて通ってしまう。 */
    private static final DateTimeFormatter FORMATTER =
            DateTimeFormatter.ofPattern("uuuu-MM-dd'T'HH:mm:ss").withResolverStyle(ResolverStyle.STRICT);

    /** デジタルカメラの EXIF ができる前。これより前の日時は、カメラの時計の狂いとみなす。 */
    private static final LocalDateTime EARLIEST = LocalDateTime.of(1990, 1, 1, 0, 0);

    /**
     * 未来の日時を許す日数。撮影日時はどの地域の時刻か分からず、正しい写真でも今の UTC より
     * 最大14時間先に見えることがあるため、余裕を持たせる。
     */
    private static final int FUTURE_MARGIN_DAYS = 2;

    private TakenAtFormat() {}

    /**
     * 撮影日時の文字列を読む。
     *
     * @param takenAt 撮影日時（例: {@code 2026-11-11T14:30:00}）
     * @return 読み取った日時。形式が違う値や、実在しない日時なら空
     */
    public static Optional<LocalDateTime> parse(String takenAt) {
        try {
            return Optional.of(LocalDateTime.parse(takenAt, FORMATTER));
        } catch (DateTimeException e) {
            return Optional.empty();
        }
    }

    /**
     * 撮影日時としてありえる範囲に入っているかを確かめる。
     *
     * @param takenAt 撮影日時
     * @param utcNow  今の時刻（UTC）
     * @return 1990年1月1日 0:00 以降で、今の UTC に2日を足した時刻以前なら true
     */
    public static boolean isWithinRange(LocalDateTime takenAt, LocalDateTime utcNow) {
        return !takenAt.isBefore(EARLIEST) && !takenAt.isAfter(utcNow.plusDays(FUTURE_MARGIN_DAYS));
    }
}
