import type { Point, TokenMoveCell, TokenMovePreview } from './types.js';
import type { ActiveTokenMove } from './types.js';

function createMoverId(): string {
    if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
    return `mover-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export const localMoverId = createMoverId();
export const activeTokenMoves = new Map<string, ActiveTokenMove>();

let localSequence = 0;

export function createLocalTokenMove(
    tokenId: string,
    position: Point,
    path: readonly TokenMoveCell[],
    active: boolean,
): TokenMovePreview {
    const preview: TokenMovePreview = {
        mover_id: localMoverId,
        token_id: tokenId,
        x: position.x,
        y: position.y,
        path: path.map(cell => ({ column: cell.column, row: cell.row })),
        sequence: ++localSequence,
        active,
    };

    if (active) {
        activeTokenMoves.set(localMoverId, { ...preview, receivedAt: Date.now() });
    } else {
        activeTokenMoves.delete(localMoverId);
    }
    return preview;
}

export function applyTokenMoveUpdate(preview: TokenMovePreview): boolean {
    const current = activeTokenMoves.get(preview.mover_id);
    if (current && current.sequence >= preview.sequence) return false;

    if (preview.active) {
        activeTokenMoves.set(preview.mover_id, { ...preview, receivedAt: Date.now() });
    } else {
        activeTokenMoves.delete(preview.mover_id);
    }
    return true;
}

export function pruneExpiredTokenMoves(maxAgeMs = 1800): boolean {
    const now = Date.now();
    let removed = false;
    for (const [moverId, move] of activeTokenMoves) {
        if (moverId !== localMoverId && now - move.receivedAt > maxAgeMs) {
            activeTokenMoves.delete(moverId);
            removed = true;
        }
    }
    return removed;
}
