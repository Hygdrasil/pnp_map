import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isConvexQuad, outputSize, rectangleRatio, squareToQuad } from '../../static/js/scan_math.js';

/** Photograph a sheet of the given size with a tilted pinhole camera. */
function photograph(width, height, tiltX, tiltY) {
    const photo = { width: 4000, height: 3000 };
    const focal = 3000;
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => {
        const x = sx * width / 2;
        const y = sy * height / 2;
        const turnedX = x * Math.cos(tiltY);
        const turnedZ = x * Math.sin(tiltY);
        const turnedY = y * Math.cos(tiltX) - turnedZ * Math.sin(tiltX);
        const depth = y * Math.sin(tiltX) + turnedZ * Math.cos(tiltX) + 2.5 * Math.max(width, height);
        return { x: focal * turnedX / depth + photo.width / 2, y: focal * turnedY / depth + photo.height / 2 };
    });
    return { corners, ...photo };
}

test('the proportions of a photographed map are recovered', () => {
    for (const [tiltX, tiltY] of [[0, 0], [0.5, 0], [0, 0.5], [0.5, 0.35], [-0.4, 0.25]]) {
        const { corners, width, height } = photograph(3, 2, tiltX, tiltY);
        const ratio = rectangleRatio(corners, width, height);
        assert.ok(Math.abs(ratio - 1.5) < 0.02, `tilt ${tiltX}/${tiltY} gave ${ratio}`);
    }
});

test('the unit square is mapped onto the marked corners', () => {
    const { corners } = photograph(3, 2, 0.5, 0.35);
    const map = squareToQuad(corners);
    [[0, 0], [1, 0], [1, 1], [0, 1]].forEach(([u, v], index) => {
        const point = map(u, v);
        assert.ok(Math.hypot(point.x - corners[index].x, point.y - corners[index].y) < 1e-6);
    });
});

test('the map size is limited', () => {
    const { corners, width, height } = photograph(3, 2, 0.3, 0);
    const size = outputSize(corners, width, height, 600);
    assert.equal(size.width, 600);
    assert.ok(Math.abs(size.height - 400) <= 5);
});

test('crossed or swapped corners are refused', () => {
    const [a, b, c, d] = photograph(3, 2, 0, 0).corners;
    assert.ok(isConvexQuad([a, b, c, d]));
    assert.ok(!isConvexQuad([a, c, b, d]));
    assert.ok(!isConvexQuad([b, a, d, c]));
});
