import Foundation
import Network

/// Carries bytes to a receipt printer on the shop's own network, and finds printers there. It never talks to anything on the internet.
enum Printer {
    private static let queue = DispatchQueue(label: "archive.printer")

    /// Only addresses that exist inside a home or shop network
    static func isLocal(_ host: String) -> Bool {
        let p = host.split(separator: ".", omittingEmptySubsequences: false).compactMap { UInt8($0) }
        guard p.count == 4, host.split(separator: ".", omittingEmptySubsequences: false).count == 4 else { return false }
        #if targetEnvironment(simulator)
        if p[0] == 127 { return true }
        #endif
        return p[0] == 10 || (p[0] == 172 && (16...31).contains(p[1])) || (p[0] == 192 && p[1] == 168) || (p[0] == 169 && p[1] == 254)
    }

    /// Sends the bytes, then waits up to `wait` for `expect` bytes back. No reply is not an error here: the page decides what it means.
    static func send(host: String, data: Data, expect: Int, wait: Double, connect: Double, done: @escaping ([String: Any]) -> Void) {
        guard isLocal(host), data.count < 4_000_000 else { return done(["error": "host"]) }
        queue.async {
            let c = NWConnection(host: NWEndpoint.Host(host), port: 9100, using: .tcp)
            var reply = Data(), finished = false, ready = false
            func finish(_ r: [String: Any]) {
                guard !finished else { return }
                finished = true
                c.stateUpdateHandler = nil
                if r["error"] == nil {
                    // closes politely, so the printer keeps what it was sent
                    c.send(content: nil, contentContext: .finalMessage, isComplete: true, completion: .contentProcessed { _ in queue.asyncAfter(deadline: .now() + 0.2) { c.cancel() } })
                } else { c.cancel() }
                DispatchQueue.main.async { done(r) }
            }
            func listen() {
                c.receive(minimumIncompleteLength: 1, maximumLength: 256) { d, _, closed, error in
                    if let d { reply.append(d) }
                    if reply.count >= expect || closed || error != nil { finish(["reply": reply.base64EncodedString()]) } else { listen() }
                }
            }
            c.stateUpdateHandler = { state in
                switch state {
                case .ready:
                    ready = true
                    c.send(content: data, completion: .contentProcessed { error in
                        if error != nil { return finish(["error": "unreachable"]) }
                        if expect == 0 { return finish(["reply": ""]) }
                        listen()
                        queue.asyncAfter(deadline: .now() + wait) { finish(["reply": reply.base64EncodedString()]) }
                    })
                case .failed: finish(["error": ready ? "lost" : "unreachable"])
                default: break // it also waits here while iOS asks for permission to use the network
                }
            }
            c.start(queue: queue)
            queue.asyncAfter(deadline: .now() + connect) { if !ready { finish(["error": "unreachable"]) } }
        }
    }

    /// Looks for printers that announce themselves for direct printing
    static func find(done: @escaping ([[String: String]]) -> Void) {
        queue.async {
            let browser = NWBrowser(for: .bonjour(type: "_pdl-datastream._tcp", domain: nil), using: .tcp)
            var seen: [String: NWEndpoint] = [:]
            browser.browseResultsChangedHandler = { results, _ in
                for r in results { if case let .service(name, _, _, _) = r.endpoint { seen[name] = r.endpoint } }
            }
            browser.start(queue: queue)
            queue.asyncAfter(deadline: .now() + 6) {
                browser.cancel()
                var found: [[String: String]] = [], left = seen.count
                guard left > 0 else { return DispatchQueue.main.async { done([]) } }
                for (name, endpoint) in seen {
                    address(of: endpoint) { host in
                        if let host { found.append(["name": name, "host": host]) }
                        left -= 1
                        if left == 0 { let all = found.sorted { $0["name"]! < $1["name"]! }; DispatchQueue.main.async { done(all) } }
                    }
                }
            }
        }
    }

    private static func address(of endpoint: NWEndpoint, done: @escaping (String?) -> Void) {
        let how = NWParameters.tcp
        (how.defaultProtocolStack.internetProtocol as? NWProtocolIP.Options)?.version = .v4
        let c = NWConnection(to: endpoint, using: how)
        var finished = false
        func finish(_ host: String?) { guard !finished else { return }; finished = true; c.cancel(); done(host) }
        c.stateUpdateHandler = { state in
            if case .ready = state {
                if case let .hostPort(host, _)? = c.currentPath?.remoteEndpoint {
                    let ip = String("\(host)".split(separator: "%").first ?? "")
                    finish(isLocal(ip) ? ip : nil)
                } else { finish(nil) }
            } else if case .failed = state { finish(nil) }
        }
        c.start(queue: queue)
        queue.asyncAfter(deadline: .now() + 4) { finish(nil) }
    }
}
