package com.photlas.backend.service;

import com.photlas.backend.entity.Photo;
import com.photlas.backend.entity.User;
import com.photlas.backend.exception.UserNotFoundException;
import com.photlas.backend.repository.PhotoRepository;
import com.photlas.backend.repository.UserRepository;
import jakarta.persistence.EntityManager;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.util.Collection;
import java.util.Optional;

/**
 * Spec#162: ユーザーや写真の行をロックして、同じユーザー・同じ写真の処理を1つずつ順番に行わせるサービス。
 *
 * <p>ロックを待つあいだも DB の接続を使い続けるため、ユーザーの行をロックしたあとは DB の処理だけを短く行い、
 * S3 との通信などの時間のかかる処理はロックの外で行うこと。</p>
 *
 * <p>例外は、投稿とプロフィール画像の保存のときに、元の画像へ「投稿済み」のタグを付ける1回だけ
 * （{@link PhotoService#createPhoto}・{@link ProfileService#updateProfileImage}）。
 * 回数を確かめたあと（上限で断ったファイルには付けない）、かつ保存の確定の前（付けられなければ保存しない）に
 * 行う必要があるため、ロックの中で行う。</p>
 *
 * <p>両方の行をロックするときは、お互いを待って止まらないよう、必ずユーザー → 写真の順にする。</p>
 *
 * <p>どのメソッドも、ロックする前に読んだ古い値ではなく、ロックしたときの値を返す。
 * ロックは、呼び出し元のトランザクションが終わるまで続く。</p>
 */
@Service
@Transactional(propagation = Propagation.MANDATORY)
public class RowLockService {

    /** ロックを待つ時間の上限。待ち続けて DB の接続を使い切らないようにする。超えたら 503（{@code TEMPORARILY_BUSY}）になる。 */
    private static final String LOCK_TIMEOUT = "5s";

    private final UserRepository userRepository;
    private final PhotoRepository photoRepository;
    private final EntityManager entityManager;

    public RowLockService(UserRepository userRepository, PhotoRepository photoRepository,
                          EntityManager entityManager) {
        this.userRepository = userRepository;
        this.photoRepository = photoRepository;
        this.entityManager = entityManager;
    }

    /**
     * ユーザーの行をロックする。
     *
     * @param userId ユーザー ID
     * @return ロックしたユーザー
     * @throws UserNotFoundException ユーザーがいない場合
     */
    public User lockUser(Long userId) {
        return findAndLockUser(userId)
                .orElseThrow(() -> new UserNotFoundException("ユーザーが見つかりません"));
    }

    /**
     * ユーザーの行をロックする。
     *
     * @param userId ユーザー ID
     * @return ロックしたユーザー（いなければ空）
     */
    public Optional<User> findAndLockUser(Long userId) {
        userRepository.setLockTimeout(LOCK_TIMEOUT);
        return refresh(userRepository.findByIdForUpdate(userId));
    }

    /**
     * 写真の行をロックする。
     *
     * @param photoId 写真 ID
     * @return ロックした写真（なければ空）
     */
    public Optional<Photo> findAndLockPhoto(Long photoId) {
        userRepository.setLockTimeout(LOCK_TIMEOUT);
        return refresh(photoRepository.findByIdForUpdate(photoId));
    }

    /**
     * キーのどれかで記録されている写真の行をロックする。
     *
     * @param s3ObjectKeys 同じファイルを指すキー（隔離すると変わるため、複数を渡せる）
     * @return ロックした写真（なければ空）
     */
    public Optional<Photo> findAndLockPhotoByKeys(Collection<String> s3ObjectKeys) {
        userRepository.setLockTimeout(LOCK_TIMEOUT);
        return refresh(photoRepository.findByS3ObjectKeyInForUpdate(s3ObjectKeys));
    }

    /** 同じ処理の中ですでに読んでいた行は、ロックしても古い値のままになるため、読み直す。 */
    private <T> Optional<T> refresh(Optional<T> entity) {
        entity.ifPresent(entityManager::refresh);
        return entity;
    }
}
