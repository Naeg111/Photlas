import Foundation
@testable import PhotlasAuthCore

/// サーバーの代わり。用意した答えを順に返し、送られた内容を覚えておく。
actor FakeServer: HTTPSending {
    enum Answer {
        case response(HTTPResponse)
        case networkFailure
    }

    private(set) var requests: [HTTPRequest] = []
    private var answers: [Answer] = []
    private var gate: CheckedContinuation<Void, Never>?
    private var shouldHoldNext = false

    func prepare(_ answers: Answer...) {
        self.answers = answers
    }

    /// 次の1回の通信だけ、`release` を呼ぶまで答えを返さない。そのあとの通信には、すぐ答える
    func holdNext() {
        shouldHoldNext = true
    }

    func release() {
        gate?.resume()
        gate = nil
    }

    func waitUntilRequested(count: Int) async {
        while requests.count < count { await Task.yield() }
        while shouldHoldNext { await Task.yield() }
    }

    func send(_ request: HTTPRequest) async throws -> HTTPResponse {
        requests.append(request)
        let answer = answers.isEmpty ? .networkFailure : answers.removeFirst()
        if shouldHoldNext {
            await withCheckedContinuation {
                gate = $0
                shouldHoldNext = false
            }
        }
        switch answer {
        case .response(let response): return response
        case .networkFailure: throw URLError(.notConnectedToInternet)
        }
    }
}

/// キーチェーンの代わり
final class FakeSessionStore: SessionStoring, @unchecked Sendable {
    enum Operation { case load, save, clear }

    private let lock = NSLock()
    private var session: StoredSession?
    private var brokenOperations: Set<Operation> = []

    init(session: StoredSession? = nil) {
        self.session = session
    }

    var current: StoredSession? { lock.withLock { session } }

    /// 指定した操作だけを失敗させる
    func breakDown(_ operations: Set<Operation> = [.load, .save]) {
        lock.withLock { brokenOperations = operations }
    }

    func repair() {
        breakDown([])
    }

    func load() throws -> StoredSession? {
        try perform(.load) { session }
    }

    func save(_ session: StoredSession) throws {
        try perform(.save) { self.session = session }
    }

    func clear() throws {
        try perform(.clear) { session = nil }
    }

    private func perform<Value>(_ operation: Operation, _ work: () -> Value) throws -> Value {
        try lock.withLock {
            if brokenOperations.contains(operation) { throw FakeStoreError.unavailable }
            return work()
        }
    }
}

enum FakeStoreError: Error { case unavailable }

final class FakeInstallMarker: InstallMarking, @unchecked Sendable {
    private let lock = NSLock()
    private var isMarked: Bool

    init(isMarked: Bool) {
        self.isMarked = isMarked
    }

    var hasMark: Bool { lock.withLock { isMarked } }

    func mark() {
        lock.withLock { isMarked = true }
    }

    func unmark() {
        lock.withLock { isMarked = false }
    }
}

extension HTTPResponse {
    static func json(_ status: Int, _ body: String, retryAfter: String? = nil) -> HTTPResponse {
        HTTPResponse(status: status, body: Data(body.utf8), retryAfter: retryAfter)
    }
}

/// 呼ばれた回数を数える
final class CallCounter: @unchecked Sendable {
    private let lock = NSLock()
    private var calls = 0

    var count: Int { lock.withLock { calls } }

    func increment() {
        lock.withLock { calls += 1 }
    }
}

/// 途中のログインの保管場所の代わり
final class FakePendingLoginStore: PendingLoginStoring, @unchecked Sendable {
    private let lock = NSLock()
    private var pending: PendingLogin?
    private var isBroken = false

    var current: PendingLogin? { lock.withLock { pending } }

    func put(_ pending: PendingLogin) {
        lock.withLock { self.pending = pending }
    }

    func breakDown() {
        lock.withLock { isBroken = true }
    }

    func load() throws -> PendingLogin? {
        try perform { pending }
    }

    func save(_ pending: PendingLogin) throws {
        try perform { self.pending = pending }
    }

    func clear() throws {
        try perform { pending = nil }
    }

    private func perform<Value>(_ work: () -> Value) throws -> Value {
        try lock.withLock {
            if isBroken { throw FakeStoreError.unavailable }
            return work()
        }
    }
}

/// OS のログイン画面の代わり。用意した結果を返し、開いた URL を覚えておく
final class FakeLoginPage: LoginPagePresenting, @unchecked Sendable {
    private let lock = NSLock()
    private var result = LoginPageResult.cancelled
    private var beforeReturning: () async -> Void = {}
    private var opened: [(url: URL, callback: LoginCallback)] = []

    var openedURLs: [URL] { lock.withLock { opened.map(\.url) } }
    var callbacks: [LoginCallback] { lock.withLock { opened.map(\.callback) } }

    func prepare(_ result: LoginPageResult, beforeReturning: @escaping () async -> Void = {}) {
        lock.withLock {
            self.result = result
            self.beforeReturning = beforeReturning
        }
    }

    func present(_ url: URL, callback: LoginCallback) async -> LoginPageResult {
        let (result, beforeReturning) = lock.withLock {
            opened.append((url, callback))
            // 中からもう一度ログインを始めるテストで、くり返しが止まらなくなるのを防ぐ
            defer { self.beforeReturning = {} }
            return (self.result, self.beforeReturning)
        }
        await beforeReturning()
        return result
    }
}

/// Apple のログイン画面の代わり
final class FakeAppleID: AppleIDRequesting, @unchecked Sendable {
    private let lock = NSLock()
    private var result = AppleIDResult.cancelled
    private var received: [String] = []

    var hashedNonces: [String] { lock.withLock { received } }

    func prepare(_ result: AppleIDResult) {
        lock.withLock { self.result = result }
    }

    func requestCredential(hashedNonce: String) async -> AppleIDResult {
        lock.withLock {
            received.append(hashedNonce)
            return result
        }
    }
}

final class FakeClock: @unchecked Sendable {
    private let lock = NSLock()
    private var time = Date(timeIntervalSince1970: 1_800_000_000)

    var now: Date { lock.withLock { time } }

    func advance(by seconds: TimeInterval) {
        lock.withLock { time += seconds }
    }
}

/// ログインが終わる前の知らせと、そのときに保管場所に残っていたログイン
final class EndedLogins: @unchecked Sendable {
    struct Entry: Equatable {
        let end: LoginEnd
        let saved: StoredSession?
    }

    private let lock = NSLock()
    private var entries: [Entry] = []

    var all: [Entry] { lock.withLock { entries } }

    func append(_ end: LoginEnd, whileSaved saved: StoredSession?) {
        lock.withLock { entries.append(Entry(end: end, saved: saved)) }
    }
}
