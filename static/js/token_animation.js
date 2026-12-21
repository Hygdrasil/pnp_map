import { getJson, isNumberValue, appPath } from './api.js';
import { positionAlongPath } from './geometry.js';
import { tokenGroups, toAbsoluteCanvasPosition } from './canvas_helper.js';
import { tokens } from './images.js';
const animations = new Map();
const lastSequences = new Map();
let clockOffset = 0;
export async function synchronizeClock() {
    const before = Date.now();
    const serverTime = await getJson(appPath('/api/server_time'), isNumberValue);
    const after = Date.now();
    clockOffset = serverTime - ((before + after) / 2);
}
function serverNow() {
    return Date.now() + clockOffset;
}
function setTokenPosition(tokenId, position) {
    const groupData = tokenGroups.get(tokenId);
    if (!groupData)
        return;
    const absolutePosition = toAbsoluteCanvasPosition(position);
    groupData.group.position(absolutePosition);
    groupData.pulse.position(absolutePosition);
    groupData.layer.batchDraw();
    groupData.pulseLayer.batchDraw();
}
export function startMovement(movement) {
    const lastSequence = lastSequences.get(movement.token_id) ?? 0;
    if (movement.sequence <= lastSequence || movement.duration_ms <= 0)
        return;
    lastSequences.set(movement.token_id, movement.sequence);
    stopMovement(movement.token_id);
    const token = tokens.get(movement.token_id);
    const groupData = tokenGroups.get(movement.token_id);
    if (!token || !groupData)
        return;
    const frame = () => {
        const elapsed = Math.max(0, serverNow() - movement.start_at);
        const progress = Math.min(elapsed / movement.duration_ms, 1);
        const position = positionAlongPath(movement.path, progress);
        if (!position)
            return;
        setTokenPosition(movement.token_id, position);
        if (progress >= 1) {
            stopMovement(movement.token_id);
            const lastPoint = movement.path[movement.path.length - 1];
            if (lastPoint) {
                token.x = lastPoint.x;
                token.y = lastPoint.y;
            }
        }
    };
    frame();
    if (serverNow() >= movement.start_at + movement.duration_ms)
        return;
    const animation = new Konva.Animation(frame, groupData.layer);
    animations.set(movement.token_id, {
        movementId: movement.movement_id,
        sequence: movement.sequence,
        animation,
    });
    animation.start();
}
export function cancelMovement(event) {
    const lastSequence = lastSequences.get(event.token_id) ?? 0;
    if (event.sequence <= lastSequence)
        return;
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
    if (!current)
        return;
    current.animation.stop();
    animations.delete(tokenId);
}
export function isTokenAnimating(tokenId) {
    return animations.has(tokenId);
}
