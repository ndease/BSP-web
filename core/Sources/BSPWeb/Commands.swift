import Foundation
import BSPCore
import BSPSession

// The command table: every operation the web UI can ask of the Swift core.
//
// To expose a new BSP-1 feature to the web:
//   1. Add (or reuse) a Session method in core/Sources/BSPSession, calling into BSPCore.
//   2. Register it here: `Router.on("group.name") { (a: Args, ctx) in … }`.
//   3. Add the name and its argument/result types to web/src/core/commands.ts.
//      `npm run check` fails if the two lists differ.
//
// Every reply also carries the session state and, when it changed, the map (see Router).

enum Commands {
    static func registerAll() {
        let r = Router.self

        // MARK: Meta
        r.on("meta.commands") { (_: NoArgs, _) in Router.handlers.keys.sorted() }
        r.on("session.state") { (_: NoArgs, _) in Nothing() }

        // MARK: File
        struct OpenArgs: Codable { var data: BlobRef; var name: String }
        r.on("file.new") { (_: NoArgs, _) in session = Session(); return Nothing() }
        r.on("file.open") { (a: OpenArgs, ctx) in
            let iwad = session.iwad, iwadName = session.iwadName
            let s = Session()
            if let iwad { try s.setIWAD(iwad.serialized(), name: iwadName) }
            try s.open(try ctx.input(a.data), name: a.name)
            session = s
            return Nothing()
        }
        struct IWADArgs: Codable { var data: BlobRef?; var name: String? }
        r.on("file.setIWAD") { (a: IWADArgs, ctx) in
            try session.setIWAD(try a.data.map { try ctx.input($0) }, name: a.name)
            return Nothing()
        }
        struct SaveResult: Encodable { var name: String; var data: BlobRef }
        r.on("file.save") { (_: NoArgs, ctx) in
            let (data, name) = session.save()
            return SaveResult(name: name, data: ctx.output([UInt8](data)))
        }

        // MARK: Test play
        struct CameraDTO: Codable { var x: Double; var y: Double; var yaw: Double }
        struct PlayArgs: Codable { var camera: CameraDTO? }
        struct PlayPlanDTO: Encodable {
            var data: BlobRef; var map: String; var iwad: PlayIWAD; var iwadName: String; var args: [String]
        }
        struct PlayProblemDTO: Encodable { var message: String; var suggestion: String? }
        struct PlayResult: Encodable { var plan: PlayPlanDTO?; var problem: PlayProblemDTO? }
        r.on("play.prepare") { (a: PlayArgs, ctx) in
            do {
                let p = try session.playPlan(camera: a.camera.map { (Vec2($0.x, $0.y), $0.yaw) })
                return PlayResult(plan: PlayPlanDTO(data: ctx.output([UInt8](p.wad)), map: p.map,
                                                    iwad: p.iwad, iwadName: p.iwadName, args: p.args))
            } catch let e as PlayError {
                guard case let .unplayableName(_, _, _, suggestion) = e else { throw e }
                return PlayResult(problem: PlayProblemDTO(message: e.description, suggestion: suggestion))
            }
        }

        // MARK: Maps
        struct NameArgs: Codable { var name: String? }
        struct RenameArgs: Codable { var from: String; var to: String }
        r.on("map.get") { (_: NoArgs, ctx) in ctx.includeMap = true; return Nothing() }
        r.on("map.open") { (a: NameArgs, _) in try session.openMap(a.name ?? ""); return Nothing() }
        r.on("map.add") { (a: NameArgs, _) in session.addMap(named: a.name); return Nothing() }
        r.on("map.rename") { (a: RenameArgs, _) in session.renameMap(a.from, to: a.to) }
        struct ReplaceArgs: Codable { var map: MapDTO }
        r.on("map.replace") { (a: ReplaceArgs, _) in session.replaceMap(a.map.mapData); return Nothing() }

        // MARK: History
        r.on("edit.undo") { (_: NoArgs, _) in session.undo(); return Nothing() }
        r.on("edit.redo") { (_: NoArgs, _) in session.redo(); return Nothing() }

        // MARK: Selection
        struct ModeArgs: Codable { var mode: EditMode }
        struct ItemsArgs: Codable { var items: [Int] }
        struct TargetsArgs: Codable { var targets: [TargetDTO] }
        struct HitArgs: Codable { var x: Double; var y: Double; var radius: Double; var mode: EditMode? }
        r.on("sel.mode") { (a: ModeArgs, _) in session.setMode(a.mode); return Nothing() }
        r.on("sel.set") { (a: ItemsArgs, _) in session.select(a.items); return Nothing() }
        r.on("sel.all") { (_: NoArgs, _) in session.selectAll(); return Nothing() }
        r.on("sel.none") { (_: NoArgs, _) in session.selectNone(); return Nothing() }
        r.on("sel.invert") { (_: NoArgs, _) in session.invertSelection(); return Nothing() }
        r.on("sel.issue") { (a: TargetsArgs, _) in session.select(issueTargets: a.targets.map(\.target)); return session.selectionBounds().map(RectDTO.init) }
        r.on("sel.hit") { (a: HitArgs, _) in session.hit(at: Vec2(a.x, a.y), pickRadius: a.radius, mode: a.mode) }
        r.on("sel.box") { (a: RectDTO, _) in session.objects(in: a.rect) }
        r.on("sel.bounds") { (_: NoArgs, _) in session.selectionBounds().map(RectDTO.init) }

        // MARK: Geometry
        struct MoveArgs: Codable { var dx: Double; var dy: Double; var label: String?; var merge: Bool? }
        struct DrawArgs: Codable { var points: [PointDTO]; var closed: Bool }
        struct ShapeArgs: Codable { var shape: Session.Shape; var a: PointDTO; var b: PointDTO; var sides: Int?; var cols: Int?; var rows: Int? }
        struct CurveArgs: Codable { var degrees: Double; var segments: Int }
        struct PointRadius: Codable { var x: Double; var y: Double; var radius: Double }
        struct PropsArgs: Codable { var kind: ObjectKind; var indices: [Int]; var patch: [String: PatchValue] }
        r.on("edit.delete") { (_: NoArgs, _) in session.deleteSelection(); return Nothing() }
        r.on("edit.move") { (a: MoveArgs, _) in session.moveSelection(by: Vec2(a.dx, a.dy), label: a.label ?? "Move", merge: a.merge ?? true); return Nothing() }
        r.on("edit.flip") { (_: NoArgs, _) in session.flipLinedefs(); return Nothing() }
        r.on("edit.split") { (_: NoArgs, _) in session.splitSelectedLinedefs(); return Nothing() }
        r.on("edit.splitAt") { (a: PointRadius, _) in session.splitNearestLine(at: Vec2(a.x, a.y), within: a.radius); return Nothing() }
        r.on("edit.draw") { (a: DrawArgs, _) in session.draw(path: a.points.map(\.vec), closed: a.closed); return Nothing() }
        r.on("edit.shape") { (a: ShapeArgs, _) in
            session.drawShape(a.shape, from: a.a.vec, to: a.b.vec, sides: a.sides ?? 16, cols: a.cols ?? 4, rows: a.rows ?? 4)
            return Nothing()
        }
        r.on("edit.curve") { (a: CurveArgs, _) in session.curveSelectedLines(degrees: a.degrees, segments: a.segments); return Nothing() }
        r.on("edit.curvePreview") { (a: CurveArgs, _) -> [[Double]] in
            guard session.mode == .linedefs else { return [] }
            return session.selection.filter { $0 < session.map.linedefs.count }.map { l in
                let p = session.map.start(of: l), q = session.map.end(of: l)
                return ([p] + MapData.arcPoints(from: p, to: q, degrees: a.degrees, segments: a.segments) + [q]).flatMap { [$0.x, $0.y] }
            }
        }
        r.on("edit.props") { (a: PropsArgs, _) in try session.setProperties(a.kind, indices: a.indices, patch: a.patch); return Nothing() }
        r.on("edit.defaults") { (a: DefaultsDTO, _) in session.defaults = a.value; return Nothing() }
        r.on("edit.snapToLine") { (a: PointRadius, _) -> [String: Double]? in
            guard let l = session.map.nearestLinedef(to: Vec2(a.x, a.y), within: a.radius) else { return nil }
            return ["line": Double(l)]
        }
        struct SnapArgs: Codable { var line: Int; var x: Double; var y: Double; var grid: Double? }
        r.on("edit.linePoint") { (a: SnapArgs, _) -> PointDTO in
            let p = session.map.snapPoint(onLinedef: a.line, near: Vec2(a.x, a.y), grid: a.grid)
            return PointDTO(x: p.x, y: p.y)
        }

        // MARK: Sectors
        struct JoinArgs: Codable { var merge: Bool }
        struct PropArgs: Codable { var property: String; var by: Int? }
        struct HeightArgs: Codable { var floor: Int; var ceiling: Int }
        struct DeltaArgs: Codable { var delta: Int }
        func prop(_ s: String) throws -> SectorProperty {
            guard let p = SectorProperty(rawValue: s) ?? SectorProperty.allCases.first(where: { "\($0)" == s }) else {
                throw BridgeError.message("Unknown sector property \(s)")
            }
            return p
        }
        r.on("sector.join") { (a: JoinArgs, _) in session.joinSelectedSectors(merge: a.merge); return Nothing() }
        r.on("sector.gradient") { (a: PropArgs, _) in session.sectorGradient(try prop(a.property)); return Nothing() }
        r.on("sector.step") { (a: PropArgs, _) in session.sectorStep(try prop(a.property), by: a.by ?? 8); return Nothing() }
        r.on("sector.heights") { (a: HeightArgs, _) in session.adjustSectorHeights(floor: a.floor, ceiling: a.ceiling); return Nothing() }
        r.on("sector.light") { (a: DeltaArgs, _) in session.adjustLight(a.delta); return Nothing() }

        // MARK: Things
        struct InsertArgs: Codable { var x: Double; var y: Double; var type: Int; var angle: Int? }
        struct DupArgs: Codable { var offset: Double }
        r.on("thing.insert") { (a: InsertArgs, _) in session.insertThing(at: Vec2(a.x, a.y), type: a.type, angle: a.angle ?? 90); return Nothing() }
        r.on("thing.duplicate") { (a: DupArgs, _) in session.duplicateSelection(offset: a.offset); return Nothing() }
        r.on("thing.rotate") { (a: DeltaArgs, _) in session.rotateThings(a.delta); return Nothing() }

        // MARK: Doors
        struct LineArgs: Codable { var line: Int }
        r.on("door.build") { (a: DoorStyleDTO, _) in session.buildDoors(style: a.style); return Nothing() }
        r.on("door.linkSwitch") { (a: LineArgs, _) in session.linkDoorSwitch(a.line); return Nothing() }
        r.on("door.cancelSwitch") { (_: NoArgs, _) in session.cancelDoorSwitch(); return Nothing() }

        // MARK: Clipboard & prefabs (fragments are BSPCore's Codable MapFragment)
        struct PasteArgs: Codable { var fragment: MapFragment; var x: Double; var y: Double; var grid: Double? }
        r.on("clip.copy") { (_: NoArgs, _) in session.selectionFragment() }
        r.on("clip.cut") { (_: NoArgs, _) -> MapFragment? in
            let f = session.selectionFragment()
            if f != nil { session.deleteSelection() }
            return f
        }
        r.on("clip.paste") { (a: PasteArgs, _) in
            session.place(a.fragment, offset: session.placementOffset(for: a.fragment, at: Vec2(a.x, a.y), grid: a.grid))
            return Nothing()
        }
        r.on("prefab.list") { (_: NoArgs, _) in Prefabs.builtIn }
        // BSP-1: placement R/M (MapFragment.rotate90/mirror), and saveSelectionAsPrefab's
        // "store centred on the origin, on a 64 grid so it re-snaps cleanly".
        struct TransformArgs: Codable { var fragment: MapFragment; var op: String }
        r.on("prefab.transform") { (a: TransformArgs, _) -> MapFragment in
            var f = a.fragment
            switch a.op {
            case "rotate": f.rotate90()
            case "mirror": f.mirror()
            case "center":
                let c = f.bounds.center
                let dx = -(c.x / 64).rounded() * 64, dy = -(c.y / 64).rounded() * 64
                for i in f.vertices.indices { f.vertices[i].x += dx; f.vertices[i].y += dy }
                for i in f.things.indices { f.things[i].x += dx; f.things[i].y += dy }
            default: throw BridgeError.message("Unknown transform \(a.op)")
            }
            return f
        }

        // MARK: Find & replace
        r.on("search.find") { (a: QueryDTO, _) in session.find(try a.query(session)) }
        r.on("search.replace") { (a: QueryDTO, _) in session.replace(try a.query(session), with: a.replacement ?? "") }

        // MARK: Checks (run in the background worker's copy of the session)
        r.on("check.run") { (_: NoArgs, _) in session.check().map(IssueDTO.init) }
        r.on("check.renderLimits") { (_: NoArgs, _) in
            MapChecker.renderLimitIssues(RenderLimits.estimate(session.map)).map(IssueDTO.init)
        }

        // MARK: Resources & game config
        r.on("res.catalog") { (_: NoArgs, _) in Catalog(session) }
        struct PictureArgs: Codable { var kind: String; var name: String; var indexed: Bool? }
        struct PictureResult: Encodable { var width, height, leftOffset, topOffset: Int; var pixels: BlobRef }
        r.on("res.picture") { (a: PictureArgs, ctx) -> PictureResult? in
            let res = session.resources
            let pic: Picture?
            switch a.kind {
            case "texture": pic = res.texture(a.name)
            case "flat": pic = res.flat(a.name) ?? res.texture(a.name)
            case "sprite": pic = res.sprite(a.name)
            default: pic = nil
            }
            guard let pic, pic.width > 0, pic.height > 0 else { return nil }
            let bytes: [UInt8]
            if a.indexed == true {
                // Two bytes per pixel: palette index, coverage (255 = opaque).
                var b = [UInt8](repeating: 0, count: pic.width * pic.height * 2)
                for i in 0..<(pic.width * pic.height) where pic.indices[i] >= 0 {
                    b[i * 2] = UInt8(pic.indices[i]); b[i * 2 + 1] = 255
                }
                bytes = b
            } else {
                bytes = pic.rgba
            }
            return PictureResult(width: pic.width, height: pic.height, leftOffset: pic.leftOffset, topOffset: pic.topOffset,
                                 pixels: ctx.output(bytes))
        }
        r.on("res.colormap") { (_: NoArgs, ctx) in ctx.output(SceneBuilder.colormapRGBA(session.resources)) }

        // MARK: 3D
        struct SceneResult: Encodable {
            var batches: [SceneBatch]; var sprites: [SceneSprite]; var skyKey: String
            var vertices: BlobRef; var surfaceCount: Int
        }
        r.on("scene.build") { (_: NoArgs, ctx) in
            let mesh = SceneBuilder.build(map: session.map, resources: session.resources)
            let bytes = mesh.vertices.withUnsafeBufferPointer { [UInt8](UnsafeRawBufferPointer($0)) }
            return SceneResult(batches: mesh.batches, sprites: mesh.sprites, skyKey: mesh.skyKey,
                               vertices: ctx.output(bytes),
                               surfaceCount: 1 + session.map.sectors.count * 2 + session.map.linedefs.count * 6)
        }
        struct WalkArgs: Codable { var x: Double; var y: Double; var dx: Double; var dy: Double; var feet: Double; var collide: Bool }
        struct WalkResult: Encodable { var x: Double; var y: Double; var floor: Double?; var ceiling: Double? }
        r.on("scene.walk") { (a: WalkArgs, _) -> WalkResult in
            let collider = Walk.collider()
            let p = a.collide ? collider.move(from: Vec2(a.x, a.y), by: Vec2(a.dx, a.dy), feet: a.feet) : Vec2(a.x + a.dx, a.y + a.dy)
            let sec = session.map.sector(at: p).flatMap { $0 < session.map.sectors.count ? session.map.sectors[$0] : nil }
            return WalkResult(x: p.x, y: p.y, floor: sec.map { Double($0.floorHeight) }, ceiling: sec.map { Double($0.ceilingHeight) })
        }
        struct PickArgs: Codable { var ox, oy, oz, dx, dy, dz: Double }
        struct PickResult: Encodable { var surface: SurfaceDTO; var x, y, z, distance: Double }
        r.on("scene.pick") { (a: PickArgs, _) -> PickResult? in
            guard let h = session.map.pickSurface(origin: (a.ox, a.oy, a.oz), direction: (a.dx, a.dy, a.dz)) else { return nil }
            return PickResult(surface: SurfaceDTO(h.surface), x: h.point.x, y: h.point.y, z: h.point.z, distance: h.distance)
        }
        struct TextureArgs: Codable { var surfaces: [SurfaceDTO]; var name: String }
        r.on("surface.setTexture") { (a: TextureArgs, _) in
            let refs = a.surfaces.compactMap(\.surface)
            session.edit("Paint \(a.name)") { m in for s in refs { m.setTexture(a.name, on: s) } }
            return Nothing()
        }
        r.on("surface.texture") { (a: SurfaceDTO, _) in a.surface.flatMap { session.map.texture(of: $0) } }
        r.on("surface.align") { (a: SurfaceDTO, _) in
            guard let s = a.surface else { return Nothing() }
            let res = session.resources
            session.edit("Auto Align") { m in
                _ = m.autoAlign(from: s, textureWidth: { res.textureDefs[$0.uppercased()]?.width },
                                textureHeight: { res.textureDefs[$0.uppercased()]?.height })
            }
            return Nothing()
        }
    }
}

