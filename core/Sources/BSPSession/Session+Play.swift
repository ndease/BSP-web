import Foundation
import BSPCore

// MARK: - Test play (BSP-1: EditorDocument.testPlay / warpArguments / offerRenameBeforePlay)

/// Which IWAD a test run uses.
public enum PlayIWAD: String, Codable, Sendable {
    /// The document itself is an IWAD (for example DOOM2.WAD opened to edit MAP01).
    case document
    /// The IWAD the user set for resources.
    case iwad
    /// Neither: the bundled Freedoom: Phase 2.
    case freedoom2
}

public struct PlayPlan: Sendable {
    /// The PWAD to load with `-file`: the document with fresh nodes, or for an IWAD document
    /// just its modified maps.
    public var wad: Data
    public var map: String
    public var iwad: PlayIWAD
    public var iwadName: String
    /// Engine arguments, IWAD and file paths left to the caller.
    public var args: [String]
}

public enum PlayError: Error, CustomStringConvertible {
    /// The game can't start a map with this name. `suggestion` is a free name it can.
    case unplayableName(map: String, iwadName: String, game: MapNaming, suggestion: String?)
    case cameraOutside

    public var description: String {
        switch self {
        case let .unplayableName(map, iwadName, game, suggestion):
            return "\(iwadName) is a \(game.gameName) game, which only plays maps named \(game.range), so it can't start \(map)."
                + (suggestion.map { " Rename it (for example to \($0)) to play it." } ?? " Every map name it plays is already used in this WAD.")
        case .cameraOutside:
            return "The 3D camera is outside the map — move it into a room first"
        }
    }
}

extension Session {
    /// The IWAD a test run would use, and the naming rules that come with it.
    public var playIWAD: (kind: PlayIWAD, name: String, game: MapNaming) {
        if wad.kind == .iwad { return (.document, fileName, gameNaming ?? .maps) }
        if iwad != nil, let name = iwadName { return (.iwad, name, gameNaming ?? .maps) }
        return (.freedoom2, "Freedoom: Phase 2", .maps)
    }

    /// The first free map name the play IWAD's game can start, for renaming before a run.
    public var suggestedPlayName: String? {
        MapNaming.firstFree(game: playIWAD.game, used: Set(maps.map(\.name)).union([map.name]))
    }

    /// Prepares a test run of the current map. With `camera`, player 1 starts there instead
    /// (in the test copy only).
    public func playPlan(camera: (position: Vec2, yaw: Double)?) throws -> PlayPlan {
        let source = playIWAD
        let n = map.name
        guard MapNaming.isPlayable(n, game: source.game) else {
            throw PlayError.unplayableName(map: n, iwadName: source.name, game: source.game, suggestion: suggestedPlayName)
        }
        if let c = camera, map.sector(at: c.position) == nil { throw PlayError.cameraOutside }
        var out = preparedWad(playerStart: camera)
        if out.kind == .iwad { out.kind = .pwad }
        var args = ["-skill", "4"]
        if n.hasPrefix("MAP"), let num = Int(n.dropFirst(3)) {
            args += ["-warp", "\(num)"]
        } else {
            let c = Array(n)   // ExMy, already checked by isPlayable
            args += ["-warp", String(c[1]), String(c[3])]
        }
        status = "Playing \(n)\(camera == nil ? "" : " from the 3D camera")"
        return PlayPlan(wad: out.serialized(), map: n, iwad: source.kind, iwadName: source.name, args: args)
    }
}
