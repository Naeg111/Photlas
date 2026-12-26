package jp.photlas.recording.core.matching

import java.time.Instant
import java.util.UUID
import jp.photlas.recording.core.TrackStore
import jp.photlas.recording.core.TrackStoreException

/**
 * 選んだ写真を位置の記録と照らし合わせて、撮影場所を推定する（Spec#165）。同時に使わないこと。
 *
 * 画面に悪いスクリプトが入り込んでも、好きな時刻の位置を聞き出せないようにする。
 * - 写真も質問の答えも、ここで出した番号でだけ受け取る。時刻や時差の値は受け取らない
 * - 質問と選び直しは、OS の画面で写真を選んだ回ごとに、1つのカメラ・日につき1回までにする
 */
class PhotoMatcher(private val store: TrackStore, private val now: () -> Instant = Instant::now) {
    private val photos = mutableMapOf<String, ListedPhoto>()
    private val groups = mutableMapOf<PhotoGroup.Key, PhotoGroup>()
    private var run: Run? = null
    private var photoCounter = 0

    private val listedPhotos: List<ListedPhoto>
        get() = photos.values.filter { it.isListed }
            .sortedWith(compareBy({ it.details.takenAt?.seconds ?: 0 }, { it.order }))

    /**
     * 1回の照合。質問が出るたびに止まり、答えを受け取ると続きから進む。
     *
     * @property touchedIds 結果を返す写真
     */
    private class Run(val waiting: MutableList<PhotoGroup.Key>, val touchedIds: MutableSet<String>) {
        var question: ClockQuestion? = null
    }

    // 写真を選ぶ・外す

    /** OS の画面で選んだ写真を受け取り、番号を付ける。質問と選び直しを、もう一度できるようにする */
    internal fun add(details: List<PhotoDetails>): List<String> {
        run = null
        groups.keys.toList().forEach(::startNewPick)
        return details.map {
            photoCounter += 1
            val photo = ListedPhoto(UUID.randomUUID().toString(), photoCounter, it)
            photos[photo.id] = photo
            photo.id
        }
    }

    /**
     * 読み取った時刻合わせ用の QR コードを覚える。投稿をやめても残す。
     *
     * @return 使えるか。カメラの日付が大きくずれていれば、覚えずに false を返す
     */
    internal fun learn(reading: TimeQrReading): Boolean {
        val gap = CameraRecord.ClockGap(reading.camera, reading.takenAt, reading.qrTime, usedAt = now())
        if (UtcOffset.rounding(gap.shift) == null) return false
        CameraMemory(store, now()).keep(gap)
        return true
    }

    /** 利用者が一覧から外した写真を忘れる */
    internal fun remove(ids: List<String>) {
        photos -= ids.toSet()
    }

    /** 投稿画面を閉じたときに、すべて忘れる */
    internal fun reset() {
        photos.clear()
        groups.clear()
        run = null
    }

    internal fun forgetCameras() = try {
        store.deleteCameraRecords(usedBefore = Instant.MAX)
    } catch (_: TrackStoreException) {
        // 消せなくても、最後に使ってから30日で消える
    }

    // 照合

    /** @param ids 新しく照合する写真。QR コードだけを足したときは空にする */
    fun match(ids: List<String>): MatchStep {
        val added = ids.map { photos[it] ?: throw UnknownIdException() }
        added.forEach { it.isListed = true }

        val session = MatchSession(store, now())
        val newKeys = added.mapNotNull { it.groupKey }.toSet()
        val keys = listedPhotos.mapNotNull { it.groupKey }.distinct()
            .filter { it in newKeys || hasNewTimeQr(it, session) }
        val run = run ?: Run(mutableListOf(), mutableSetOf())
        run.touchedIds += ids
        run.waiting += (keys - run.waiting.toSet()).sorted()
        this.run = run
        return proceed(run, session)
    }

    /** @param optionId 答えずに閉じたら null */
    fun answer(questionId: String, optionId: String?): MatchStep {
        val run = run ?: throw UnknownIdException()
        val question = run.question?.takeIf { it.id == questionId } ?: throw UnknownIdException()
        val group = groups.getOrPut(run.waiting.first(), ::PhotoGroup)
        if (optionId == null) {
            group.isDeclined = true
        } else {
            group.chosenOffset = question.offsetOf(optionId)
        }
        run.question = null
        return proceed(run, MatchSession(store, now()))
    }

    /** 確認画面で、カメラの時計を選び直す。そのカメラ・その日の写真を、すべて照合し直す */
    fun reselect(choiceId: String, optionId: String): MatchStep {
        val found = groups.entries.find { it.value.choice?.id == choiceId }
        if (run != null || found == null) throw UnknownIdException()
        val (key, group) = found
        val offset = group.choice?.offsetOf(optionId) ?: throw UnknownIdException()

        group.reselect(offset)
        val members = membersOf(key).filter { !it.usesTimeQr }
        members.forEach { it.clock = null }
        val run = Run(mutableListOf(key), members.map { it.id }.toMutableSet()).also { run = it }
        return proceed(run, MatchSession(store, now()))
    }

    private fun ClockQuestion.offsetOf(optionId: String): UtcOffset =
        options.find { it.id == optionId }?.offset ?: throw UnknownIdException()

    // 進め方

    private fun membersOf(key: PhotoGroup.Key): List<ListedPhoto> = listedPhotos.filter { it.groupKey == key }

    private fun undecidedIn(key: PhotoGroup.Key): List<ListedPhoto> = membersOf(key).filter { it.clock == null }

