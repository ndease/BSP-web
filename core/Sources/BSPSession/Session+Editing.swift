import Foundation
import BSPCore

// Selection and editing commands. Each follows the EditorDocument method of the same name in
// BSP-1 (Sources/BSP1/Editor/EditorDocument.swift) unless noted.

extension Session {

    // MARK: - Selection

    public func count(for mode: EditMode) -> Int {
        switch mode {
        case .vertices: map.vertices.count
        case .linedefs: map.linedefs.count
        case .sectors: map.sectors.count
        case .things: map.things.count
        }
    }

    func sanitizeSelection() {
        let n = count(for: mode)
        selection = selection.filter { $0 >= 0 && $0 < n }
    }

    public func select(_ items: [Int]) {
        setSelection(items)
        sanitizeSelection()
    }

    /// Switches mode, carrying the selection over (a selected sector becomes its lines, etc.).
    public func setMode(_ newMode: EditMode) {
        guard newMode != mode else { return }
        let sel = selectionSet
        var converted = Set<Int>()
        switch (mode, newMode) {
        case (.sectors, .linedefs):
            converted = Set(map.linedefs.indices.filter { l in
                map.frontSector(of: l).map(sel.contains) == true || map.backSector(of: l).map(sel.contains) == true })
        case (.sectors, .vertices):
            converted = map.vertices(ofSectors: sel)
        case (.linedefs, .vertices):
            converted = map.vertices(ofLinedefs: sel)
        case (.vertices, .linedefs):
            converted = Set(map.linedefs.indices.filter { sel.contains(map.linedefs[$0].v1) && sel.contains(map.linedefs[$0].v2) })
        case (.linedefs, .sectors):
            var touched = Set<Int>()
            for l in sel where l < map.linedefs.count {
                if let s = map.frontSector(of: l) { touched.insert(s) }
                if let s = map.backSector(of: l) { touched.insert(s) }
            }
            converted = touched.filter { s in map.linedefs(ofSector: s).allSatisfy(sel.contains) }
        default: break
        }
        mode = newMode
        selection = converted.sorted()
    }

    public func selectAll() { selection = Array(0..<count(for: mode)) }
    public func selectNone() { selection = [] }
    public func invertSelection() {
        let sel = selectionSet
        selection = (0..<count(for: mode)).filter { !sel.contains($0) }
    }

    /// Selects the objects a check issue points at, switching mode to suit.
    public func select(issueTargets targets: [MapIssue.Target]) {
        var newMode: EditMode?
        var sel: [Int] = []
        for t in targets {
            switch t {
            case .vertex(let i): newMode = .vertices; sel.append(i)
            case .linedef(let i): newMode = .linedefs; sel.append(i)
            case .sector(let i): newMode = .sectors; sel.append(i)
            case .thing(let i): newMode = .things; sel.append(i)
            case .map: break
            }
        }
        if let newMode { mode = newMode; setSelection(sel); sanitizeSelection() }
    }

    public func selectionBounds() -> Rect? {
        var r = Rect.empty
        let sel = selectionSet
        switch mode {
        case .vertices: for v in sel where v < map.vertices.count { r.include(map.vertices[v].point) }
        case .linedefs: for v in map.vertices(ofLinedefs: sel) { r.include(map.vertices[v].point) }
        case .sectors: for v in map.vertices(ofSectors: sel) { r.include(map.vertices[v].point) }
        case .things: for t in sel where t < map.things.count { r.include(map.things[t].point) }
        }
        return r.isEmpty ? nil : r
    }

    /// What is under a point in the current mode. BSP-1: MapCanvasView.hit(at:)
    public func hit(at w: Vec2, pickRadius: Double, mode m: EditMode? = nil) -> Int? {
        switch m ?? mode {
        case .vertices: return map.nearestVertex(to: w, within: pickRadius * 1.2)
        case .linedefs: return map.nearestLinedef(to: w, within: pickRadius)
        case .sectors: return map.sector(at: w)
        case .things:
            let extra = pickRadius / 2
            return map.nearestThing(to: w) { Double(GameConfig.thing($0).radius) + extra }
        }
    }

