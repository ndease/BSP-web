import Foundation
import BSPCore

// 3D preview geometry: a port of BSP-1's Sources/BSP1/Viewport3D/SceneBuilder3D.swift, which lives
// in the macOS app (not BSPCore) because it was written for Metal. The math is the same: keep it
// in step with SceneBuilder3D, or better, move SceneBuilder3D into BSPCore and delete this file.

public struct SceneBatch: Codable, Sendable {
    public var key: String
    public var start: Int
    public var count: Int
}

public struct SceneSprite: Codable, Sendable {
    public var x: Float, y: Float, z: Float
    public var key: String
    public var width: Float, height: Float
    public var leftOffset: Float, topOffset: Float
    public var light: Float
    public var hanging: Bool
}

/// Vertices are packed as 7 floats: x, y, z, u, v, light (−1 = sky), surface id.
public struct SceneMesh: Sendable {
    public static let floatsPerVertex = 7
    public var vertices: [Float] = []
    public var batches: [SceneBatch] = []
    public var sprites: [SceneSprite] = []
    public var skyKey: String = "K:SKY1"
}

public enum SceneBuilder {
    public static let hangingTypes: Set<Int> = [49, 50, 51, 52, 53, 59, 60, 61, 62, 63, 73, 74, 75, 76, 77, 78]
    public static let scrollSuffix = "#S"

    public static func skyTextureName(for mapName: String) -> String {
        let n = mapName.uppercased()
        if n.hasPrefix("MAP"), let num = Int(n.dropFirst(3)) {
            return num < 12 ? "SKY1" : (num < 21 ? "SKY2" : "SKY3")
        }
        if n.count == 4, n.hasPrefix("E"), let ep = Int(String(n[n.index(n.startIndex, offsetBy: 1)])) {
            return "SKY\(max(1, min(4, ep)))"
        }
        return "SKY1"
    }

    public static func isSky(_ flat: String) -> Bool { flat.uppercased() == "F_SKY1" }

    public static func surfaceID(_ s: SurfaceRef, sectorCount: Int) -> Float {
        switch s {
        case let .floor(sec): return Float(1 + sec * 2)
        case let .ceiling(sec): return Float(2 + sec * 2)
        case let .wall(line, front, part):
            let p = part == .upper ? 0 : (part == .middle ? 1 : 2)
            return Float(1 + sectorCount * 2 + line * 6 + (front ? 0 : 3) + p)
        }
    }

    /// Inverse of `surfaceID`, for picking and selection in the web viewport.
    public static func surface(forID id: Int, sectorCount: Int) -> SurfaceRef? {
        guard id > 0 else { return nil }
        if id <= sectorCount * 2 {
            let s = (id - 1) / 2
            return id % 2 == 1 ? .floor(sector: s) : .ceiling(sector: s)
        }
        let w = id - 1 - sectorCount * 2
        let line = w / 6, r = w % 6
        let part: WallPart = [.upper, .middle, .lower][r % 3]
        return .wall(line: line, front: r < 3, part: part)
    }

    final class SizeCache {
        let resources: ResourceManager
        var sizes: [String: (Float, Float)] = [:]
        init(_ r: ResourceManager) { resources = r }
        func size(_ key: String) -> (Float, Float) {
            if let s = sizes[key] { return s }
            let name = String(key.dropFirst(2))
            var s: (Float, Float) = (64, 64)
            switch key.prefix(2) {
            case "T:", "K:": if let d = resources.textureDefs[name.uppercased()] { s = (Float(d.width), Float(d.height)) }
            case "S:": if let p = resources.sprite(name) { s = (Float(p.width), Float(p.height)) }
            default: break
            }
            sizes[key] = s
            return s
        }
    }