/// The walk collider is rebuilt only when the map changes.
enum Walk {
    nonisolated(unsafe) static var cached: (rev: Int, collider: WalkCollider)?
    static func collider() -> WalkCollider {
        if let c = cached, c.rev == session.revision { return c.collider }
        let c = WalkCollider(map: session.map)
        cached = (session.revision, c)
        return c
    }
}

/// Lists for pickers and the inspector: resources from the loaded WADs, plus BSPCore's game config.
struct Catalog: Encodable {
    struct ThingItem: Encodable { var type: Int; var name: String; var category: String; var radius: Int; var sprite: String?; var doom2Only: Bool }
    struct Special: Encodable { var id: Int; var trigger: String; var name: String; var category: String; var usesTag: Bool }
    struct Named: Encodable { var id: Int; var name: String }
    struct Flag: Encodable { var bit: Int; var name: String; var short: String }
    struct TextureSize: Encodable { var name: String; var width: Int; var height: Int }

    var textures: [TextureSize]
    var flats: [String]
    var palette: [Int]
    var things: [ThingItem]
    var thingCategories: [String]
    var specials: [Special]
    var sectorTypes: [Named]
    var lineFlags: [Flag]
    var thingFlags: [Flag]
    var sectorProperties: [String]
    var searchKinds: [String]

