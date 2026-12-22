// Reads a single validated design via stdin. No model-supplied code, file names or URLs.
import AppKit

struct Design: Decodable {
    let color, paper, motif: String
    let accent, ratio, title: String?
    let lines: [String]?
    let centered: Bool?
}

func rgb(_ hex: String) -> NSColor {
    let v = Int(hex.dropFirst(), radix: 16) ?? 0
    return NSColor(srgbRed: CGFloat(v >> 16) / 255, green: CGFloat((v >> 8) & 255) / 255,
                   blue: CGFloat(v & 255) / 255, alpha: 1)
}
func blend(_ a: NSColor, _ b: NSColor, _ portion: CGFloat) -> NSColor {
    a.blended(withFraction: portion, of: b) ?? a
}
func disk(_ x: CGFloat, _ y: CGFloat, _ r: CGFloat, _ c: NSColor) {
    c.setFill()
    NSBezierPath(ovalIn: NSRect(x: x-r, y: y-r, width: r*2, height: r*2)).fill()
}
func stroke(_ p: NSBezierPath, _ c: NSColor, _ w: CGFloat) {
    c.setStroke()
    p.lineWidth = w
    p.lineCapStyle = .round
    p.stroke()
}
func local(_ x: CGFloat, _ y: CGFloat, _ angle: CGFloat, _ factor: CGFloat, _ draw: () -> Void) {
    NSGraphicsContext.saveGraphicsState()
    let t = NSAffineTransform()
    t.translateX(by: x, yBy: y)
    t.rotate(byDegrees: angle)
    t.scale(by: factor)
    t.concat()
    draw()
    NSGraphicsContext.restoreGraphicsState()
}
typealias P = NSPoint
func leaf(_ color: NSColor, _ vein: NSColor) {
    let p = NSBezierPath()
    p.move(to: .zero)
    p.curve(to: P(x: 0, y: -98), controlPoint1: P(x: -41, y: -45), controlPoint2: P(x: -8, y: -87))
    p.curve(to: .zero, controlPoint1: P(x: 30, y: -73), controlPoint2: P(x: 30, y: -13))
    color.setFill()
    p.fill()
    let v = NSBezierPath()
    v.move(to: .zero)
    v.curve(to: P(x: 0, y: -74), controlPoint1: P(x: 6, y: -30), controlPoint2: P(x: -5, y: -44))
    stroke(v, vein, 1.65)
}
func branch(_ ink: NSColor, _ pale: NSColor, _ paper: NSColor) {
    let stem = NSBezierPath()
    stem.move(to: .zero)
    stem.curve(to: P(x: 0, y: -270), controlPoint1: P(x: 10, y: -90), controlPoint2: P(x: -8, y: -220))
    stroke(stem, ink, 4)
    for j in 0..<7 {
        let k = CGFloat(j)
        local(0, -48-k*33, j == 6 ? 5 : (j%2 == 0 ? -1 : 1)*(69-5*k), 1.23-0.115*k) {
            leaf(j%3 == 1 ? pale : ink, paper)
        }
    }
}
func book(_ ink: NSColor, _ paper: NSColor, _ accent: NSColor) {
    for side: CGFloat in [-1, 1] {
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current?.cgContext.scaleBy(x: side, y: 1)
        for i in 0...6 {
            let k = CGFloat(i)
            let p = NSBezierPath()
            let w: CGFloat = 252 - k*11
            let bottom: CGFloat = 182 - k*23
            p.move(to: P(x: 0, y: 114))
            p.curve(to: P(x: w, y: bottom-124), controlPoint1: P(x: 67, y: 66-k*14),
                    controlPoint2: P(x: w-70, y: bottom-116))
            p.line(to: P(x: w+18, y: bottom))
            p.curve(to: P(x: 0, y: 221), controlPoint1: P(x: w-40, y: bottom+9),
                    controlPoint2: P(x: 73, y: 213-k*16))
            p.close()
            (i == 0 ? ink : blend(paper, ink, CGFloat(6-i)*0.055)).setFill()
            p.fill()
            stroke(p, ink, i == 0 ? 7 : 2.5)
        }
        NSGraphicsContext.restoreGraphicsState()
    }
    let tab = NSBezierPath()
    tab.move(to: P(x: -96, y: 126))
    for pt in [P(x:-128,y:231), P(x:-105,y:221), P(x:-89,y:241), P(x:-65,y:138)] {
        tab.line(to: pt)
    }
    accent.setFill()
    tab.fill()
}
func art(_ motif: String, _ ink: NSColor, _ paper: NSColor, _ accent: NSColor) {
    let pale = blend(ink, paper, 0.4)
    disk(0, 0, 256, blend(ink, paper, 0.89))
    disk(137,-154, 64, accent)
    switch motif {
    case "book", "botanical":
        local(-10, 92, -40, 0.83) { branch(pale, ink, paper) }
        local(0, 100, 24, 1.06) { branch(ink, pale, paper) }
        local(-14, 78, -11, 0.97) { branch(ink, pale, paper) }
        if motif == "book" { book(ink, paper, accent) }
        else { disk(0,141,99,ink); disk(0,141,58,accent) }
    case "landscape":
        NSGraphicsContext.saveGraphicsState()
        NSBezierPath(ovalIn: NSRect(x:-256,y:-256,width:512,height:512)).addClip()
        for n in 0...3 {
            let y = CGFloat(n)*66-30
            let hill = NSBezierPath()
            hill.move(to:P(x:-260,y:y))
            hill.curve(to:P(x:260,y:y-20), controlPoint1:P(x:-80,y:y+(n%2 == 0 ? -260:220)),
                       controlPoint2:P(x:120,y:y+(n%2 == 0 ? 210:-230)))
            hill.line(to:P(x:260,y:260))
            hill.line(to:P(x:-260,y:260))
            blend(ink,paper,0.6-CGFloat(n)*0.2).setFill()
            hill.fill()
        }
        NSGraphicsContext.restoreGraphicsState()
    case "music":
        disk(-25, 32, 206, ink)
        for i in 0...14 {
            let r = CGFloat(86+i*7)
            stroke(NSBezierPath(ovalIn: NSRect(x:-25-r,y:32-r,width:2*r,height:2*r)),pale,1.5)
        }
        disk(-25, 32, 70, accent)
        disk(-25, 32, 12, paper)
    default:
        for i in 0..<24 {
            local(0, 0, CGFloat(i)*15, 2.42) { leaf(i%3 == 0 ? pale : ink, paper) }
        }
        disk(0, 0, 60, accent)
    }
    for (x,y,r) in [(-214,-110,9),(-169,-201,5),(223,28,8),(-247,9,4),(231,-40,4)] {
        disk(CGFloat(x),CGFloat(y),CGFloat(r),accent)
    }
}

