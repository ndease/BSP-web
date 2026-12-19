import Foundation
import BSPSession

// The WebAssembly ABI. JavaScript (web/src/core/wasm.ts) drives it like this:
//
//   1. For binary inputs (WAD bytes), `bsp_alloc` + write + `bsp_stage(ptr, len)` → blob id.
//   2. `bsp_call(name, args)` with UTF-8 JSON args. Returns 0 on success, 1 on error.
//   3. Read the JSON reply from `bsp_result_ptr/len`, and any binary outputs the reply refers
//      to (`{"blob": n}`) from `bsp_blob_ptr/len(n)`.
//
// Everything else — command names, argument shapes — is JSON and lives in Commands.swift.
// Adding a command never changes this file.

nonisolated(unsafe) var session = Session()
nonisolated(unsafe) var staged: [Data] = []
nonisolated(unsafe) var resultBuffer: UnsafeMutableRawBufferPointer?
nonisolated(unsafe) var blobBuffers: [UnsafeMutableRawBufferPointer] = []

private func copyOut(_ bytes: some Collection<UInt8>) -> UnsafeMutableRawBufferPointer {
    let buf = UnsafeMutableRawBufferPointer.allocate(byteCount: max(1, bytes.count), alignment: 16)
    _ = buf.initializeMemory(as: UInt8.self, from: bytes)
    return buf
}

private func clearOutputs() {
    resultBuffer?.deallocate()
    resultBuffer = nil
    for b in blobBuffers { b.deallocate() }
    blobBuffers = []
}

@_expose(wasm, "bsp_alloc") @_cdecl("bsp_alloc")
public func bsp_alloc(_ size: Int32) -> UnsafeMutableRawPointer {
    UnsafeMutableRawPointer.allocate(byteCount: max(1, Int(size)), alignment: 16)
}

@_expose(wasm, "bsp_free") @_cdecl("bsp_free")
public func bsp_free(_ ptr: UnsafeMutableRawPointer) {
    ptr.deallocate()
}

/// Copies bytes in as an input blob for the next call; returns its id.
@_expose(wasm, "bsp_stage") @_cdecl("bsp_stage")
public func bsp_stage(_ ptr: UnsafeRawPointer, _ len: Int32) -> Int32 {
    staged.append(Data(bytes: ptr, count: Int(len)))
    return Int32(staged.count - 1)
}

@_expose(wasm, "bsp_call") @_cdecl("bsp_call")
public func bsp_call(_ namePtr: UnsafeRawPointer, _ nameLen: Int32, _ argsPtr: UnsafeRawPointer, _ argsLen: Int32) -> Int32 {
    clearOutputs()
    let name = String(decoding: UnsafeRawBufferPointer(start: namePtr, count: Int(nameLen)), as: UTF8.self)
    let args = Data(bytes: argsPtr, count: Int(argsLen))
    var ctx = CallContext(inputs: staged)
    staged = []
    let (reply, ok) = Router.dispatch(name, args: args, context: &ctx)
    resultBuffer = copyOut(reply)
    blobBuffers = ctx.outputs.map { copyOut($0) }
    return ok ? 0 : 1
}

@_expose(wasm, "bsp_result_ptr") @_cdecl("bsp_result_ptr")
public func bsp_result_ptr() -> UnsafeMutableRawPointer? { resultBuffer?.baseAddress }

@_expose(wasm, "bsp_result_len") @_cdecl("bsp_result_len")
public func bsp_result_len() -> Int32 { Int32(resultBuffer?.count ?? 0) }

@_expose(wasm, "bsp_blob_ptr") @_cdecl("bsp_blob_ptr")
public func bsp_blob_ptr(_ i: Int32) -> UnsafeMutableRawPointer? {
    Int(i) < blobBuffers.count ? blobBuffers[Int(i)].baseAddress : nil
}

@_expose(wasm, "bsp_blob_len") @_cdecl("bsp_blob_len")
public func bsp_blob_len(_ i: Int32) -> Int32 {
    Int(i) < blobBuffers.count ? Int32(blobBuffers[Int(i)].count) : 0
}
