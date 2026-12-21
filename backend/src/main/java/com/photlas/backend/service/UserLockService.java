package com.photlas.backend.service;

import com.photlas.backend.entity.User;
import com.photlas.backend.exception.UserNotFoundException;
import com.photlas.backend.repository.UserRepository;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/**
 * Spec#162: ユーザーの行（{@code users}）をロックして、同じユーザーの処理を1つずつ順番に行わせるサービス。
 *
 * <p>ロックを待つあいだも DB の接続を使い続けるため、ロックしたあとは DB の処理だけを短く行い、
 * S3 との通信などの時間のかかる処理はロックの外で行うこと。</p>
 *
 * <p>例外は、投稿のときに元の画像へ「投稿済み」のタグを付ける1回だけ（{@link PhotoService#createPhoto}）。
 * 枚数を数えたあと（上限で断ったファイルには付けない）、かつ保存の確定の前（付けられなければ保存しない）に
 * 行う必要があるため、ロックの中で行う。</p>
 *
 * <p>写真の行もロックするときは、お互いを待って止まらないよう、必ずユーザー → 写真の順にする。</p>
 */
@Service
public class UserLockService {

    /** ロックを待つ時間の上限。待ち続けて DB の接続を使い切らないようにする。超えたら 503（{@code TEMPORARILY_BUSY}）になる。 */
    private static final String LOCK_TIMEOUT = "5s";

    private final UserRepository userRepository;

    public UserLockService(UserRepository userRepository) {
        this.userRepository = userRepository;
    }

    /**
     * ユーザーの行をロックする。ロックは、呼び出し元のトランザクションが終わるまで続く。
     *
     * @param userId ユーザー ID
     * @return ロックしたユーザー
     */
    @Transactional(propagation = Propagation.MANDATORY)
    public User lockUser(Long userId) {
        userRepository.setLockTimeout(LOCK_TIMEOUT);
        return userRepository.findByIdForUpdate(userId)
                .orElseThrow(() -> new UserNotFoundException("ユーザーが見つかりません"));
    }
}
