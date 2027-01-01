import type {
    ActiveMovement,
    Area,
    ClientUpdate,
    Draw,
    Initiative,
    MovementPoint,
    Stats,
    Token,
    TokenMoveCell,
    TokenMovePreview,
} from './types.js';

// The app can be served under a path prefix (e.g. /pnp_map/ behind the caudi proxy).
// Returns the given root-relative path with that prefix, without a trailing slash on the prefix.
export function appPath(path: string): string {
    const base = window.location.pathname.replace(/\/(gm|select_map|manage)(\/.*)?$/, '').replace(/\/+$/, '');
    return `${base}${path}`;
}

export type Validator<T> = (value: unknown) => value is T;

export function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
    return typeof value === 'number' && Number.isFinite(value);
}

function isString(value: unknown): value is string {
    return typeof value === 'string';
}

function isBoolean(value: unknown): value is boolean {
    return typeof value === 'boolean';
}

function isUuid(value: unknown): value is string {
    return typeof value === 'string'
        && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value);
}

function isStats(value: unknown): value is Stats {
    return isRecord(value)
        && Number.isInteger(value.max_hp)
        && Number.isInteger(value.hp)
        && typeof value.max_hp === 'number'
        && typeof value.hp === 'number'
        && value.max_hp >= 0
        && value.hp >= 0
        && value.max_hp <= 4_294_967_295
        && value.hp <= 4_294_967_295;
}

export function isToken(value: unknown): value is Token {
    return isRecord(value)
        && isString(value.path)
        && isUuid(value.id)
        && isFiniteNumber(value.x)
        && isFiniteNumber(value.y)
        && isBoolean(value.hidden)
        && isFiniteNumber(value.rotation)
        && isFiniteNumber(value.size)
        && value.size > 0
        && isStats(value.stats);
}

function isPoint(value: unknown): value is MovementPoint {
    return isRecord(value) && isFiniteNumber(value.x) && isFiniteNumber(value.y);
}

function isTokenMoveCell(value: unknown): value is TokenMoveCell {
    return isRecord(value)
        && Number.isInteger(value.column)
        && Number.isInteger(value.row)
        && typeof value.column === 'number'
        && typeof value.row === 'number'
        && value.column >= -2_147_483_648
        && value.column <= 2_147_483_647
        && value.row >= -2_147_483_648
        && value.row <= 2_147_483_647;
}

function isTokenMovePreview(value: unknown): value is TokenMovePreview {
    return isRecord(value)
        && isString(value.mover_id)
        && isString(value.token_id)
        && isFiniteNumber(value.x)
        && isFiniteNumber(value.y)
        && Array.isArray(value.path)
        && value.path.every(isTokenMoveCell)
        && Number.isSafeInteger(value.sequence)
        && typeof value.sequence === 'number'
        && value.sequence >= 0
        && isBoolean(value.active);
}

function isActiveMovement(value: unknown): value is ActiveMovement {
    return isRecord(value)
        && isString(value.movement_id)
        && Number.isSafeInteger(value.sequence)
        && typeof value.sequence === 'number'
        && value.sequence >= 0
        && isString(value.token_id)
        && Array.isArray(value.path)
        && value.path.length >= 2
        && value.path.length <= 512
        && value.path.every(isPoint)
        && Number.isFinite(value.start_at)
        && typeof value.start_at === 'number'
        && Number.isSafeInteger(value.start_at)
        && Number.isFinite(value.duration_ms)
        && typeof value.duration_ms === 'number'
        && Number.isSafeInteger(value.duration_ms)
        && value.duration_ms > 0
        && value.duration_ms <= 30_000;
}

function isInitiative(value: unknown): value is Initiative {
    return isRecord(value)
        && isString(value.token_id)
        && Number.isInteger(value.initiative)
        && typeof value.initiative === 'number'
        && value.initiative >= 0
        && value.initiative <= 255;
}

function isInitiativeOrder(value: unknown): value is Initiative[] {
    return Array.isArray(value) && value.every(isInitiative);
}

function isDraw(value: unknown): value is Draw {
    return isRecord(value)
        && Array.isArray(value.color)
        && value.color.length === 3
        && value.color.every(component => Number.isInteger(component)
            && typeof component === 'number'
            && component >= 0
            && component <= 255)
        && Number.isInteger(value.width)
        && typeof value.width === 'number'
        && value.width > 0
        && value.width <= 4_294_967_295
        && Array.isArray(value.points)
        && value.points.every(point => Array.isArray(point)
            && point.length === 2
            && isFiniteNumber(point[0])
            && isFiniteNumber(point[1]))
        && (value.mode === 'Brush' || value.mode === 'Erase');
}

function isArea(value: unknown): value is Area {
    return isRecord(value) && isPoint(value.start) && isPoint(value.end);
}

function hasOneKey(value: Record<string, unknown>, key: string): boolean {
    return Object.keys(value).length === 1 && Object.hasOwn(value, key);
}

