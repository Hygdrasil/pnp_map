import {
    isHoveringToken
} from './canvas_helper.js';

export const tokens = new Map();
export const background = new Image();
export let fog = new Image();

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
                x: token.x,
                y: token.y,
                dead: token.dead,
                hidden: token.hidden,
                id: token.id,
                isDragging: false,
                img: tokenImage,
                size: token.size,
                rotation: token.rotation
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