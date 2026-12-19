import Foundation
import BSPCore

// An editing session: one open WAD, the map being edited, the selection and undo history.
//
// This is the platform-neutral half of BSP-1's `EditorDocument` (Sources/BSP1/Editor/
// EditorDocument.swift). It uses only BSPCore, so it could move into BSPCore one day and be
// shared by the macOS app too. Until then, when EditorDocument's editing logic changes in BSP-1,
// mirror the change here. The `// BSP-1:` comments point to the code each part follows.

public enum EditMode: String, CaseIterable, Codable, Sendable {
    case vertices, linedefs, sectors, things
}

public struct UndoEntry {
    public var label: String
    public var map: MapData
    public var mode: EditMode
    public var selection: [Int]
    /// Set by steps that change the WAD's resources (texture imports); undo restores it.
    public var wad: WadFile?
}

/// A remote door waiting for its switch: the next line picked gets this special and tag.
public struct PendingDoorSwitch: Codable, Sendable, Equatable {
    public var tag: Int
    public var special: Int
    public var doors: Int
}

public final class Session {
    // File
    public private(set) var fileName: String = "Untitled.wad"
    public internal(set) var wad: WadFile
    public private(set) var maps: [MapEntry] = []
    public internal(set) var isDirty = false
    var modifiedMaps = Set<String>()

    /// The IWAD used for textures, flats, sprites and the palette when the document is a PWAD.
    public private(set) var iwad: WadFile?
    public private(set) var iwadName: String?
    public private(set) var resources: ResourceManager = .empty
    public private(set) var gameNaming: MapNaming?

    // Editing state
    public internal(set) var map: MapData { didSet { revision &+= 1 } }
    public internal(set) var mode: EditMode = .linedefs
    /// The selection in the order it was made: join keeps the first sector's settings, and
    /// gradients run from first to last.
    public internal(set) var selection: [Int] = []
    public var defaults = EditDefaults()
    public internal(set) var status = ""
    public internal(set) var pendingDoorSwitch: PendingDoorSwitch?
    public var doorStyle = DoorStyle()

    /// Bumped on every change to `map`; clients re-fetch the map when it moves.
    public private(set) var revision = 0
    /// Bumped when resources change (IWAD set, texture import); clients drop cached pictures.
    public private(set) var resourceRevision = 0

    var undoStack: [UndoEntry] = []
    var redoStack: [UndoEntry] = []
    static let undoLimit = 300

    public var canUndo: Bool { !undoStack.isEmpty }
    public var canRedo: Bool { !redoStack.isEmpty }
    public var undoLabel: String? { undoStack.last?.label }
    public var redoLabel: String? { redoStack.last?.label }
    public var isDoom1: Bool { gameNaming == .episodes }

    /// A new untitled PWAD with a starter room.
    public init() {
        wad = WadFile(kind: .pwad)
        map = MapData(name: "MAP01")
        reloadResources()
        let n = nextMapName()
        map = Self.starterMap(named: n)
        modifiedMaps.insert(n)
        isDirty = true
    }

    // BSP-1: EditorDocument.starterMap
    public static func starterMap(named name: String) -> MapData {
        var m = MapData(name: name)
        m.draw(path: [Vec2(-256, -256), Vec2(-256, 256), Vec2(256, 256), Vec2(256, -256)], closed: true, defaults: EditDefaults())
        m.things.append(Thing(x: 0, y: -128, angle: 90, type: 1, flags: [.easy, .medium, .hard]))
        return m
    }

    public var selectionSet: Set<Int> { Set(selection) }

    func setSelection<S: Sequence>(_ items: S) where S.Element == Int {
        var seen = Set<Int>()
        selection = items.filter { seen.insert($0).inserted }
    }

    // MARK: - Resources

