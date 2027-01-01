import type { Point } from './types.js';

/** Corners in the order top left, top right, bottom right, bottom left. */
export type Quad = [Point, Point, Point, Point];

/** Focal length of a usual phone camera, as a fraction of the longer photo side. */
const TYPICAL_FOCAL_LENGTH = 0.75;

/** Whether the corners form a convex quadrilateral in the expected order. */
export function isConvexQuad(quad: Quad): boolean {
    return quad.every((corner, index) => {
        const next = quad[(index + 1) % 4]!;
        const after = quad[(index + 2) % 4]!;
        return (next.x - corner.x) * (after.y - next.y) - (next.y - corner.y) * (after.x - next.x) > 0;
    });
}

type Vector = [number, number, number];

const cross = (a: Vector, b: Vector): Vector =>
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: Vector, b: Vector): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/**
 * Width divided by height of the photographed rectangle, corrected for the
 * perspective (Zhang and He, "Whiteboard scanning and image enhancement").
 */
export function rectangleRatio(quad: Quad, photoWidth: number, photoHeight: number): number {
    const [m1, m2, m4, m3] = quad.map((p): Vector => [p.x - photoWidth / 2, p.y - photoHeight / 2, 1]) as
        [Vector, Vector, Vector, Vector];
    const k2 = dot(cross(m1, m4), m3) / dot(cross(m2, m4), m3);
    const k3 = dot(cross(m1, m4), m2) / dot(cross(m3, m4), m2);
    const n2: Vector = [k2 * m2[0] - m1[0], k2 * m2[1] - m1[1], k2 - 1];
    const n3: Vector = [k3 * m3[0] - m1[0], k3 * m3[1] - m1[1], k3 - 1];

    // The photo only tells the focal length if it is tilted in both directions.
    const longSide = Math.max(photoWidth, photoHeight);
    let focalSquared = (TYPICAL_FOCAL_LENGTH * longSide) ** 2;
    if (Math.abs(n2[2]) > 0.02 && Math.abs(n3[2]) > 0.02) {
        const estimate = -(n2[0] * n3[0] + n2[1] * n3[1]) / (n2[2] * n3[2]);
        if (estimate > (0.4 * longSide) ** 2 && estimate < (3 * longSide) ** 2) focalSquared = estimate;
    }
    const length = (n: Vector): number => Math.sqrt((n[0] ** 2 + n[1] ** 2) / focalSquared + n[2] ** 2);
    return length(n2) / length(n3);
}

/** Size of the straightened map, keeping about the resolution of the photo. */
export function outputSize(
    quad: Quad, photoWidth: number, photoHeight: number, maxSide: number,
): { width: number; height: number } {
    const side = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);
    const ratio = rectangleRatio(quad, photoWidth, photoHeight);
    let width = Math.max(side(quad[0], quad[1]), side(quad[3], quad[2]));
    let height = width / ratio;
    const scale = Math.min(1, maxSide / Math.max(width, height));
    width = Math.max(1, Math.round(width * scale));
    height = Math.max(1, Math.round(height * scale));
    return { width, height };
}

/** Maps the unit square onto the quadrilateral (Heckbert's projective mapping). */
export function squareToQuad([p0, p1, p2, p3]: Quad): (u: number, v: number) => Point {
    const dx1 = p1.x - p2.x;
    const dy1 = p1.y - p2.y;
    const dx2 = p3.x - p2.x;
    const dy2 = p3.y - p2.y;
    const sx = p0.x - p1.x + p2.x - p3.x;
    const sy = p0.y - p1.y + p2.y - p3.y;
    const det = dx1 * dy2 - dx2 * dy1;
    const g = (sx * dy2 - dx2 * sy) / det;
    const h = (dx1 * sy - sx * dy1) / det;
    const a = p1.x - p0.x + g * p1.x;
    const b = p3.x - p0.x + h * p3.x;
    const d = p1.y - p0.y + g * p1.y;
    const e = p3.y - p0.y + h * p3.y;
    return (u, v) => {
        const w = g * u + h * v + 1;
        return { x: (a * u + b * v + p0.x) / w, y: (d * u + e * v + p0.y) / w };
    };
}