func label(_ value: String, _ rect: NSRect, _ size: CGFloat, _ ink: NSColor,
           bold: Bool, center: Bool) {
    let text = value as NSString
    var pt = size
    while pt >= 12 {
        let font = NSFont(name: bold ? "Songti SC Bold" : "PingFang SC Regular", size: pt)
                    ?? NSFont.systemFont(ofSize: pt, weight: bold ? .semibold : .regular)
        let attrs: [NSAttributedString.Key:Any] = [.font: font, .foregroundColor: ink,
                                                    .kern: bold ? pt*0.045 : 0]
        let s = text.size(withAttributes: attrs)
        if s.width <= rect.width && s.height <= rect.height {
            text.draw(at:P(x: center ? rect.midX-s.width/2 : rect.minX, y:rect.midY-s.height/2), withAttributes:attrs)
            return
        }
        pt -= 1
    }
    exit(3)
}
let design = try JSONDecoder().decode(Design.self, from: FileHandle.standardInput.readDataToEndOfFile())
let dimensions = ["3:4":(1440,1920),"4:5":(1440,1800),"9:16":(1080,1920),
                  "1:1":(1600,1600),"16:9":(1920,1080)]
let (width,height) = dimensions[design.ratio ?? ""] ?? (1280,1280)
let bitmap = NSBitmapImageRep(bitmapDataPlanes:nil,pixelsWide:width,pixelsHigh:height,
                              bitsPerSample:8,samplesPerPixel:4,hasAlpha:true,isPlanar:false,
                              colorSpaceName:.deviceRGB,bytesPerRow:0,bitsPerPixel:32)!
let ctx = NSGraphicsContext(bitmapImageRep:bitmap)!.cgContext
ctx.translateBy(x:0,y:CGFloat(height))
ctx.scaleBy(x:1,y:-1)
NSGraphicsContext.current = NSGraphicsContext(cgContext:ctx,flipped:true)
let paper = rgb(design.paper)
let ink = rgb(design.color)
let accent = rgb(design.accent ?? "#E49D44")
let w = CGFloat(width), h = CGFloat(height)
paper.setFill()
NSRect(x:0,y:0,width:w,height:h).fill()
let landscape = width > height
if let title = design.title, let lines = design.lines {
    let center = !landscape && design.centered == true
    let left = w*0.075, area = landscape ? w*0.455 : w*0.85
    label(title, NSRect(x:left,y:h*(landscape ? 0.15 : 0.047),width:area,height:h*0.159),
          w*0.124, ink, bold:true, center:center)
    let block = h*(landscape ? 0.41 : 0.215)
    let step = block / CGFloat(max(3,lines.count))
    let top = (landscape ? 0.57 : 0.832)*h - step*CGFloat(lines.count)/2
    for (i,line) in lines.enumerated() {
        label(line, NSRect(x:left,y:top+CGFloat(i)*step,width:area,height:step*0.94),
              (i == 0 ? 0.053 : 0.038)*min(w,h),ink,bold:i == 0,center:center)
    }
    let size = min(w*0.94,h*0.53)
    local(w*(landscape ? 0.76:0.5), h*(landscape ? 0.50:0.456),
          0, (landscape ? h*0.91 : size)/568) { art(design.motif,ink,paper,accent) }
} else {
    local(w/2,h/2,0,w/604) { art(design.motif,ink,paper,accent) }
}
ctx.flush()
guard let png = bitmap.representation(using:.png,properties:[:]) else { exit(2) }
FileHandle.standardOutput.write(png)
