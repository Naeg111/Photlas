-- Spec#162: 写真の審査の記録を、写真ごとに1行にする（2行あると、管理者の「違反あり」の処理がエラーになる）。
-- すでに重複があれば、いちばん新しい行（id がいちばん大きい行）だけを残す。
-- プロフィール画像の記録（target_type = 1102）は、履歴として何行でも残す。
DELETE FROM moderation_details older
    USING moderation_details newer
    WHERE older.target_type = 1101
      AND newer.target_type = 1101
      AND older.target_id = newer.target_id
      AND older.id < newer.id;

CREATE UNIQUE INDEX uq_moderation_details_photo ON moderation_details (target_id) WHERE target_type = 1101;
