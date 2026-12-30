import AppKit

func fail(_ message: String) -> Never {
  FileHandle.standardError.write(Data((message + "\n").utf8))
  exit(1)
}

// Compare premultiplied sRGB so invisible RGB and alpha rounding do not
// invalidate a correct conversion between PNG and ICNS representations.
func pixels(_ url: URL, _ side: Int) -> [UInt8] {
  guard let data = try? Data(contentsOf: url),
        let image = NSBitmapImageRep(data: data)?.cgImage,
        image.width == side, image.height == side,
        let space = CGColorSpace(name: CGColorSpace.sRGB),
        let context = CGContext(data: nil, width: side, height: side,
          bitsPerComponent: 8, bytesPerRow: side * 4, space: space,
          bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else {
    fail("Invalid icon or dimensions: \(url.path)")
  }
  let rect = CGRect(x: 0, y: 0, width: CGFloat(side), height: CGFloat(side))
  context.clear(rect)
  context.draw(image, in: rect)
  guard let buffer = context.data else { fail("Cannot render \(url.path)") }
  return Array(UnsafeRawBufferPointer(start: buffer, count: side * side * 4))
}

guard CommandLine.arguments.count == 3 else { fail("Expected source and decoded iconsets") }
let source = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
let decoded = URL(fileURLWithPath: CommandLine.arguments[2], isDirectory: true)
for size in [16, 32] {
  for scale in [1, 2] {
    let suffix = scale == 2 ? "@2x" : ""
    let file = "icon_\(size)x\(size)\(suffix).png"
    let expected = pixels(source.appendingPathComponent(file), size * scale)
    let actual = pixels(decoded.appendingPathComponent(file), size * scale)
    var error = 0
    for (a, b) in zip(expected, actual) {
      error += abs(Int(a) - Int(b))
    }
    guard error <= expected.count * 8 else { fail("ICNS pixel mismatch: \(file)") }
    print("Verified Finder icon: \(file)")
  }
}