    /// Everything inside a box. BSP-1: MapCanvasView.objects(in:)
    public func objects(in r: Rect) -> [Int] {
        let m = map
        switch mode {
        case .vertices: return m.vertices.indices.filter { r.contains(m.vertices[$0].point) }
        case .things: return m.things.indices.filter { r.contains(m.things[$0].point) }
        case .linedefs: return m.linedefs.indices.filter { r.contains(m.start(of: $0)) && r.contains(m.end(of: $0)) }
        case .sectors:
            var inside = [Bool](repeating: true, count: m.sectors.count)
            var any = [Bool](repeating: false, count: m.sectors.count)
            for l in m.linedefs.indices {
                let ok = r.contains(m.start(of: l)) && r.contains(m.end(of: l))
                for s in [m.frontSector(of: l), m.backSector(of: l)] {
                    guard let s, s < inside.count else { continue }
                    any[s] = true
                    if !ok { inside[s] = false }
                }
            }
            return m.sectors.indices.filter { inside[$0] && any[$0] }
        }
    }

    // MARK: - Geometry commands

    public func deleteSelection() {
        guard !selection.isEmpty else { return }
        let sel = selectionSet
        let n = sel.count
        switch mode {
        case .vertices: edit("Delete \(n) Vertices") { $0.delete(vertices: sel) }
        case .linedefs: edit("Delete \(n) Linedefs") { $0.delete(linedefs: sel) }
        case .sectors: edit("Delete \(n) Sectors") { $0.delete(sectors: sel) }
        case .things: edit("Delete \(n) Things") { $0.delete(things: sel) }
        }
        selection = []
    }

    /// Moves the selection by a delta (a finished drag or a nudge). Dropped vertices merge
    /// with any they land on. BSP-1: MapCanvasView.mouseUp (.move) and EditorDocument.nudge
    public func moveSelection(by delta: Vec2, label: String = "Move", merge: Bool = true) {
        guard !selection.isEmpty, delta != .zero else { return }
        let sel = selectionSet
        let m = mode
        edit(m == .things ? "\(label) Things" : "\(label) Geometry") { map in
            switch m {
            case .things: map.move(things: sel, by: delta)
            case .vertices: map.move(vertices: sel, by: delta)
            case .linedefs: map.move(vertices: map.vertices(ofLinedefs: sel), by: delta)
            case .sectors: map.move(vertices: map.vertices(ofSectors: sel), by: delta)
            }
            guard merge else { return }
            switch m {
            case .things: break
            case .vertices: map.mergeCoincidentVertices(involving: sel)
            case .linedefs: map.mergeCoincidentVertices(involving: map.vertices(ofLinedefs: sel))
            case .sectors: map.mergeCoincidentVertices(involving: map.vertices(ofSectors: sel))
            }
        }
    }

    public func flipLinedefs() {
        guard mode == .linedefs, !selection.isEmpty else { return }
        let sel = selectionSet
        edit("Flip Linedefs") { $0.flip(linedefs: sel) }
    }

    public func splitSelectedLinedefs() {
        guard mode == .linedefs, !selection.isEmpty else { return }
        let sel = selection.sorted(by: >)
        edit("Split Linedefs") { m in
            for l in sel {
                let mid = (m.start(of: l) + m.end(of: l)) / 2
                m.splitLinedef(l, at: Vec2(mid.x.rounded(), mid.y.rounded()))
            }
        }
    }

    /// Splits the line nearest `p` at the closest point on it. BSP-1: MapCanvasView.insertAtCursor
    public func splitNearestLine(at w: Vec2, within radius: Double) {
        guard let l = map.nearestLinedef(to: w, within: radius) else { return }
        let a = map.start(of: l), b = map.end(of: l)
        let t = max(0, min(1, Geo.projection(w, a: a, b: b)))
        var p = a + (b - a) * t
        p = Vec2(p.x.rounded(), p.y.rounded())
        edit("Split Linedef") { $0.splitLinedef(l, at: p) }
    }

