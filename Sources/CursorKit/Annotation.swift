import CoreGraphics
import Foundation

/// How strokes drawn while zoomed in look.
public enum InkStyle: String, CaseIterable, Sendable {
    case marker
    case neon
    case highlighter
    case arrow
    case dashed

    public var title: String {
        switch self {
        case .marker: "马克笔"
        case .neon: "霓虹"
        case .highlighter: "荧光笔"
        case .arrow: "箭头"
        case .dashed: "流动虚线"
        }
    }
}

/// Marks placed with a shortcut on the line of text under the cursor.
public enum HighlightKind: String, CaseIterable, Sendable {
    case box
    case underline
    case fill
    case spotlight

    public var title: String {
        switch self {
        case .box: "框住这一行"
        case .underline: "给这一行划线"
        case .fill: "荧光笔涂这一行"
        case .spotlight: "聚光灯"
        }
    }
}

public enum TextLines {
    /// The line of text at `point`, built from text segments found on screen (same coordinates, y down): the
    /// segment under the point plus neighbours on the same row in the same size of type, so words the text
    /// recognizer split at a few spaces still make one line, while a narrower column next to it (line numbers,
    /// another pane) is left out. Nil when the point is not on a line of text.
    public static func line(at point: CGPoint, in segments: [CGRect]) -> CGRect? {
        // Segments the point is on or close to: pointing just below or between lines still counts, and so does
        // pointing a little past the end of a line. Of those, the nearest row wins.
        let near = segments.filter {
            point.y >= $0.minY - $0.height * 0.8 && point.y <= $0.maxY + $0.height * 0.8
                && horizontalGap(point, $0) <= $0.height * 4
        }
        guard let seed = near.min(by: { score(point, $0) < score(point, $1) }) else { return nil }
        var line = seed
        var rest = segments.filter {
            $0 != seed && verticalOverlap($0, seed) >= 0.5 * min($0.height, seed.height)
                && min($0.height, seed.height) >= 0.7 * max($0.height, seed.height)
        }
        var grew = true
        while grew {
            grew = false
            for index in rest.indices.reversed() {
                let r = rest[index]
                let gap = max(r.minX - line.maxX, line.minX - r.maxX, 0)
                if gap <= seed.height * 1.5 {
                    line = line.union(r)
                    rest.remove(at: index)
                    grew = true
                }
            }
        }
        return line
    }

    /// Prefers the row the point is inside of, then the segment closest to it horizontally.
    private static func score(_ p: CGPoint, _ r: CGRect) -> CGFloat {
        let vertical = max(r.minY - p.y, p.y - r.maxY, 0)
        return vertical * 1000 + horizontalGap(p, r)
    }

    private static func horizontalGap(_ p: CGPoint, _ r: CGRect) -> CGFloat {
        max(r.minX - p.x, p.x - r.maxX, 0)
    }

    private static func verticalOverlap(_ a: CGRect, _ b: CGRect) -> CGFloat {
        max(min(a.maxY, b.maxY) - max(a.minY, b.minY), 0)
    }
}

public enum ArrowHead {
    /// The two barb ends of an arrowhead at the last point of a stroke, pointing along its last `length` or so,
    /// so a little jitter at the end of the stroke does not swing the head around. Nil for a stroke that is
    /// still too short to have a direction.
    public static func barbs(for points: [CGPoint], length: CGFloat, angle: CGFloat = .pi / 6.5) -> (CGPoint, CGPoint)? {
        guard let tip = points.last, points.count >= 2 else { return nil }
        // Walk back from the tip until the stroke has covered about the head's length.
        var back = points[points.count - 2]
        for p in points.dropLast().reversed() {
            back = p
            if hypot(tip.x - p.x, tip.y - p.y) >= length { break }
        }
        let dx = tip.x - back.x, dy = tip.y - back.y
        let distance = hypot(dx, dy)
        guard distance >= length * 0.25 else { return nil }
        let heading = atan2(dy, dx)
        func barb(_ side: CGFloat) -> CGPoint {
            let a = heading + .pi + side * angle
            return CGPoint(x: tip.x + cos(a) * length, y: tip.y + sin(a) * length)
        }
        return (barb(1), barb(-1))
    }
}