    /// BSP-1: EditorDocument.reloadResources
    func reloadResources() {
        var stack: [WadFile] = []
        if wad.kind == .iwad {
            stack = [wad]
        } else {
            if let iwad { stack.append(iwad) }
            stack.append(wad)
        }
        resources = ResourceManager(wads: stack)
        let base = (wad.kind == .iwad || stack.count > 1) ? stack.first : nil
        gameNaming = base?.mapNaming ?? {
            let name = (wad.kind == .iwad ? fileName : iwadName)?.lowercased() ?? ""
            return name.isEmpty ? nil : (name.hasPrefix("doom.wad") || name == "doom1.wad" || name.hasPrefix("freedoom1") ? .episodes : .maps)
        }()
        if !resources.hasTexture("STARTAN3"), let first = resources.textureNames.first(where: { !$0.hasPrefix("AA") }) {
            defaults.wall = first; defaults.upper = first; defaults.lower = first
        }
        if !resources.hasFlat("FLOOR4_8"), let f = resources.flatNames.first { defaults.floor = f; defaults.ceiling = f }
        resourceRevision &+= 1
    }

    /// Sets (or clears) the IWAD that supplies resources for a PWAD.
    public func setIWAD(_ data: Data?, name: String?) throws {
        if let data {
            let w = try WadFile(data: data)
            iwad = w
            iwadName = name
        } else {
            iwad = nil
            iwadName = nil
        }
        reloadResources()
    }

    // MARK: - Editing primitives (BSP-1: EditorDocument.edit / undo / redo)

    /// Runs one undoable change. Nothing is recorded when the map comes out unchanged.
    public func edit(_ label: String, _ body: (inout MapData) throws -> Void) rethrows {
        let before = map
        var m = map
        try body(&m)
        guard m != before else { return }
        pushUndo(UndoEntry(label: label, map: before, mode: mode, selection: selection, wad: nil))
        map = m
        markModified()
        sanitizeSelection()
        status = label
    }

    func pushUndo(_ e: UndoEntry) {
        undoStack.append(e)
        if undoStack.count > Self.undoLimit { undoStack.removeFirst() }
        redoStack.removeAll()
    }

    public func undo() {
        guard let e = undoStack.popLast() else { return }
        redoStack.append(UndoEntry(label: e.label, map: map, mode: mode, selection: selection, wad: e.wad == nil ? nil : wad))
        if let w = e.wad { wad = w; reloadResources() }
        map = e.map; mode = e.mode; selection = e.selection
        markModified(); sanitizeSelection()
        status = "Undo \(e.label)"
    }

    public func redo() {
        guard let e = redoStack.popLast() else { return }
        undoStack.append(UndoEntry(label: e.label, map: map, mode: mode, selection: selection, wad: e.wad == nil ? nil : wad))
        if let w = e.wad { wad = w; reloadResources() }
        map = e.map; mode = e.mode; selection = e.selection
        markModified(); sanitizeSelection()
        status = "Redo \(e.label)"
    }

    func markModified() {
        isDirty = true
        modifiedMaps.insert(map.name)
    }

    public func flash(_ s: String) { status = s }

    // MARK: - Maps (BSP-1: EditorDocument "Maps" section)

    /// Opens a WAD file's bytes as the document.
    public func open(_ data: Data, name: String) throws {
        let w = try WadFile(data: data)
        wad = w
        fileName = name
        modifiedMaps = []
        isDirty = false
        undoStack = []; redoStack = []
        map = MapData(name: "MAP01")
        reloadResources()
        maps = DoomMapCodec.maps(in: wad)
        if let first = maps.first(where: { $0.format == .doom }) {
            try openMap(first.name)
        } else {
            map = Self.starterMap(named: nextMapName())
            modifiedMaps.insert(map.name)
            isDirty = true
        }
    }

    public func nextMapName() -> String {
        let placeholder = map.isEmpty && !modifiedMaps.contains(map.name)
        let existing = Set(maps.map(\.name) + (placeholder ? [] : [map.name]))
        return MapNaming.firstFree(game: gameNaming ?? .maps, used: existing) ?? (gameNaming ?? .maps).example
    }

    public var freeMapNames: [String] {
        let used = Set(maps.map(\.name) + [map.name])
        return MapNaming.allowedNames(game: gameNaming).filter { !used.contains($0) }
    }