    /// Draws a path of lines. Closed paths become sectors. BSP-1: MapCanvasView.commitDraw
    public func draw(path: [Vec2], closed: Bool) {
        guard path.count >= 2 else { return }
        let d = defaults
        edit(closed ? "Draw Sector" : "Draw Lines") { $0.draw(path: path, closed: closed, defaults: d) }
    }

    public enum Shape: String, Codable, Sendable { case rectangle, ellipse, grid }

    /// BSP-1: MapCanvasView.commitShape
    public func drawShape(_ shape: Shape, from a: Vec2, to b: Vec2, sides: Int = 16, cols: Int = 4, rows: Int = 4) {
        guard a.x != b.x, a.y != b.y else { return }
        let d = defaults
        switch shape {
        case .rectangle:
            edit("Draw Rectangle") { $0.draw(path: MapData.rectanglePath(a, b), closed: true, defaults: d) }
        case .ellipse:
            let pts = MapData.ellipsePath(a, b, sides: sides)
            guard pts.count >= 3 else { flash("Too small for \(sides) sides — draw it bigger"); return }
            edit("Draw Ellipse") { $0.draw(path: pts, closed: true, defaults: d) }
        case .grid:
            edit("Draw Grid") { $0.drawGrid(a, b, cols: cols, rows: rows, defaults: d) }
        }
    }

    /// Bends every selected line into an arc and selects the pieces.
    public func curveSelectedLines(degrees: Double, segments: Int) {
        guard mode == .linedefs, !selection.isEmpty else { flash("Select lines to curve"); return }
        let lines = selection.filter { $0 < map.linedefs.count }.sorted()
        var pieces: [Int] = []
        edit("Curve Lines") { m in for l in lines { pieces += m.curve(linedef: l, degrees: degrees, segments: segments) } }
        setSelection(pieces)
        flash("Curved \(lines.count) line\(lines.count == 1 ? "" : "s") · \(Int(abs(degrees)))° in \(segments) pieces")
    }

    // MARK: - Sector tools

    var orderedSectorSelection: [Int] {
        mode == .sectors ? selection.filter { $0 < map.sectors.count } : []
    }

    public func joinSelectedSectors(merge: Bool) {
        let order = orderedSectorSelection
        guard order.count >= 2, let first = order.first else {
            flash("Select two or more sectors to \(merge ? "merge" : "join")")
            return
        }
        var keeper: Int?
        let before = map.linedefs.count
        edit(merge ? "Merge Sectors" : "Join Sectors") { keeper = $0.joinSectors(order, merge: merge) }
        guard let keeper else { return }
        selection = [keeper]
        let removed = before - map.linedefs.count
        flash("\(merge ? "Merged" : "Joined") \(order.count) sectors using #\(first)'s settings"
              + (merge ? " · removed \(removed) line\(removed == 1 ? "" : "s") between them" : ""))
    }

    public func sectorGradient(_ p: SectorProperty) {
        let order = orderedSectorSelection
        guard order.count >= 3 else { flash("Select three or more sectors for a gradient"); return }
        edit("\(p.rawValue) Gradient") { $0.gradient(order, p) }
    }

    public func sectorStep(_ p: SectorProperty, by step: Int) {
        let order = orderedSectorSelection
        guard order.count >= 2 else { flash("Select two or more sectors to step"); return }
        edit("\(p.rawValue) Steps") { $0.step(order, p, by: step) }
    }

    public func adjustSectorHeights(floor: Int, ceiling: Int) {
        guard mode == .sectors, !selection.isEmpty else { return }
        let sel = selection
        edit(floor != 0 ? "Floor \(floor > 0 ? "+" : "")\(floor)" : "Ceiling \(ceiling > 0 ? "+" : "")\(ceiling)") { m in
            for s in sel { m.sectors[s].floorHeight += floor; m.sectors[s].ceilingHeight += ceiling }
        }
    }

