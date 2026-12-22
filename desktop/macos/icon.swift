import AppKit

let source = URL(fileURLWithPath: "brand/pengtou.svg")
guard let mark = NSImage(contentsOf: source) else { fatalError("Invalid logo") }
let width: CGFloat = 712
let height = width * mark.size.height / mark.size.width
let frame = NSRect(x: (1024 - width) / 2, y: (1024 - height) / 2, width: width, height: height)
for base in [16, 32, 128, 256, 512] {
  for density in [1, 2] {
    let size = base * density
    let image = NSBitmapImageRep(
      bitmapDataPlanes: nil, pixelsWide: size, pixelsHigh: size, bitsPerSample: 8,
      samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB,
      bytesPerRow: 0, bitsPerPixel: 0)!
    NSGraphicsContext.saveGraphicsState()
    let ctx = NSGraphicsContext(bitmapImageRep: image)!
    NSGraphicsContext.current = ctx
    let scale = CGFloat(size) / 1024
    ctx.cgContext.scaleBy(x: scale, y: scale)
    let shape = NSBezierPath(
      roundedRect: NSRect(x: 97, y: 97, width: 830, height: 830), xRadius: 184, yRadius: 184)
    NSColor.white.setFill()
    shape.fill()
    NSGradient(starting: .white, ending: NSColor(srgbRed: 0.84, green: 0.97, blue: 0.94, alpha: 1))?
      .draw(in: shape, angle: -85)
    mark.draw(in: frame)
    NSGraphicsContext.restoreGraphicsState()
    let filename = "icon_\(base)x\(base)" + (density == 2 ? "@2x" : "") + ".png"
    try image.representation(using: .png, properties: [:])!.write(
      to: URL(fileURLWithPath: CommandLine.arguments[1]).appendingPathComponent(filename))
  }
}
