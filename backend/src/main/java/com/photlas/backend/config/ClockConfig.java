package com.photlas.backend.config;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import java.time.Clock;

/**
 * Spec#162: 今の時刻を返す時計。テストで差し替えて、24時間の経過などを待たずに確かめられるようにする。
 */
@Configuration
public class ClockConfig {

    /**
     * サーバーの既定のタイムゾーンで動く時計。
     * {@code photos.created_at} などが {@code LocalDateTime.now()}（既定のタイムゾーン）で入るため、それに合わせる。
     */
    @Bean
    public Clock clock() {
        return Clock.systemDefaultZone();
    }
}