    public func openMap(_ name: String) throws {
        pendingDoorSwitch = nil
        if !map.isEmpty || modifiedMaps.contains(map.name) { stashCurrentMap() }
        guard let entry = maps.first(where: { $0.name == name }) else { throw WadError.mapNotFound(name) }
        map = try DoomMapCodec.read(entry, from: wad)
        selection = []
        undoStack = []; redoStack = []
    }

    /// Writes the current map back into the in-memory WAD.
    func stashCurrentMap() {
        guard modifiedMaps.contains(map.name) else { return }
        DoomMapCodec.store(map, in: &wad)
        maps = DoomMapCodec.maps(in: wad)
    }

    public func addMap(named name: String? = nil) {
        stashCurrentMap()
        let n = name ?? nextMapName()
        let m = Self.starterMap(named: n)
        DoomMapCodec.store(m, in: &wad)
        maps = DoomMapCodec.maps(in: wad)
        map = m
        modifiedMaps.insert(n)
        selection = []; undoStack = []; redoStack = []
        isDirty = true
    }

    /// Returns an error message, or nil when the map was renamed.
    @discardableResult
    public func renameMap(_ old: String, to raw: String) -> String? {
        let new = raw.trimmingCharacters(in: .whitespaces).uppercased()
        guard new != old else { return nil }
        guard MapNaming.isPlayable(new, game: gameNaming) else {
            return "\(new) isn't a map name the game can play. Use \(gameNaming?.range ?? "E1M1–E4M9 or MAP01–MAP32")."
        }
        guard !maps.contains(where: { $0.name == new }) && map.name != new else {
            return "There's already a map named \(new)."
        }
        DoomMapCodec.rename(mapNamed: old, to: new, in: &wad)
        func fix(_ e: inout UndoEntry) {
            if e.map.name == old { e.map.name = new }
            if var w = e.wad { DoomMapCodec.rename(mapNamed: old, to: new, in: &w); e.wad = w }
        }
        for i in undoStack.indices { fix(&undoStack[i]) }
        for i in redoStack.indices { fix(&redoStack[i]) }
        if map.name == old { map.name = new }
        modifiedMaps.remove(old)
        modifiedMaps.insert(new)
        maps = DoomMapCodec.maps(in: wad)
        isDirty = true
        status = "Renamed \(old) to \(new)"
        return nil
    }

    // MARK: - Saving (BSP-1: EditorDocument.preparedWad / write)

    /// Builds nodes where needed and returns the WAD to write. An IWAD is never written back:
    /// its modified maps are exported as a PWAD. `playerStart` moves player 1's start in the
    /// written copy only (for test runs).
    public func preparedWad(playerStart: (position: Vec2, yaw: Double)? = nil) -> WadFile {
        var out = wad
        if map.compiled == nil { map.compiled = NodeBuilder.build(map) }
        var current = map
        if let s = playerStart { current.movePlayerStart(to: s.position, angle: s.yaw) }
        DoomMapCodec.store(current, in: &out)
        for entry in DoomMapCodec.maps(in: out) where modifiedMaps.contains(entry.name) && entry.name != map.name {
            if var m = try? DoomMapCodec.read(entry, from: out), m.compiled == nil {
                m.compiled = NodeBuilder.build(m)
                DoomMapCodec.store(m, in: &out)
            }
        }
        if out.kind == .iwad {
            var p = WadFile(kind: .pwad)
            // A test run from the camera also needs the current map, edited or not.
            for entry in DoomMapCodec.maps(in: out)
            where modifiedMaps.contains(entry.name) || (playerStart != nil && entry.name == map.name) {
                p.lumps.append(contentsOf: out.lumps[DoomMapCodec.lumpRange(of: entry, in: out)])
            }
            return p
        }
        return out
    }

    /// Prepares the WAD and marks the session saved. Returns the bytes and a file name.
    public func save() -> (data: Data, name: String) {
        let out = preparedWad()
        let wasIWAD = wad.kind == .iwad
        let name = wasIWAD ? "\(map.name.lowercased()).wad" : fileName
        if !wasIWAD {
            wad = out
            maps = DoomMapCodec.maps(in: wad)
            modifiedMaps.removeAll()
            isDirty = false
        }
        status = "Saved \(name)"
        return (out.serialized(), name)
    }
}