    public func adjustLight(_ d: Int) {
        guard mode == .sectors, !selection.isEmpty else { return }
        let sel = selection
        edit("Light \(d > 0 ? "+" : "")\(d)") { m in
            for s in sel { m.sectors[s].light = max(0, min(255, m.sectors[s].light + d)) }
        }
    }

    // MARK: - Things

    public func insertThing(at p: Vec2, type t: Int, angle: Int = 90) {
        edit("Insert \(GameConfig.thing(t).name)") { $0.things.append(Thing(x: p.x, y: p.y, angle: angle, type: t)) }
        mode = .things
        selection = [map.things.count - 1]
    }

    public func duplicateSelection(offset: Double) {
        guard mode == .things, !selection.isEmpty else { return }
        let sel = selection.sorted()
        let start = map.things.count
        edit("Duplicate Things") { m in
            for i in sel { var t = m.things[i]; t.x += offset; t.y -= offset; m.things.append(t) }
        }
        selection = Array(start..<map.things.count)
    }

    public func rotateThings(_ d: Int) {
        guard mode == .things, !selection.isEmpty else { return }
        let sel = selection
        edit("Rotate Things") { m in
            for t in sel { m.things[t].angle = ((m.things[t].angle + d) % 360 + 360) % 360 }
        }
    }

    // MARK: - Doors

    public var canBuildDoor: Bool {
        switch mode {
        case .sectors: return !selection.isEmpty
        case .linedefs: return selection.contains { $0 < map.linedefs.count && map.linedefs[$0].back != nil }
        default: return false
        }
    }

    public func nextFreeTag() -> Int {
        let used = Set(map.linedefs.map(\.tag) + map.sectors.map(\.tag))
        var t = 1
        while used.contains(t) { t += 1 }
        return t
    }

    public func linkDoorSwitch(_ l: Int) {
        guard let p = pendingDoorSwitch, l < map.linedefs.count else { return }
        pendingDoorSwitch = nil
        edit("Link Door Switch") { $0.makeDoorSwitch(l, special: p.special, tag: p.tag) }
        mode = .linedefs
        selection = [l]
        let def = GameConfig.lineSpecial(p.special)
        flash("Line \(l) opens tag \(p.tag): \(def.trigger) \(def.name)")
    }

    public func cancelDoorSwitch() {
        guard let p = pendingDoorSwitch else { return }
        pendingDoorSwitch = nil
        flash("No switch yet: give a line special #\(p.special) and tag \(p.tag) to open \(p.doors == 1 ? "the door" : "the doors")")
    }

    /// BSP-1: EditorDocument.buildDoors
    public func buildDoors(style requested: DoorStyle) {
        guard canBuildDoor else {
            flash(mode == .linedefs ? "Select a two-sided line across a doorway" : "Select a line (Insert Door) or a sector (Make Door)")
            return
        }
        var style = requested
        if style.remote { style.tag = nextFreeTag() }
        doorStyle = style
        let res = resources
        let widths: (String) -> Int? = { res.textureDefs[$0.uppercased()]?.width }
        var failures: [String] = []
        var made = 0
        if mode == .sectors {
            let sel = selection
            edit("Make Door") { m in
                for s in sel.sorted() {
                    do { try m.makeDoor(sector: s, style: style, textureWidth: widths); made += 1 }
                    catch { failures.append(error.localizedDescription) }
                }
            }
        } else if mode == .linedefs {
            let mids = selection.filter { $0 < map.linedefs.count && map.linedefs[$0].back != nil }
                .map { (map.start(of: $0) + map.end(of: $0)) / 2 }
            let d = defaults
            var doors: [Vec2] = []
            edit(mids.count == 1 ? "Insert Door" : "Insert \(mids.count) Doors") { m in
                for mid in mids {
                    guard let l = m.nearestLinedef(to: mid, within: 1), m.linedefs[l].back != nil else { continue }
                    do { try m.insertDoor(at: l, style: style, defaults: d, textureWidth: widths); made += 1; doors.append(mid) }
                    catch { failures.append(error.localizedDescription) }
                }
            }
            if !doors.isEmpty {
                mode = .sectors
                setSelection(doors.compactMap { map.sector(at: $0) })
            }
        }
        if style.remote && made > 0 {
            mode = .linedefs
            selection = []
            pendingDoorSwitch = PendingDoorSwitch(tag: style.tag, special: style.switchSpecial, doors: made)
            let what = made == 1 ? "Door built" : "\(made) doors built"
            flash("\(what) with tag \(style.tag) · Click the line that opens \(made == 1 ? "it" : "them") (a switch or walk-over line) · Esc to skip")
            return
        }
        if let f = failures.first { flash(made > 0 ? "\(made) door(s) built · \(failures.count) failed: \(f)" : f) }
        else { flash(made == 1 ? "Door built" : "\(made) doors built") }
    }

