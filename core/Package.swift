// swift-tools-version:6.0
import PackageDescription

// BSP-web's Swift side. BSPCore comes straight from the BSP-1 submodule, so every core feature
// added to BSP-1 is compiled into the web build unchanged.
//
//   BSPSession  Platform-neutral editing session (undo, selection, commands). Depends only on
//               BSPCore and builds on macOS too, so it is unit-tested natively.
//   BSPWeb      The WebAssembly module: exports a tiny C ABI and routes JSON commands to the
//               session. Build with `npm run build:core` (see scripts/build-core.sh).
let package = Package(
    name: "BSPWebCore",
    platforms: [.macOS(.v14)],
    products: [
        .library(name: "BSPSession", targets: ["BSPSession"]),
    ],
    dependencies: [
        .package(path: "../BSP-1"),
    ],
    targets: [
        .target(
            name: "BSPSession",
            dependencies: [.product(name: "BSPCore", package: "BSP-1")]
        ),
        .executableTarget(
            name: "BSPWeb",
            dependencies: ["BSPSession", .product(name: "BSPCore", package: "BSP-1")],
            linkerSettings: [
                // A "reactor" module: no main loop; JavaScript calls exported functions.
                .unsafeFlags(["-Xclang-linker", "-mexec-model=reactor"], .when(platforms: [.wasi])),
            ]
        ),
        .testTarget(
            name: "BSPSessionTests",
            dependencies: ["BSPSession", .product(name: "BSPCore", package: "BSP-1")]
        ),
    ],
    swiftLanguageModes: [.v5]
)
