import type { Area, GridPosition, Point, ViewportBounds } from './types.js';

export interface TokenHitbox {
    readonly x: number;
    readonly y: number;
    readonly size: number;
}

export interface Rectangle {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
}

export function normalizeArea(area: Area, bounds: ViewportBounds): Rectangle {
    const start = toAbsolutePosition(area.start, bounds);
    const end = toAbsolutePosition(area.end, bounds);
    return {
        x: Math.min(start.x, end.x),
        y: Math.min(start.y, end.y),
        width: Math.abs(end.x - start.x),
        height: Math.abs(end.y - start.y),
    };
}

export function toAbsolutePosition(relative: Point, bounds: ViewportBounds): Point {
    return {
        x: bounds.x + relative.x * bounds.width,
        y: bounds.y + relative.y * bounds.height,
    };
}

export function toRelativePosition(absolute: Point, bounds: ViewportBounds): Point {
    return {
        x: (absolute.x - bounds.x) / bounds.width,
        y: (absolute.y - bounds.y) / bounds.height,
    };
}

export function clampTokenPosition(
    position: Point,
    tokenScale: number,
    tokenSize: number,
    bounds: ViewportBounds,
): Point {
    const halfTokenSize = tokenSize * Math.max(0, Number.isFinite(tokenScale) ? tokenScale : 0) / 2;
    const clampAxis = (value: number, dimension: number): number => {
        const margin = Math.min(0.5, halfTokenSize / Math.max(1, dimension));
        const safeValue = Number.isFinite(value) ? value : 0.5;
        return Math.max(margin, Math.min(1 - margin, safeValue));
    };
    return {
        x: clampAxis(position.x, bounds.width),
        y: clampAxis(position.y, bounds.height),
    };
}

export function gridCoordinates(position: Point, tokenSize: number, bounds: ViewportBounds): GridPosition {
    const safeGridSize = Math.max(1, tokenSize);
    return {
        column: position.x * bounds.width / safeGridSize,
        row: position.y * bounds.height / safeGridSize,
    };
}

export function gridCell(position: GridPosition): GridPosition {
    return { column: Math.floor(position.column), row: Math.floor(position.row) };
}

export function extendGridPath(
    path: readonly GridPosition[],
    nextCell: GridPosition,
    recentDiagonalMotion: boolean,
): GridPosition[] {
    const result = path.slice();
    const lastCell = result[result.length - 1];
    if (!lastCell) return [nextCell];

    if (result.length > 1 && recentDiagonalMotion) {
        const previousCell = result[result.length - 2];
        if (previousCell) {
            const previousColumnStep = lastCell.column - previousCell.column;
            const previousRowStep = lastCell.row - previousCell.row;
            const nextColumnStep = nextCell.column - previousCell.column;
            const nextRowStep = nextCell.row - previousCell.row;
            const previousStepIsCardinal = Math.abs(previousColumnStep) + Math.abs(previousRowStep) === 1;
            const nextCellIsDiagonal = Math.abs(nextColumnStep) === 1 && Math.abs(nextRowStep) === 1;
            const continuesPreviousDirection = (previousColumnStep === 0
                || Math.sign(previousColumnStep) === Math.sign(nextColumnStep))
                && (previousRowStep === 0 || Math.sign(previousRowStep) === Math.sign(nextRowStep));
            if (previousStepIsCardinal && nextCellIsDiagonal && continuesPreviousDirection) {
                result[result.length - 1] = nextCell;
                return result;
            }
        }
    }

    let column = lastCell.column;
    let row = lastCell.row;
    const columnDelta = Math.abs(nextCell.column - column);
    const columnStep = column < nextCell.column ? 1 : -1;
    const rowDelta = -Math.abs(nextCell.row - row);
    const rowStep = row < nextCell.row ? 1 : -1;
    let error = columnDelta + rowDelta;

    while (column !== nextCell.column || row !== nextCell.row) {
        const doubledError = 2 * error;
        if (doubledError >= rowDelta) {
            error += rowDelta;
            column += columnStep;
        }
        if (doubledError <= columnDelta) {
            error += columnDelta;
            row += rowStep;
        }
        const existingCellIndex = result.findIndex(cell => cell.column === column && cell.row === row);
        if (existingCellIndex >= 0) {
            result.length = existingCellIndex + 1;
        } else {
            result.push({ column, row });
        }
    }
    return result;
}

export function gridCellCenter(cell: GridPosition, tokenSize: number, bounds: ViewportBounds): Point {
    return {
        x: bounds.x + (cell.column + 0.5) * tokenSize,
        y: bounds.y + (cell.row + 0.5) * tokenSize,
    };
}

export function isPointInsideToken(
    position: Point,
    token: TokenHitbox,
    tokenSize: number,
    bounds: ViewportBounds,
): boolean {
    if (position.x < 0 || position.x > 1 || position.y < 0 || position.y > 1) return false;
    const pointerX = bounds.x + position.x * bounds.width;
    const pointerY = bounds.y + position.y * bounds.height;
    const tokenX = bounds.x + token.x * bounds.width;
    const tokenY = bounds.y + token.y * bounds.height;
    const halfSize = tokenSize * token.size / 2;
    return pointerX > tokenX - halfSize
        && pointerX < tokenX + halfSize
        && pointerY > tokenY - halfSize
        && pointerY < tokenY + halfSize;
}

export function positionAlongPath(path: readonly Point[], progress: number): Point | null {
    const first = path[0];
    if (first === undefined) return null;
    if (path.length < 2) return first;

    let totalLength = 0;
    for (let index = 1; index < path.length; index += 1) {
        const previous = path[index - 1];
        const current = path[index];
        if (previous !== undefined && current !== undefined) {
            totalLength += Math.hypot(current.x - previous.x, current.y - previous.y);
        }
    }
    if (totalLength === 0) return path[path.length - 1] ?? first;

    let remaining = Math.max(0, Math.min(1, progress)) * totalLength;
    for (let index = 1; index < path.length; index += 1) {
        const previous = path[index - 1];
        const current = path[index];
        if (previous === undefined || current === undefined) continue;
        const length = Math.hypot(current.x - previous.x, current.y - previous.y);
        if (remaining <= length || index === path.length - 1) {
            const fraction = length === 0 ? 1 : Math.max(0, Math.min(1, remaining / length));
            return {
                x: previous.x + (current.x - previous.x) * fraction,
                y: previous.y + (current.y - previous.y) * fraction,
            };
        }
        remaining -= length;
    }
    return path[path.length - 1] ?? first;
}
