import {
    tokenGroups,
    toAbsoluteCanvasPosition,
} from './canvas_helper.js';

import { tokens } from './images.js';

const animations = new Map();
const lastSequences = new Map();

let clockOffset = 0;

export async function synchronizeClock() {
    const before = Date.now();
    const response = await fetch('/api/server_time');
    if (!response.ok) throw new Error('Clock sync failed');

    const serverTime = await response.json();
    const after = Date.now();
    clockOffset = serverTime - ((before + after) / 2);
}

function serverNow() {
    return Date.now() + clockOffset;
}

function positionAt(path, progress) {
    if (path.length < 2) return path[0];

    const lengths = path.slice(1).map((point, index) =>
        Math.hypot(point.x - path[index].x, point.y - path[index].y)
    );
    const total = lengths.reduce((sum, length) => sum + length, 0);
    if (!total) return path[path.length - 1];

    let distance = total * Math.max(0, Math.min(1, progress));
    for (let index = 0; index < lengths.length; index++) {
        const length = lengths[index];
        if (distance <= length || index === lengths.length - 1) {
            const t = length ? Math.min(distance / length, 1) : 1;
            return {
                x: path[index].x + (path[index + 1].x - path[index].x) * t,
                y: path[index].y + (path[index + 1].y - path[index].y) * t,
            };
        }
        distance -= length;
    }

    return path[path.length - 1];
}

function setTokenPosition(tokenId, position) {
    const groupData = tokenGroups.get(tokenId);
    if (!groupData) return;

    const absolutePosition = toAbsoluteCanvasPosition(position);
    groupData.group.position(absolutePosition);
    groupData.pulse.position(absolutePosition);
    groupData.layer.batchDraw();
    groupData.pulseLayer.batchDraw();
}

export function startMovement(movement) {
    const {
        movement_id,
        token_id,
        sequence,
        path,
        start_at,
        duration_ms,
    } = movement;

    const lastSequence = lastSequences.get(token_id) ?? 0;
    if (sequence <= lastSequence) return;

    lastSequences.set(token_id, sequence);
    stopMovement(token_id);

    const token = tokens.get(token_id);
    const groupData = tokenGroups.get(token_id);
    if (!token || !groupData) return;

    const frame = () => {
        const elapsed = Math.max(0, serverNow() - start_at);
        const progress = Math.min(elapsed / duration_ms, 1);
        const position = positionAt(path, progress);
        setTokenPosition(token_id, position);

        if (progress >= 1) {
            stopMovement(token_id);
            token.x = path[path.length - 1].x;
            token.y = path[path.length - 1].y;
        }
    };

    // Put the token at the timeline's current point before the first Konva frame.
    frame();
    if (serverNow() >= start_at + duration_ms) return;

    const animation = new Konva.Animation(frame, groupData.layer);
    animations.set(token_id, { movement_id, sequence, animation });
    animation.start();
}

export function cancelMovement(event) {
    const lastSequence = lastSequences.get(event.token_id) ?? 0;
    if (event.sequence <= lastSequence) return;

    stopMovement(event.token_id);
    const token = tokens.get(event.token_id);
    if (token) {
        token.x = event.position.x;
        token.y = event.position.y;
    }

    lastSequences.set(event.token_id, event.sequence);
    setTokenPosition(event.token_id, event.position);
}

export function stopMovement(tokenId) {
    const current = animations.get(tokenId);
    if (!current) return;

    current.animation.stop();
    animations.delete(tokenId);
}

export function isTokenAnimating(tokenId) {
    return animations.has(tokenId);
}
