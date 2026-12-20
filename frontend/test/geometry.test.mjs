import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    clampTokenPosition,
    extendGridPath,
    gridCell,
    gridCellCenter,
    gridCoordinates,
    isPointInsideToken,
    normalizeArea,
    positionAlongPath,
    toAbsolutePosition,
    toRelativePosition,
} from '../../static/js/geometry.js';
import { parseClientUpdate, serializeJson } from '../../static/js/api.js';
import { activeTokenMoves, applyTokenMoveUpdate } from '../../static/js/token_moves.js';

const bounds = { x: 120, y: 60, width: 800, height: 600 };

test('relative and absolute map positions round trip', () => {
    const relative = { x: 0.25, y: 0.75 };
    const absolute = toAbsolutePosition(relative, bounds);
    assert.deepEqual(absolute, { x: 320, y: 510 });
    assert.deepEqual(toRelativePosition(absolute, bounds), relative);
});

test('token positions clamp inside the map while respecting token size', () => {
    assert.deepEqual(clampTokenPosition({ x: -2, y: 2 }, 1, 100, bounds), {
        x: 0.0625,
        y: 1 - 100 / 1200,
    });
});

test('grid coordinates, cells, and cell centers use map bounds', () => {
    const position = { x: 0.75, y: 0.5 };
    const coordinates = gridCoordinates(position, 100, bounds);
    assert.deepEqual(coordinates, { column: 6, row: 3 });
    assert.deepEqual(gridCell(coordinates), { column: 6, row: 3 });
    assert.deepEqual(gridCellCenter(coordinates, 100, bounds), { x: 770, y: 410 });
});

test('token hit testing respects map coordinates and token scale', () => {
    const token = { x: 0.5, y: 0.5, size: 1 };
    assert.equal(isPointInsideToken({ x: 0.54, y: 0.5 }, token, 100, bounds), true);
    assert.equal(isPointInsideToken({ x: 0.7, y: 0.5 }, token, 100, bounds), false);
    assert.equal(isPointInsideToken({ x: -0.1, y: 0.5 }, token, 100, bounds), false);
});

test('fog preview rectangle normalizes drag direction', () => {
    const area = normalizeArea({ start: { x: 0.8, y: 0.75 }, end: { x: 0.2, y: 0.25 } }, bounds);
    assert.deepEqual(area, { x: 280, y: 210, width: 480, height: 300 });
});

test('movement path interpolation follows segment length and clamps progress', () => {
    const path = [{ x: 0, y: 0 }, { x: 3, y: 0 }, { x: 3, y: 4 }];
    assert.deepEqual(positionAlongPath(path, 0), { x: 0, y: 0 });
    assert.deepEqual(positionAlongPath(path, 0.5), { x: 3, y: 0.5 });
    assert.deepEqual(positionAlongPath(path, 1.5), { x: 3, y: 4 });
    assert.equal(positionAlongPath([], 0.5), null);
});

test('grid movement adds shortest cells and truncates when backtracking', () => {
    const first = extendGridPath([{ column: 0, row: 0 }], { column: 3, row: 2 }, false);
    assert.deepEqual(first, [
        { column: 0, row: 0 },
        { column: 1, row: 1 },
        { column: 2, row: 1 },
        { column: 3, row: 2 },
    ]);
    assert.deepEqual(extendGridPath(first, { column: 1, row: 1 }, false), first.slice(0, 2));
});

test('grid movement merges a recent cardinal step into a diagonal', () => {
    assert.deepEqual(
        extendGridPath([{ column: 0, row: 0 }, { column: 1, row: 0 }], { column: 1, row: 1 }, true),
        [{ column: 0, row: 0 }, { column: 1, row: 1 }],
    );
});

test('WebSocket parser validates the externally tagged server protocol', () => {
    assert.deepEqual(parseClientUpdate({ Fog: true }), { Fog: true });
    assert.equal(parseClientUpdate('Shutdown'), 'Shutdown');
    assert.equal(parseClientUpdate({ Fog: 'yes' }), null);
    assert.equal(parseClientUpdate({ Token: { id: 'x', size: -1 } }), null);
    assert.equal(parseClientUpdate({ Token: null, Fog: false }), null);
});

test('JSON serialization preserves the backend payload shapes', () => {
    assert.equal(serializeJson({ Fog: true }), '{"Fog":true}');
    assert.equal(serializeJson({ token_id: null }), '{"token_id":null}');
    assert.equal(serializeJson({ path: [{ x: 0.1, y: 0.9 }], duration_ms: 80 }),
        '{"path":[{"x":0.1,"y":0.9}],"duration_ms":80}');
    assert.throws(() => serializeJson(undefined), /cannot be represented as JSON/);
});

test('movement preview state ignores stale sequences and removes completed previews', () => {
    const moverId = `test-${Date.now()}`;
    const active = {
        mover_id: moverId,
        token_id: 'token-1',
        x: 0.5,
        y: 0.5,
        path: [{ column: 1, row: 1 }],
        sequence: 2,
        active: true,
    };
    assert.equal(applyTokenMoveUpdate(active), true);
    assert.equal(applyTokenMoveUpdate({ ...active, sequence: 1 }), false);
    assert.equal(activeTokenMoves.has(moverId), true);
    assert.equal(applyTokenMoveUpdate({ ...active, sequence: 3, active: false }), true);
    assert.equal(activeTokenMoves.has(moverId), false);
});
