import {
    isHoveringToken
} from './canvas_helper.js';

export const tokens = new Map();
export const background = new Image();
export let fog = new Image();

let pendingTokenMovePreview = null;
let tokenMovePreviewTimer = null;
let tokenMovePreviewInFlight = false;
let lastTokenMovePreviewSentAt = 0;

function scheduleTokenMovePreview(delayMs) {
    if (tokenMovePreviewTimer !== null) return;
    tokenMovePreviewTimer = window.setTimeout(() => {
        tokenMovePreviewTimer = null;
        if (tokenMovePreviewInFlight || !pendingTokenMovePreview) return;

        const forceFlush = !pendingTokenMovePreview.active;
        const delay = Math.max(0, 80 - (Date.now() - lastTokenMovePreviewSentAt));
        if (!forceFlush && delay > 0) {
            scheduleTokenMovePreview(delay);
            return;
        }

        const preview = pendingTokenMovePreview;
        pendingTokenMovePreview = null;
        tokenMovePreviewInFlight = true;
        lastTokenMovePreviewSentAt = Date.now();
        fetch('/api/token_move_preview', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(preview),
        }).then(response => {
            if (!response.ok) {
                console.error('Failed to send token movement preview:', response.statusText);
            }
        }).catch(error => {
            console.error('Failed to send token movement preview:', error);
        }).finally(() => {
            tokenMovePreviewInFlight = false;
            if (pendingTokenMovePreview) scheduleTokenMovePreview(0);
        });
    }, delayMs);
}

export function postTokenMovePreview(preview) {
    pendingTokenMovePreview = preview;
    if (!preview.active && tokenMovePreviewTimer !== null) {
        window.clearTimeout(tokenMovePreviewTimer);
        tokenMovePreviewTimer = null;
    }
    const delay = preview.active
        ? Math.max(0, 80 - (Date.now() - lastTokenMovePreviewSentAt))
        : 0;
    scheduleTokenMovePreview(delay);
}

export async function loadTokens() {
    tokens.clear();
    const response = await fetch('/api/tokens');
    const tokenData = await response.json();

    const loadPromises = tokenData.map(data => addToken(data));
    await Promise.all(loadPromises);
    console.log('All token images loaded.');
}

export function addToken(token) {
    return new Promise((resolve, reject) => {
        const tokenImage = new Image();
        tokenImage.onload = () => {

            tokens.set(token.id, {
                path: token.path,
                x: token.x,
                y: token.y,
                hidden: token.hidden,
                id: token.id,
                isDragging: false,
                img: tokenImage,
                size: token.size,
                rotation: token.rotation,
                stats: token.stats
            });
            console.log('Loaded image for token:', token.id);
            resolve();
        }
        tokenImage.onerror = () => {
            reject(new Error(`Failed to load image at ${token.path}`));
        };
        tokenImage.src = token.path;
    });
}

export function isDead(token) {
    return token.stats.hp == 0 && token.stats.max_hp > 0;
}

export function tokenMouseUp(position) {
    const currentToken = [...tokens.values()].reverse().find(token => isHoveringToken(token, position));
    if (currentToken) {
        handleTokenModification(currentToken, document.querySelector('input[name="tokenAction"]:checked').value);
    } else {
        console.warn('No token found at position:', position);
    }
}

export async function handleTokenModification(token, mouseAction) {
    if (!token) {
        return false;
    }

    const response = await fetch(`/api/modify_token/${token.id}`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
        },
        body: JSON.stringify(mouseAction)
    });

    if (!response.ok) {
        console.error('Failed to modify token:', response.statusText);
        return false;
    }
    return true;
}

export function removeToken(tokenId) {
    tokens.delete(tokenId);
}

export async function postToken(token) {
    if (token) {
        const updatedToken = {
            x: token.x,
            y: token.y
        }
        const response = await fetch('/api/token_position/' + token.id, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(updatedToken)
        });

        if (!response.ok) {
            console.error('Failed to update token position:', response.statusText);
        }
    }
}

export async function loadBackground() {
    try {
        const response = await fetch('/images/active_map');
        if (!response.ok) {
            throw new Error('Network response was not ok');
        }
        const data = await response.text();
        console.log('Active map data:', data);
        await updateBackground(data);
        return data;
    } catch (error) {
        console.error('There was a problem with the fetch operation:', error);
        return null;
    }
}

export async function updateBackground(src) {
    background.src = "images/maps_resized/" + src;
    let p = [new Promise((resolve, reject) => {
        background.onload = () => {
            resolve();
        }
        background.onerror = () => {
            reject(new Error(`Failed to load background image`));
        };
    })];
    await Promise.all(p);
}

export async function loadFogOfWar() {
    fog = new Image();
    fog.src = 'api/fog_of_war?' + escape(new Date()); // Prevent caching
    let p = new Promise((resolve, reject) => {
        fog.onload = () => {
            resolve();
        }
        fog.onerror = () => {
            reject(new Error(`Failed to load fog of war image`));
        };
    });
    await Promise.all([p]);
}
