const canvas = document.getElementById('canvas');
export const canvas_container = document.getElementById('canvas-container')
const titleHeight = document.querySelector('h1').offsetHeight;
resizeCanvas();
const ctx = canvas.getContext('2d');

import {
    tokens,
    background,
    fog,
} from './images.js';

import {
    defogStartPosition,
    lastMovePosition,
    mouseAction,
} from './mouse_handler.js';

import {
    getTokenSize,
    fogEnabled,
    isGridView,
    gm_mode,
} from './user_elements.js';


export function toRelativeCanvasPosition(absPosition) {
    const canvasRect = canvas.getBoundingClientRect();
    return {
        x: absPosition.x / canvasRect.width,
        y: absPosition.y / canvasRect.height
    };
}

export function toAbsoluteCanvasPosition(relativePosition) {
    const canvasRect = canvas.getBoundingClientRect();
    return {
        x: relativePosition.x * canvasRect.width,
        y: relativePosition.y * canvasRect.height
    };
}

export function resizeCanvas() {
    canvas_container.width = window.innerWidth - 20; // Adjust for borders
    if (background.complete) {
        canvas_container.height = canvas_container.width / background.width * background.height;
    } else {
        canvas_container.height = window.innerHeight - titleHeight * 2;
    }
    canvas.width = canvas_container.width;
    canvas.height = canvas_container.height;
}


export function draw() {
    if (!background.complete) {
        console.log('Background image not loaded yet.');
        return;
    }

    if (fogEnabled && !fog.complete) {
        console.log('Fog of war image not loaded yet.');
        return;
    }
    resizeCanvas();

    const tokenSize = getTokenSize();

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(background, 0, 0, canvas.width, canvas.height);
    console.log("fogToggler value:", fogEnabled);

    tokens.values().forEach(token => {
        if (token.hidden) {
            drawToken(token, ctx);
        }
    });

    if (fogEnabled && fog.complete) {
        if (gm_mode) {
            ctx.globalAlpha = 0.5;
        }
        ctx.drawImage(fog, 0, 0, canvas.width, canvas.height);
        ctx.globalAlpha = 1.0;
    }
    if (isGridView) {
        drawGrid(ctx);
    }

    tokens.values().forEach(token => {
        if (!token.hidden) {
            drawToken(token, ctx);
        }
    });

    if ((mouseAction === 'defog') && defogStartPosition && lastMovePosition) {
        // draw dashed rectangle to visualize the area being defogged
        console.log('Drawing defog rectangle from', defogStartPosition, 'to', lastMovePosition);
        ctx.strokeStyle = "white";
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 5]);
        const absoluteDefogStartPosition = toAbsoluteCanvasPosition(defogStartPosition);
        const absoluteLastMovePosition = toAbsoluteCanvasPosition(lastMovePosition);

        ctx.strokeRect(absoluteDefogStartPosition.x, absoluteDefogStartPosition.y, absoluteLastMovePosition.x - absoluteDefogStartPosition.x, absoluteLastMovePosition.y - absoluteDefogStartPosition.y); // x, y, width, height
    }
}

function drawGrid(ctx) {
    ctx.strokeStyle = '#8B4513';
    ctx.lineWidth = 1;

    ctx.beginPath();

    const increment = getTokenSize();
    for (let x = 0; x <= canvas.width; x += increment) {
        ctx.moveTo(x, 0);
        ctx.lineTo(x, canvas.height);
    }

    for (let y = 0; y <= canvas.height; y += increment) {
        ctx.moveTo(0, y);
        ctx.lineTo(canvas.width, y);
    }

    ctx.stroke();
}


export function getRelativeTokenPosition(mousePosition) {
    const tokenSize = getTokenSize();
    const relativeTokenWidth = tokenSize / canvas.width;
    const relativeTokenHeight = tokenSize / canvas.height;
    let tokenX = mousePosition.x - relativeTokenWidth / 2;
    tokenX = Math.max(0, Math.min(tokenX, 1 - relativeTokenWidth));
    let tokenY = mousePosition.y - relativeTokenHeight / 2;
    tokenY = Math.max(0, Math.min(tokenY, 1 - relativeTokenHeight));
    return { x: tokenX, y: tokenY };
}

export function isHoveringToken(token, mousePos) {
    const tokenSize = getTokenSize()
    const relativeTokenWidth = tokenSize / canvas.width;
    const relativeTokenHeight = tokenSize / canvas.height;
    return (
        mousePos.x > token.x &&
        mousePos.x < token.x + relativeTokenWidth &&
        mousePos.y > token.y &&
        mousePos.y < token.y + relativeTokenHeight
    );
}

function drawToken(token, ctx) {
    const tokenSize = getTokenSize();
    if (token.img.complete) {
        const { x, y } = toAbsoluteCanvasPosition({ x: token.x, y: token.y });
        ctx.drawImage(token.img, x, y, tokenSize, tokenSize);
        if (token.dead) {
            ctx.strokeStyle = '#8B4513';
            ctx.lineWidth = tokenSize / 10;
            ctx.beginPath();
            ctx.moveTo(x, y);
            ctx.lineTo(x + tokenSize, y + tokenSize);
            ctx.moveTo(x + tokenSize, y);
            ctx.lineTo(x, y + tokenSize);
            ctx.stroke();
        }
    } else {
        console.log('Image not loaded yet:', token.img.src);
    }
}