    // MARK: - Clipboard (BSP-1: Editor/Clipboard.swift)

    public func selectionFragment() -> MapFragment? {
        let sel = selectionSet
        guard !sel.isEmpty else { return nil }
        let f: MapFragment
        switch mode {
        case .sectors: f = map.fragment(sectors: sel)
        case .linedefs: f = map.fragment(linedefs: sel)
        case .vertices: f = map.fragment(vertices: sel)
        case .things: f = map.fragment(things: sel)
        }
        return f.isEmpty ? nil : f
    }

    public func placementOffset(for f: MapFragment, at cursor: Vec2, grid: Double?) -> Vec2 {
        let c = f.bounds.center
        let g = grid ?? 1
        let anchor = Vec2((c.x / g).rounded() * g, (c.y / g).rounded() * g)
        let target = Vec2((cursor.x / g).rounded() * g, (cursor.y / g).rounded() * g)
        return target - anchor
    }

    public func place(_ f: MapFragment, offset: Vec2) {
        var result = MapData.PasteResult()
        let d = defaults
        edit(f.name == "Selection" || f.name == "Things" ? "Paste" : "Insert \(f.name)") { m in
            result = m.paste(f, offset: offset, defaults: d)
        }
        if !result.sectors.isEmpty { mode = .sectors; setSelection(result.sectors) }
        else if !result.linedefs.isEmpty { mode = .linedefs; setSelection(result.linedefs) }
        else if !result.things.isEmpty { mode = .things; setSelection(result.things) }
        else { flash("Nothing landed — open sides need a room to attach to"); return }
        let dropped = f.linedefs.count - result.linedefs.count
        var note = dropped > 0 ? "Placed · \(dropped) open line\(dropped == 1 ? "" : "s") over empty space dropped" : "Placed \(f.name == "Selection" ? f.summary : f.name)"
        let split = result.splitSectors.count
        if split > 0 { note += " · split \(split == 1 ? "a room" : "\(split) rooms") it cut in two" }
        flash(note)
    }

    // MARK: - Find & replace

    public func find(_ q: MapSearch.Query) -> [Int] {
        let found = MapSearch.find(q, in: map)
        switch q.kind.target {
        case .linedefs: mode = .linedefs
        case .sectors: mode = .sectors
        case .things: mode = .things
        }
        setSelection(found)
        flash("Found \(found.count)")
        return found
    }

    public func replace(_ q: MapSearch.Query, with replacement: String) -> Int {
        var n = 0
        edit("Replace \(q.kind.rawValue)") { n = MapSearch.replace(q, with: replacement, in: &$0) }
        flash("Replaced \(n)")
        return n
    }

    // MARK: - Checks

    public func check() -> [MapIssue] {
        let naming = MapChecker.namingIssue(mapName: map.name, game: gameNaming)
        return (naming.map { [$0] } ?? []) + MapChecker.check(map, resources: resources)
    }

    /// Replaces the map wholesale (used by the background checker, which mirrors the editor).
    public func replaceMap(_ m: MapData) { map = m }
}