/// Turns the raw mouse samples of a freehand stroke into an even, smooth line.
///
/// Mice (Bluetooth ones above all) report in bursts: a few samples close together, then a gap of 20 ms or so. Zoom
/// magnifies those gaps, and a curve drawn straight from the samples bends at every burst and runs flat in between.
public enum InkPath {
    /// - Parameter unit: Content points per screen point, so the smoothing looks the same at any zoom.
    /// - Returns: Closely spaced points along the line. It starts and ends exactly at the first and last sample, so
    ///   the ink never trails the pen.
    public static func smooth(_ samples: [CGPoint], unit: CGFloat) -> [CGPoint] {
        let knots = thinned(samples, spacing: 18 * unit)
        guard knots.count > 2 else { return knots }
        return blurred(curve(through: knots, spacing: 2 * unit), radius: 10)
    }

    /// Drops samples too close to the one before to give a reliable direction; always keeps the first and last.
    private static func thinned(_ samples: [CGPoint], spacing: CGFloat) -> [CGPoint] {
        guard samples.count > 2, let last = samples.last else { return samples }
        var kept = [samples[0]]
        for p in samples.dropFirst() where distance(p, kept[kept.count - 1]) >= spacing { kept.append(p) }
        if kept[kept.count - 1] != last {
            if kept.count > 1 { kept.removeLast() }
            kept.append(last)
        }
        return kept
    }

    /// Centripetal Catmull-Rom through `knots`: unlike the uniform kind it does not overshoot or loop when the
    /// distances between them differ a lot.
    private static func curve(through knots: [CGPoint], spacing: CGFloat) -> [CGPoint] {
        var result = [knots[0]]
        for i in 0..<(knots.count - 1) {
            let p1 = knots[i], p2 = knots[i + 1]
            // Past either end, mirror the neighbour.
            let p0 = i > 0 ? knots[i - 1] : CGPoint(x: 2 * p1.x - p2.x, y: 2 * p1.y - p2.y)
            let p3 = i + 2 < knots.count ? knots[i + 2] : CGPoint(x: 2 * p2.x - p1.x, y: 2 * p2.y - p1.y)
            let length = distance(p1, p2)
            guard length > 0 else { continue }
            let d1 = max(distance(p0, p1).squareRoot(), 1e-6)
            let d2 = length.squareRoot()
            let d3 = max(distance(p2, p3).squareRoot(), 1e-6)
            func tangents(_ a: CGFloat, _ b: CGFloat, _ c: CGFloat, _ d: CGFloat) -> (CGFloat, CGFloat) {
                (d2 * ((b - a) / d1 - (c - a) / (d1 + d2) + (c - b) / d2),
                 d2 * ((c - b) / d2 - (d - b) / (d2 + d3) + (d - c) / d3))
            }
            let (x1, x2) = tangents(p0.x, p1.x, p2.x, p3.x)
            let (y1, y2) = tangents(p0.y, p1.y, p2.y, p3.y)
            let steps = max(Int((length / spacing).rounded(.up)), 1)
            for step in 1..<steps {
                let t = CGFloat(step) / CGFloat(steps), t2 = t * t, t3 = t2 * t
                let h1 = 2 * t3 - 3 * t2 + 1, h2 = t3 - 2 * t2 + t, h3 = -2 * t3 + 3 * t2, h4 = t3 - t2
                result.append(CGPoint(x: h1 * p1.x + h2 * x1 + h3 * p2.x + h4 * x2,
                                      y: h1 * p1.y + h2 * y1 + h3 * p2.y + h4 * y2))
            }
            result.append(p2)
        }
        return result
    }

    /// Evens out hand and sensor jitter with a small bell-shaped average that narrows to nothing at the ends.
    private static func blurred(_ points: [CGPoint], radius: Int) -> [CGPoint] {
        points.indices.map { i in
            let reach = min(radius, i, points.count - 1 - i)
            guard reach > 0 else { return points[i] }
            var x: CGFloat = 0, y: CGFloat = 0, total: CGFloat = 0
            for offset in -reach...reach {
                let r = CGFloat(offset) / CGFloat(reach + 1)
                let weight = (1 - r * r) * (1 - r * r)
                x += points[i + offset].x * weight
                y += points[i + offset].y * weight
                total += weight
            }
            return CGPoint(x: x / total, y: y / total)
        }
    }

    private static func distance(_ a: CGPoint, _ b: CGPoint) -> CGFloat { hypot(a.x - b.x, a.y - b.y) }
}
