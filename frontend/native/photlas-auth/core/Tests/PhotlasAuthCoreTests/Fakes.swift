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