    /** 一覧に残っている写真があれば、その時計の決め方を引き継ぐ。なければ、決め直す */
    private fun startNewPick(key: PhotoGroup.Key) {
        val members = membersOf(key)
        if (members.any { it.isMatched }) {
            groups[key]?.startNewPick()
            return
        }
        members.forEach { it.clock = null }
        groups -= key
    }

    private fun hasNewTimeQr(key: PhotoGroup.Key, session: MatchSession): Boolean = membersOf(key).any { photo ->
        val gap = session.usableGapFor(photo.details)
        gap != null && photo.clock != ListedPhoto.Clock.TimeQr(gap.shift)
    }

    private fun proceed(run: Run, session: MatchSession): MatchStep {
        while (run.waiting.isNotEmpty()) {
            val question = run.question ?: decide(run.waiting.first(), run, session)
            if (question != null) {
                run.question = question
                return MatchStep.Question(question)
            }
            run.waiting.removeAt(0)
        }
        val result = makeResult(run, session)
        this.run = null
        return MatchStep.Done(result)
    }

    /** 1つのカメラ・日の写真の時計を決める。決まらなければ、質問を返す */
    private fun decide(key: PhotoGroup.Key, run: Run, session: MatchSession): ClockQuestion? {
        applyTimeQr(key, run, session)
        val undecided = undecidedIn(key)
        if (undecided.isEmpty() || groups[key]?.isDeclined == true) return null

        val rules = session.rulesFor(key)
        val group = groups.getOrPut(key, ::PhotoGroup)
        group.candidates = (group.candidates + rules.candidates + undecided.mapNotNull { it.details.offset }).distinct()
        if (group.chosenOffset == null) group.photoOffsets += usablePhotoOffsets(undecided, session)
        if (group.isUndecided) {
            when (val verdict = rules.judge(undecided.mapNotNull { it.details.takenAt })) {
                is ClockRules.Verdict.LeaveOut -> return null
                is ClockRules.Verdict.Use -> group.chosenOffset = verdict.offset
                is ClockRules.Verdict.Ask -> return makeQuestion(verdict.offsets, undecided, session)
            }
        }
        for (photo in undecided) {
            photo.clock = group.offsetFor(photo.details)?.let { ListedPhoto.Clock.Offset(it) }
            remember(photo, session)
        }
        return null
    }

    private fun applyTimeQr(key: PhotoGroup.Key, run: Run, session: MatchSession) {
        for (photo in membersOf(key)) {
            val gap = session.usableGapFor(photo.details) ?: continue
            val clock = ListedPhoto.Clock.TimeQr(gap.shift)
            if (photo.clock == clock) continue
            photo.clock = clock
            run.touchedIds += photo.id
            session.memory.keep(gap)
            val offset = UtcOffset.rounding(gap.shift) ?: continue
            val phoneOffset = session.timeline.phoneOffsetOn(key.day) ?: continue
            session.memory.confirm(key.camera, phoneOffset, offset)
        }
    }

    /**
     * 写真に書かれた時差のうち、記録に入る写真があるもの。
     * 地域の設定を変えずに時刻だけ合わせ直したカメラでは、間違った値になっているので、1枚も入らなければ使わない
     */
    private fun usablePhotoOffsets(undecided: List<ListedPhoto>, session: MatchSession): List<UtcOffset> =
        undecided.groupBy({ it.details.offset }, { it.details.takenAt }).mapNotNull { (offset, times) ->
            offset?.takeIf { session.timeline.count(times.filterNotNull(), it) > 0 }
        }

    /** 記録に入る写真なら、決めた時差を、確定の記録として保存する */
    private fun remember(photo: ListedPhoto, session: MatchSession) {
        val takenAt = photo.details.takenAt ?: return
        val offset = photo.offset ?: return
        val phoneOffset = session.timeline.phoneOffsetOn(takenAt.day) ?: return
        if (session.timeline.count(listOf(takenAt), offset) == 0) return
        session.memory.confirm(photo.details.camera, phoneOffset, offset)
    }

    // 結果

    private fun makeResult(run: Run, session: MatchSession): MatchResult {
        val touched = listedPhotos.filter { it.id in run.touchedIds }
        val matched = touched.mapNotNull { photo -> session.match(photo).also { photo.isMatched = it != null } }
        val (matchedPhotos, unmatchedPhotos) = touched.partition { it.isMatched }
        forgetDeclinedPhotos()
        return MatchResult(
            matched = matched,
            unmatchedIds = unmatchedPhotos.map { it.id },
            clockChoices = groups.keys.sorted().mapNotNull { updateClockChoice(it, session) },
            usesTimeQr = matchedPhotos.any { it.usesTimeQr },
        )
    }

    /** 答えなかった写真は、利用者が選び直すまで使わない */
    private fun forgetDeclinedPhotos() {
        val keys = groups.filterValues { it.isDeclined }.keys
        photos.values.removeAll { it.isListed && !it.isMatched && it.groupKey in keys }
    }

    private fun updateClockChoice(key: PhotoGroup.Key, session: MatchSession): ClockQuestion? {
        val group = groups[key] ?: return null
        val members = membersOf(key).filter { !it.usesTimeQr }
        val canReselect = !group.hasReselected && group.candidates.size > 1 && members.any { it.isMatched }
        group.choice = if (canReselect) makeQuestion(group.candidates, members, session) else null
        return group.choice
    }

    private fun makeQuestion(
        offsets: List<UtcOffset>,
        members: List<ListedPhoto>,
        session: MatchSession,
    ): ClockQuestion {
        val selected = members.firstOrNull { it.isMatched }?.offset
        val options = session.optionsOf(offsets, members.mapNotNull { it.details.takenAt }, selected)
        return ClockQuestion(UUID.randomUUID().toString(), members.map { it.id }, options)
    }
}
