import Foundation
import BSPSession

/// A binary value passed alongside JSON: `{"blob": n}` indexes the call's input or output blobs.
struct BlobRef: Codable { var blob: Int }

struct CallContext {
    var inputs: [Data]
    var outputs: [[UInt8]] = []
    /// Forces the map into the reply even if it did not change (map.get).
    var includeMap = false

    func input(_ ref: BlobRef) throws -> Data {
        guard ref.blob >= 0, ref.blob < inputs.count else { throw BridgeError.message("Missing input blob \(ref.blob)") }
        return inputs[ref.blob]
    }

    mutating func output(_ bytes: [UInt8]) -> BlobRef {
        outputs.append(bytes)
        return BlobRef(blob: outputs.count - 1)
    }
}

enum BridgeError: Error, LocalizedError {
    case message(String)
    var errorDescription: String? { if case .message(let m) = self { return m }; return nil }
}

/// Commands that take no arguments decode `{}` into this.
struct NoArgs: Codable {}
/// Commands with nothing to return send `null`.
struct Nothing: Encodable { func encode(to e: Encoder) throws { var c = e.singleValueContainer(); try c.encodeNil() } }

/// Routes `bsp_call` names to handlers. Every reply is
///   {"result": …, "state": {…}, "map": {…}?}   or   {"error": "…", "state": {…}}
/// `map` is included only when the session's map changed since the last reply, so the client
/// always has the current map without asking for it.
enum Router {
    typealias Handler = (Data, inout CallContext) throws -> Data
    nonisolated(unsafe) static var handlers: [String: Handler] = [:]
    nonisolated(unsafe) static var lastSentRevision = -1
    nonisolated(unsafe) static var registered = false

    static let encoder: JSONEncoder = {
        let e = JSONEncoder()
        e.nonConformingFloatEncodingStrategy = .convertToString(positiveInfinity: "Infinity", negativeInfinity: "-Infinity", nan: "NaN")
        return e
    }()
    static let decoder = JSONDecoder()

    /// Registers a command. `A` is decoded from the JSON args, `R` is encoded as `result`.
    static func on<A: Decodable, R: Encodable>(_ name: String, _ body: @escaping (A, inout CallContext) throws -> R) {
        precondition(handlers[name] == nil, "Command \(name) registered twice")
        handlers[name] = { data, ctx in
            let args = try decoder.decode(A.self, from: data.isEmpty ? Data("{}".utf8) : data)
            return try encoder.encode(body(args, &ctx))
        }
    }

    static func dispatch(_ name: String, args: Data, context ctx: inout CallContext) -> (Data, Bool) {
        if !registered { Commands.registerAll(); registered = true }
        var out = Data("{".utf8)
        var ok = true
        do {
            guard let h = handlers[name] else { throw BridgeError.message("Unknown command \(name)") }
            let result = try h(args, &ctx)
            out += Data("\"result\":".utf8) + result
        } catch {
            ok = false
            let msg = (error as? LocalizedError)?.errorDescription ?? "\(error)"
            out += Data("\"error\":".utf8) + ((try? encoder.encode(msg)) ?? Data("\"error\"".utf8))
        }
        out += Data(",\"state\":".utf8) + ((try? encoder.encode(StateDTO(session))) ?? Data("null".utf8))
        if ctx.includeMap || session.revision != lastSentRevision {
            lastSentRevision = session.revision
            out += Data(",\"map\":".utf8) + ((try? encoder.encode(MapDTO(session.map))) ?? Data("null".utf8))
        }
        out += Data("}".utf8)
        session.flash("")   // status is a one-shot message
        return (out, ok)
    }
}