    public static func build(map: MapData, resources: ResourceManager) -> SceneMesh {
        var groups: [String: [Float]] = [:]
        let sizes = SizeCache(resources)
        let skyKey = "K:" + skyTextureName(for: map.name)
        let sectorCount = map.sectors.count

        func light(_ l: Int, contrast: Int = 0) -> Float { Float(max(0, min(255, l + contrast))) / 255 }
        func put(_ key: String, _ x: Float, _ y: Float, _ z: Float, _ u: Float, _ v: Float, _ l: Float, _ id: Float) {
            groups[key, default: []].append(contentsOf: [x, y, z, u, v, l, id])
        }

        // Floors & ceilings
        for s in map.sectors.indices {
            let sec = map.sectors[s]
            let tris = Triangulator.triangulate(sector: s, in: map)
            if tris.isEmpty { continue }
            let fz = Float(sec.floorHeight), cz = Float(sec.ceilingHeight)
            let l = light(sec.light)
            let fKey = isSky(sec.floorTexture) ? skyKey : "F:" + sec.floorTexture
            let cKey = isSky(sec.ceilingTexture) ? skyKey : "F:" + sec.ceilingTexture
            let fID = surfaceID(.floor(sector: s), sectorCount: sectorCount)
            let cID = surfaceID(.ceiling(sector: s), sectorCount: sectorCount)
            var i = 0
            while i + 2 < tris.count {
                let a = tris[i], b = tris[i + 1], c = tris[i + 2]
                for p in [a, c, b] {
                    put(fKey, Float(p.x), Float(p.y), fz, Float(p.x) / 64, Float(-p.y) / 64, fKey == skyKey ? -1 : l, fID)
                }
                for p in [a, b, c] {
                    put(cKey, Float(p.x), Float(p.y), cz, Float(p.x) / 64, Float(-p.y) / 64, cKey == skyKey ? -1 : l, cID)
                }
                i += 3
            }
        }

        // Walls
        func wall(_ a: Vec2, _ b: Vec2, bottom: Float, top: Float, texTop: Float,
                  side: Sidedef, texture: String, light l: Float, surface: SurfaceRef, scroll: Bool = false) {
            guard top > bottom, texture != "-", !texture.isEmpty else { return }
            let base = "T:" + texture
            let key = scroll ? base + scrollSuffix : base
            let (tw, th) = sizes.size(base)
            let len = Float((b - a).length)
            let u0 = Float(side.xOffset) / tw
            let u1 = (Float(side.xOffset) + len) / tw
            let vTop = (texTop - top + Float(side.yOffset)) / th
            let vBot = (texTop - bottom + Float(side.yOffset)) / th
            let ax = Float(a.x), ay = Float(a.y), bx = Float(b.x), by = Float(b.y)
            let id = surfaceID(surface, sectorCount: sectorCount)
            put(key, ax, ay, bottom, u0, vBot, l, id)
            put(key, ax, ay, top, u0, vTop, l, id)
            put(key, bx, by, top, u1, vTop, l, id)
            put(key, ax, ay, bottom, u0, vBot, l, id)
            put(key, bx, by, top, u1, vTop, l, id)
            put(key, bx, by, bottom, u1, vBot, l, id)
        }

        for li in map.linedefs.indices {
            let line = map.linedefs[li]
            guard line.v1 < map.vertices.count, line.v2 < map.vertices.count else { continue }
            let v1 = map.vertices[line.v1].point, v2 = map.vertices[line.v2].point
            var contrast = 0
            if v1.y == v2.y { contrast = -16 } else if v1.x == v2.x { contrast = 16 }

            for isFront in [true, false] {
                guard let sideIndex = isFront ? line.front : line.back, sideIndex < map.sidedefs.count else { continue }
                let side = map.sidedefs[sideIndex]
                guard side.sector < map.sectors.count else { continue }
                let sec = map.sectors[side.sector]
                let a = isFront ? v1 : v2, b = isFront ? v2 : v1
                let l = light(sec.light, contrast: contrast)
                let f = Float(sec.floorHeight), c = Float(sec.ceilingHeight)
                let scrolls = line.special == 48
                let otherIndex = isFront ? line.back : line.front
                let other: Sector? = otherIndex.flatMap { $0 < map.sidedefs.count ? map.sidedefs[$0].sector : nil }
                    .flatMap { $0 < map.sectors.count ? map.sectors[$0] : nil }

                guard let back = other else {
                    let texTop = line.flags.contains(.lowerUnpegged) ? f + sizes.size("T:" + side.middle).1 : c
                    wall(a, b, bottom: f, top: c, texTop: texTop, side: side, texture: side.middle, light: l,
                         surface: .wall(line: li, front: isFront, part: .middle), scroll: scrolls)
                    continue
                }
                let bf = Float(back.floorHeight), bc = Float(back.ceilingHeight)
                if bc < c && !(isSky(sec.ceilingTexture) && isSky(back.ceilingTexture)) {
                    let texTop = line.flags.contains(.upperUnpegged) ? c : bc + sizes.size("T:" + side.upper).1
                    wall(a, b, bottom: max(bc, f), top: c, texTop: texTop, side: side, texture: side.upper, light: l,
                         surface: .wall(line: li, front: isFront, part: .upper), scroll: scrolls)
                }
                if bf > f {
                    let texTop = line.flags.contains(.lowerUnpegged) ? c : bf
                    wall(a, b, bottom: f, top: min(bf, c), texTop: texTop, side: side, texture: side.lower, light: l,
                         surface: .wall(line: li, front: isFront, part: .lower), scroll: scrolls)
                }
                if side.middle != "-" && !side.middle.isEmpty {
                    let th = sizes.size("T:" + side.middle).1
                    let openBottom = max(f, bf), openTop = min(c, bc)
                    var top: Float, bottom: Float
                    if line.flags.contains(.lowerUnpegged) {
                        bottom = openBottom + Float(side.yOffset); top = bottom + th
                    } else {
                        top = openTop + Float(side.yOffset); bottom = top - th
                    }
                    let texTop = top
                    var zeroOff = side; zeroOff.yOffset = 0
                    top = min(top, openTop); bottom = max(bottom, openBottom)
                    wall(a, b, bottom: bottom, top: top, texTop: texTop, side: zeroOff, texture: side.middle, light: l,
                         surface: .wall(line: li, front: isFront, part: .middle), scroll: scrolls)
                }
            }
        }

        var mesh = SceneMesh()
        mesh.skyKey = skyKey
        let n = SceneMesh.floatsPerVertex
        for key in groups.keys.sorted(by: { ($0 == skyKey ? 1 : 0, $0) < ($1 == skyKey ? 1 : 0, $1) }) {
            let verts = groups[key]!
            if verts.isEmpty { continue }
            mesh.batches.append(SceneBatch(key: key, start: mesh.vertices.count / n, count: verts.count / n))
            mesh.vertices.append(contentsOf: verts)
        }
        mesh.sprites = sprites(map: map, resources: resources)
        return mesh
    }