    init(_ s: Session) {
        let res = s.resources
        textures = res.textureNames.compactMap { n in res.textureDefs[n].map { TextureSize(name: n, width: $0.width, height: $0.height) } }
        flats = res.flatNames
        palette = res.palette.flatMap { [Int($0.0), Int($0.1), Int($0.2)] }
        things = GameConfig.things.map { ThingItem(type: $0.type, name: $0.name, category: $0.category.rawValue, radius: $0.radius, sprite: $0.sprite, doom2Only: $0.doom2Only) }
        thingCategories = ThingCategory.allCases.map(\.rawValue)
        specials = GameConfig.lineSpecials.map { Special(id: $0.id, trigger: $0.trigger, name: $0.name, category: $0.category, usesTag: $0.usesTag) }
        sectorTypes = GameConfig.sectorTypes.map { Named(id: $0.id, name: $0.name) }
        lineFlags = LinedefFlags.all.map { Flag(bit: $0.0.rawValue, name: $0.1, short: $0.2) }
        thingFlags = ThingFlags.all.map { Flag(bit: $0.0.rawValue, name: $0.1, short: $0.2) }
        sectorProperties = SectorProperty.allCases.map(\.rawValue)
        searchKinds = MapSearch.Kind.allCases.map(\.rawValue)
    }
}
