import { getJson, getText, isToken, postJson, appPath } from './api.js';
import { isHoveringToken } from './canvas_helper.js';
import type { Modification, Point, Token, TokenMovePreview } from './types.js';
import type { TokenImage } from './types.js';

export const tokens = new Map<string, TokenImage>();
export const background = new Image();
export let fog = new Image();

let pendingTokenMovePreview: TokenMovePreview | null = null;
let tokenMovePreviewTimer: number | null = null;
let tokenMovePreviewInFlight = false;
let lastTokenMovePreviewSentAt = 0;

function scheduleTokenMovePreview(delayMs: number): void {
    if (tokenMovePreviewTimer !== null) return;
    tokenMovePreviewTimer = window.setTimeout(() => {
        tokenMovePreviewTimer = null;
        const preview = pendingTokenMovePreview;
        if (tokenMovePreviewInFlight || preview === null) return;

        const forceFlush = !preview.active;
        const delay = Math.max(0, 80 - (Date.now() - lastTokenMovePreviewSentAt));
        if (!forceFlush && delay > 0) {
            scheduleTokenMovePreview(delay);
            return;
        }

        pendingTokenMovePreview = null;
        tokenMovePreviewInFlight = true;
        lastTokenMovePreviewSentAt = Date.now();
        void postJson(appPath('/api/token_move_preview'), preview)
            .catch(error => console.error('Failed to send token movement preview:', error))
            .finally(() => {
                tokenMovePreviewInFlight = false;
                if (pendingTokenMovePreview !== null) scheduleTokenMovePreview(0);
            });
    }, delayMs);
}

export function postTokenMovePreview(preview: TokenMovePreview): void {
    pendingTokenMovePreview = preview;
    if (!preview.active && tokenMovePreviewTimer !== null) {
        window.clearTimeout(tokenMovePreviewTimer);
        tokenMovePreviewTimer = null;
    }
    const delay = preview.active ? Math.max(0, 80 - (Date.now() - lastTokenMovePreviewSentAt)) : 0;
    scheduleTokenMovePreview(delay);
}

function isTokenArray(value: unknown): value is Token[] {
    return Array.isArray(value) && value.every(isToken);
}

export async function loadTokens(): Promise<void> {
    tokens.clear();
    const tokenData = await getJson(appPath('/api/tokens'), isTokenArray);
    const results = await Promise.allSettled(tokenData.map(addToken));
    for (const result of results) {
        if (result.status === 'rejected') console.error('A token image failed to load:', result.reason);
    }
    console.log('Token image loading finished.');
}

export function addToken(token: Token): Promise<void> {
    return new Promise<void>((resolve, reject) => {
        const tokenImage = new Image();
        tokenImage.onload = () => {
            const tokenView: TokenImage = {
                ...token,
                img: tokenImage,
                isDragging: false,
            };
            tokens.set(token.id, tokenView);
            resolve();
        };
        tokenImage.onerror = () => reject(new Error(`Failed to load token image at ${token.path}`));
        tokenImage.src = token.path;
    });
}

export function isDead(token: Pick<Token, 'stats'>): boolean {
    return token.stats.hp === 0 && token.stats.max_hp > 0;
}

export function tokenMouseUp(position: Point): void {
    const currentToken = [...tokens.values()].reverse().find(token => isHoveringToken(token, position));
    if (!currentToken) {
        console.warn('No token found at position:', position);
        return;
    }
    const selected = document.querySelector<HTMLInputElement>('input[name="tokenAction"]:checked');
    const modification = selected?.value;
    if (!isModification(modification)) {
        console.error('No valid token modification is selected.');
        return;
    }
    void handleTokenModification(currentToken, modification);
}

function isModification(value: string | undefined): value is Modification {
    return value === 'ToggleDead'
        || value === 'ToggleHidden'
        || value === 'IncreaseSize'
        || value === 'DecreaseSize'
        || value === 'RotateCW'
        || value === 'RotateCCW'
        || value === 'Remove';
}

export async function handleTokenModification(token: TokenImage, modification: Modification): Promise<boolean> {
    try {
        await postJson(appPath(`/api/modify_token/${encodeURIComponent(token.id)}`), modification);
        return true;
    } catch (error) {
        console.error('Failed to modify token:', error);
        return false;
    }
}

export function removeToken(tokenId: string): void {
    tokens.delete(tokenId);
}

export async function postToken(token: Pick<Token, 'id' | 'x' | 'y'>): Promise<void> {
    try {
        await postJson(appPath(`/api/token_position/${encodeURIComponent(token.id)}`), { x: token.x, y: token.y });
    } catch (error) {
        console.error('Failed to update token position:', error);
    }
}

export async function loadBackground(): Promise<string | null> {
    try {
        const mapName = await getText(appPath('/images/active_map'));
        await updateBackground(mapName);
        return mapName;
    } catch (error) {
        console.error('Failed to load map background:', error);
        return null;
    }
}

export async function updateBackground(mapName: string): Promise<void> {
    const loaded = new Promise<void>((resolve, reject) => {
        background.onload = () => resolve();
        background.onerror = () => reject(new Error(`Failed to load map image: ${mapName}`));
    });
    background.src = `images/maps_resized/${encodeURIComponent(mapName)}`;
    await loaded;
}

export async function loadFogOfWar(): Promise<void> {
    const image = new Image();
    const loaded = new Promise<void>((resolve, reject) => {
        image.onload = () => resolve();
        image.onerror = () => reject(new Error('Failed to load fog of war image'));
    });
    image.src = appPath(`/api/fog_of_war?${Date.now()}`);
    await loaded;
    fog = image;
}
