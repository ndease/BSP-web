import Foundation
import BSPCore
import BSPSession

// JSON shapes sent to and from JavaScript. Their TypeScript twins live in web/src/core/types.ts.
// BSPCore's own map structs (Vertex, Linedef, Sidedef, Sector, Thing) are Codable already and
// are sent as they are, so new fields added to them in BSP-1 reach the web automatically.

struct MapDTO: Codable {
    var name: String
    var vertices: [Vertex]
    var linedefs: [Linedef]
    var sidedefs: [Sidedef]
    var sectors: [Sector]
    var things: [Thing]
    /// Per sector: its closed outlines, each flattened as x0, y0, x1, y1, … (for filling).
    var loops: [[[Double]]]?

    init(_ m: MapData) {
        name = m.name; vertices = m.vertices; linedefs = m.linedefs
        sidedefs = m.sidedefs; sectors = m.sectors; things = m.things
        loops = m.sectors.indices.map { s in m.sectorLoops(s).map { loop in loop.flatMap { [$0.x, $0.y] } } }
    }

    var mapData: MapData {
        var m = MapData(name: name)
        m.vertices = vertices; m.linedefs = linedefs; m.sidedefs = sidedefs
        m.sectors = sectors; m.things = things
        return m
    }
}

struct DefaultsDTO: Codable {
    var wall, upper, lower, floor, ceiling: String
    var floorHeight, ceilingHeight, light: Int
    init(_ d: EditDefaults) {
        wall = d.wall; upper = d.upper; lower = d.lower; floor = d.floor; ceiling = d.ceiling
        floorHeight = d.floorHeight; ceilingHeight = d.ceilingHeight; light = d.light
    }
    var value: EditDefaults {
        var d = EditDefaults()
        d.wall = wall; d.upper = upper; d.lower = lower; d.floor = floor; d.ceiling = ceiling
        d.floorHeight = floorHeight; d.ceilingHeight = ceilingHeight; d.light = light
        return d
    }
}

struct StateDTO: Encodable {
    struct MapItem: Encodable { var name: String; var format: String }
    var rev: Int
    var resourceRev: Int
    var fileName: String
    var fileKind: String
    var maps: [MapItem]
    var mapName: String
    var mode: EditMode
    var selection: [Int]
    var canUndo: Bool
    var canRedo: Bool
    var undoLabel: String?
    var redoLabel: String?
    var dirty: Bool
    var status: String
    var pendingDoorSwitch: PendingDoorSwitch?
    var iwadName: String?
    var game: String?
    var freeMapNames: [String]
    var defaults: DefaultsDTO
    var hasResources: Bool

    init(_ s: Session) {
        rev = s.revision; resourceRev = s.resourceRevision
        fileName = s.fileName; fileKind = s.wad.kind.rawValue
        var items = s.maps.map { MapItem(name: $0.name, format: $0.format.rawValue) }
        if !items.contains(where: { $0.name == s.map.name }) { items.append(MapItem(name: s.map.name, format: MapFormat.doom.rawValue)) }
        maps = items
        mapName = s.map.name; mode = s.mode; selection = s.selection
        canUndo = s.canUndo; canRedo = s.canRedo; undoLabel = s.undoLabel; redoLabel = s.redoLabel
        dirty = s.isDirty; status = s.status; pendingDoorSwitch = s.pendingDoorSwitch
        iwadName = s.iwadName
        game = s.gameNaming.map { $0 == .episodes ? "doom1" : "doom2" }
        freeMapNames = s.freeMapNames
        defaults = DefaultsDTO(s.defaults)
        hasResources = !s.resources.isEmpty
    }
}

struct PointDTO: Codable { var x: Double; var y: Double; var vec: Vec2 { Vec2(x, y) } }

struct RectDTO: Codable {
    var minX, minY, maxX, maxY: Double
    init(_ r: Rect) { minX = r.minX; minY = r.minY; maxX = r.maxX; maxY = r.maxY }
    var rect: Rect { Rect(minX: minX, minY: minY, maxX: maxX, maxY: maxY) }
}

struct TargetDTO: Codable {
    var kind: String
    var index: Int?
    init(_ t: MapIssue.Target) {
        switch t {
        case .vertex(let i): kind = "vertex"; index = i
        case .linedef(let i): kind = "linedef"; index = i
        case .sector(let i): kind = "sector"; index = i
        case .thing(let i): kind = "thing"; index = i
        case .map: kind = "map"; index = nil
        }
    }
    var target: MapIssue.Target {
        switch kind {
        case "vertex": return .vertex(index ?? 0)
        case "linedef": return .linedef(index ?? 0)
        case "sector": return .sector(index ?? 0)
        case "thing": return .thing(index ?? 0)
        default: return .map
        }
    }
}

struct IssueDTO: Encodable {
    var severity: String
    var message: String
    var targets: [TargetDTO]
    init(_ i: MapIssue) {
        severity = ["info", "warning", "error"][i.severity.rawValue]
        message = i.message
        targets = i.targets.map(TargetDTO.init)
    }
}

struct DoorStyleDTO: Codable {
    var face = "BIGDOOR2"
    var track = "DOORTRAK"
    var key = "none"
    var behavior = "openWaitClose"
    var fast = false
    var depth = 16
    var remote = false
    var switchRepeats = false

    var style: DoorStyle {
        var s = DoorStyle()
        s.face = face; s.track = track
        s.key = DoorKey(rawValue: key) ?? .none
        s.behavior = DoorBehavior(rawValue: behavior) ?? .openWaitClose
        s.fast = fast; s.depth = depth; s.remote = remote; s.switchRepeats = switchRepeats
        return s
    }
}

struct QueryDTO: Codable {
    var kind: String
    var value: String
    var wallParts: [String]?
    var floors: Bool?
    var ceilings: Bool?
    var withinSelection: Bool?
    var replacement: String?

    func query(_ s: Session) throws -> MapSearch.Query {
        guard let k = MapSearch.Kind(rawValue: kind) else { throw BridgeError.message("Unknown search kind \(kind)") }
        var q = MapSearch.Query(kind: k, value: value)
        if let wp = wallParts { q.wallParts = Set(wp.compactMap(MapSearch.WallPart.init(rawValue:))) }
        if let f = floors { q.floors = f }
        if let c = ceilings { q.ceilings = c }
        if withinSelection == true { q.within = s.selectionSet }
        return q
    }
}

struct SurfaceDTO: Codable {
    var kind: String          // "wall" | "floor" | "ceiling"
    var line: Int?
    var front: Bool?
    var part: String?
    var sector: Int?

    init(_ s: SurfaceRef) {
        switch s {
        case let .wall(l, f, p): kind = "wall"; line = l; front = f; part = p.rawValue
        case let .floor(sec): kind = "floor"; sector = sec
        case let .ceiling(sec): kind = "ceiling"; sector = sec
        }
    }
    var surface: SurfaceRef? {
        switch kind {
        case "wall":
            guard let line, let part = WallPart(rawValue: part ?? "") else { return nil }
            return .wall(line: line, front: front ?? true, part: part)
        case "floor": return sector.map { .floor(sector: $0) }
        case "ceiling": return sector.map { .ceiling(sector: $0) }
        default: return nil
        }
    }
}
