import Foundation
import BSPCore

/// One change to a field, applied to every selected object: set a value, add to it (`++8`),
/// or set/clear flag bits.
public enum PatchValue: Codable, Sendable, Equatable {
    case int(Int)
    case string(String)
    case add(Int)
    case setBits(Int)
    case clearBits(Int)

    private enum Keys: String, CodingKey { case add, set, clear }

    public init(from decoder: Decoder) throws {
        if let c = try? decoder.singleValueContainer() {
            if let i = try? c.decode(Int.self) { self = .int(i); return }
            if let d = try? c.decode(Double.self) { self = .int(Int(d.rounded())); return }
            if let s = try? c.decode(String.self) { self = .string(s); return }
        }
        let k = try decoder.container(keyedBy: Keys.self)
        if let v = try k.decodeIfPresent(Int.self, forKey: .add) { self = .add(v); return }
        if let v = try k.decodeIfPresent(Int.self, forKey: .set) { self = .setBits(v); return }
        if let v = try k.decodeIfPresent(Int.self, forKey: .clear) { self = .clearBits(v); return }
        throw DecodingError.dataCorrupted(.init(codingPath: decoder.codingPath, debugDescription: "Expected a number, a string, or {add|set|clear: n}"))
    }

    public func encode(to encoder: Encoder) throws {
        switch self {
        case .int(let i): var c = encoder.singleValueContainer(); try c.encode(i)
        case .string(let s): var c = encoder.singleValueContainer(); try c.encode(s)
        case .add(let v): var k = encoder.container(keyedBy: Keys.self); try k.encode(v, forKey: .add)
        case .setBits(let v): var k = encoder.container(keyedBy: Keys.self); try k.encode(v, forKey: .set)
        case .clearBits(let v): var k = encoder.container(keyedBy: Keys.self); try k.encode(v, forKey: .clear)
        }
    }

    func apply(_ old: Int) -> Int {
        switch self {
        case .int(let i): return i
        case .string(let s): return Int(s) ?? old
        case .add(let d): return old + d
        case .setBits(let b): return old | b
        case .clearBits(let b): return old & ~b
        }
    }

    func apply(_ old: Double) -> Double {
        if case .add(let d) = self { return old + Double(d) }
        return Double(apply(Int(old)))
    }

    func apply(_ old: String) -> String {
        if case .string(let s) = self { return Lump.normalize(s.isEmpty ? "-" : s) }
        return old
    }
}

public enum ObjectKind: String, Codable, Sendable {
    case vertex, linedef, sidedef, sector, thing
}

public enum PropertyError: Error, LocalizedError {
    case unknownField(ObjectKind, String)
    public var errorDescription: String? {
        switch self {
        case let .unknownField(k, f): return "\(k.rawValue) has no field “\(f)”."
        }
    }
}

extension Session {

    /// Field names a patch may change, per kind. Keep in step with web/src/core/types.ts.
    public static let editableFields: [ObjectKind: [String]] = [
        .vertex: ["x", "y"],
        .linedef: ["flags", "special", "tag"],
        .sidedef: ["xOffset", "yOffset", "upper", "middle", "lower", "sector"],
        .sector: ["floorHeight", "ceilingHeight", "floorTexture", "ceilingTexture", "light", "special", "tag"],
        .thing: ["x", "y", "angle", "type", "flags"],
    ]

    /// Applies `patch` to each object in `indices`, as one undo step (the inspector's edits).
    public func setProperties(_ kind: ObjectKind, indices: [Int], patch: [String: PatchValue]) throws {
        let allowed = Set(Self.editableFields[kind] ?? [])
        for f in patch.keys where !allowed.contains(f) { throw PropertyError.unknownField(kind, f) }
        let label = "Edit " + (patch.count == 1 ? patch.keys.first! : kind.rawValue.capitalized)
        edit(label) { m in
            for i in indices {
                switch kind {
                case .vertex:
                    guard i < m.vertices.count else { continue }
                    for (f, v) in patch {
                        if f == "x" { m.vertices[i].x = v.apply(m.vertices[i].x) }
                        if f == "y" { m.vertices[i].y = v.apply(m.vertices[i].y) }
                    }
                    m.compiled = nil
                case .linedef:
                    guard i < m.linedefs.count else { continue }
                    for (f, v) in patch {
                        switch f {
                        case "flags": m.linedefs[i].flags = LinedefFlags(rawValue: v.apply(m.linedefs[i].flags.rawValue))
                        case "special": m.linedefs[i].special = max(0, v.apply(m.linedefs[i].special))
                        case "tag": m.linedefs[i].tag = max(0, v.apply(m.linedefs[i].tag))
                        default: break
                        }
                    }
                case .sidedef:
                    guard i < m.sidedefs.count else { continue }
                    for (f, v) in patch {
                        switch f {
                        case "xOffset": m.sidedefs[i].xOffset = v.apply(m.sidedefs[i].xOffset)
                        case "yOffset": m.sidedefs[i].yOffset = v.apply(m.sidedefs[i].yOffset)
                        case "upper": m.sidedefs[i].upper = v.apply(m.sidedefs[i].upper)
                        case "middle": m.sidedefs[i].middle = v.apply(m.sidedefs[i].middle)
                        case "lower": m.sidedefs[i].lower = v.apply(m.sidedefs[i].lower)
                        case "sector":
                            let s = v.apply(m.sidedefs[i].sector)
                            if s >= 0 && s < m.sectors.count { m.sidedefs[i].sector = s; m.compiled = nil }
                        default: break
                        }
                    }
                case .sector:
                    guard i < m.sectors.count else { continue }
                    for (f, v) in patch {
                        switch f {
                        case "floorHeight": m.sectors[i].floorHeight = v.apply(m.sectors[i].floorHeight)
                        case "ceilingHeight": m.sectors[i].ceilingHeight = v.apply(m.sectors[i].ceilingHeight)
                        case "floorTexture": m.sectors[i].floorTexture = v.apply(m.sectors[i].floorTexture)
                        case "ceilingTexture": m.sectors[i].ceilingTexture = v.apply(m.sectors[i].ceilingTexture)
                        case "light": m.sectors[i].light = max(0, min(255, v.apply(m.sectors[i].light)))
                        case "special": m.sectors[i].special = max(0, v.apply(m.sectors[i].special))
                        case "tag": m.sectors[i].tag = max(0, v.apply(m.sectors[i].tag))
                        default: break
                        }
                    }
                case .thing:
                    guard i < m.things.count else { continue }
                    for (f, v) in patch {
                        switch f {
                        case "x": m.things[i].x = v.apply(m.things[i].x)
                        case "y": m.things[i].y = v.apply(m.things[i].y)
                        case "angle": m.things[i].angle = ((v.apply(m.things[i].angle) % 360) + 360) % 360
                        case "type": m.things[i].type = max(0, v.apply(m.things[i].type))
                        case "flags": m.things[i].flags = ThingFlags(rawValue: v.apply(m.things[i].flags.rawValue))
                        default: break
                        }
                    }
                }
            }
        }
    }
}