export function parseClientUpdate(value: unknown): ClientUpdate | null {
    if (value === 'Shutdown') return value;
    if (!isRecord(value) || Object.keys(value).length !== 1) return null;

    if (hasOneKey(value, 'Fog') && isBoolean(value.Fog)) return { Fog: value.Fog };
    if (hasOneKey(value, 'Background') && isString(value.Background)) return { Background: value.Background };
    if (hasOneKey(value, 'Token') && isToken(value.Token)) return { Token: value.Token };
    if (hasOneKey(value, 'TokenMove') && isTokenMovePreview(value.TokenMove)) return { TokenMove: value.TokenMove };
    if (hasOneKey(value, 'MovementStarted') && isActiveMovement(value.MovementStarted)) {
        return { MovementStarted: value.MovementStarted };
    }
    if (hasOneKey(value, 'MovementCancelled') && isRecord(value.MovementCancelled)) {
        const event = value.MovementCancelled;
        if (isString(event.movement_id)
            && isString(event.token_id)
            && Number.isSafeInteger(event.sequence)
            && typeof event.sequence === 'number'
            && event.sequence >= 0
            && isPoint(event.position)) {
            return {
                MovementCancelled: {
                    movement_id: event.movement_id,
                    token_id: event.token_id,
                    sequence: event.sequence,
                    position: event.position,
                },
            };
        }
        return null;
    }
    if (hasOneKey(value, 'MovementCompleted') && isRecord(value.MovementCompleted)) {
        const event = value.MovementCompleted;
        if (isString(event.movement_id)
            && isString(event.token_id)
            && Number.isSafeInteger(event.sequence)
            && typeof event.sequence === 'number'
            && event.sequence >= 0) {
            return {
                MovementCompleted: {
                    movement_id: event.movement_id,
                    token_id: event.token_id,
                    sequence: event.sequence,
                },
            };
        }
        return null;
    }
    if (hasOneKey(value, 'Removed') && isString(value.Removed)) return { Removed: value.Removed };
    if (hasOneKey(value, 'TokenSize')
        && Number.isInteger(value.TokenSize)
        && typeof value.TokenSize === 'number'
        && value.TokenSize >= 0
        && value.TokenSize <= 4_294_967_295) return { TokenSize: value.TokenSize };
    if (hasOneKey(value, 'GridState') && isBoolean(value.GridState)) return { GridState: value.GridState };
    if (hasOneKey(value, 'Draw') && isDraw(value.Draw)) return { Draw: value.Draw };
    if (hasOneKey(value, 'Initiative') && isInitiativeOrder(value.Initiative)) {
        return { Initiative: value.Initiative };
    }
    if (hasOneKey(value, 'Stats') && isRecord(value.Stats)) {
        const statsUpdate = value.Stats;
        if (isString(statsUpdate.token_id) && isStats(statsUpdate.stats)) {
            return { Stats: { token_id: statsUpdate.token_id, stats: statsUpdate.stats } };
        }
        return null;
    }
    if (hasOneKey(value, 'InitiativeTokenSelected')
        && (value.InitiativeTokenSelected === null || isString(value.InitiativeTokenSelected))) {
        return { InitiativeTokenSelected: value.InitiativeTokenSelected };
    }
    return null;
}

export async function getJson<T>(url: string, validate: Validator<T>): Promise<T> {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`GET ${url} failed: HTTP ${response.status}`);
    const value: unknown = await response.json();
    if (!validate(value)) throw new Error(`GET ${url} returned an invalid response`);
    return value;
}

export async function getText(url: string): Promise<string> {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`GET ${url} failed: HTTP ${response.status}`);
    return response.text();
}

export async function postJson(url: string, body: unknown): Promise<void> {
    const serialized = serializeJson(body);
    const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: serialized,
    });
    if (!response.ok) throw new Error(`POST ${url} failed: HTTP ${response.status}`);
}

export function serializeJson(value: unknown): string {
    const serialized = JSON.stringify(value);
    if (serialized === undefined) throw new Error('Value cannot be represented as JSON');
    return serialized;
}

export async function getTokenArray(value: unknown): Promise<Token[]> {
    if (!Array.isArray(value) || !value.every(isToken)) {
        throw new Error('Token response contains invalid token data');
    }
    return value;
}

export function isDrawArray(value: unknown): value is Draw[] {
    return Array.isArray(value) && value.every(isDraw);
}

export function isBooleanValue(value: unknown): value is boolean {
    return isBoolean(value);
}

export function isNumberValue(value: unknown): value is number {
    return Number.isSafeInteger(value) && typeof value === 'number' && value >= 0;
}

export function isStringArray(value: unknown): value is string[] {
    return Array.isArray(value) && value.every(isString);
}

export function validateArea(value: unknown): value is Area {
    return isArea(value);
}