    public static func sprites(map: MapData, resources: ResourceManager) -> [SceneSprite] {
        var out: [SceneSprite] = []
        for t in map.things {
            let def = GameConfig.thing(t.type)
            guard let frame = def.sprite, let pic = resources.sprite(frame) else { continue }
            let sector = map.sector(at: t.point).flatMap { $0 < map.sectors.count ? map.sectors[$0] : nil }
            let hanging = hangingTypes.contains(t.type)
            let z = Float(hanging ? (sector?.ceilingHeight ?? 128) : (sector?.floorHeight ?? 0))
            out.append(SceneSprite(
                x: Float(t.x), y: Float(t.y), z: z, key: "S:" + frame,
                width: Float(pic.width), height: Float(pic.height),
                leftOffset: Float(pic.leftOffset), topOffset: Float(pic.topOffset),
                light: Float(sector?.light ?? 160) / 255, hanging: hanging))
        }
        return out
    }

    /// COLORMAP as a 256×34 RGBA lookup (row = light level, column = palette index).
    /// BSP-1: Renderer3D.buildStaticTextures
    public static func colormapRGBA(_ resources: ResourceManager) -> [UInt8] {
        let pal = resources.palette
        var rgba = [UInt8](repeating: 255, count: 256 * 34 * 4)
        let cm = [UInt8](resources.colormap)
        for row in 0..<34 {
            for i in 0..<256 {
                var idx = i
                if cm.count >= (row + 1) * 256 { idx = Int(cm[row * 256 + i]) }
                var c = pal.isEmpty ? (UInt8(i), UInt8(i), UInt8(i)) : pal[idx]
                if cm.count < (row + 1) * 256 {
                    let k = row < 32 ? 1 - Double(row) / 32 : (row == 32 ? 1 : 0)
                    c = (UInt8(Double(c.0) * k), UInt8(Double(c.1) * k), UInt8(Double(c.2) * k))
                }
                let o = (row * 256 + i) * 4
                rgba[o] = c.0; rgba[o + 1] = c.1; rgba[o + 2] = c.2; rgba[o + 3] = 255
            }
        }
        return rgba
    }
}
