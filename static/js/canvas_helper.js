import 'https://cdn.jsdelivr.net/npm/konva@10.2.0/konva.min.js';

export const canvas_container = document.getElementById('canvas-container');


import {
    tokens,
    background,
    fog,
    addToken,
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

export function resizeCanvas() {
    const old_width = canvas_container.width;
    const old_height = canvas_container.height;
    canvas_container.width = window.innerWidth - 20; // Adjust for borders
    if (background.complete) {
        canvas_container.height = canvas_container.width / background.width * background.height;
    } else {
        canvas_container.height = window.innerHeight - titleHeight * 2;
    }
    if (old_width !== canvas_container.width || old_height !== canvas_container.height) {
        setupKonva();
    }
}

// Create Konva stage and layers (once)
let backgroundLayer, fogLayer, underFogLayer, overFogLayer, overlayLayer;
export let brushLayer;
export let stage;
function setupKonva() {
    //if (stage) return; // Only set up once
    stage = new Konva.Stage({
        container: 'canvas-container',
        width: canvas_container.width,
        height: canvas_container.height,
        //width: window.innerWidth,
        //height: window.innerHeight,
    });
    backgroundLayer = new Konva.Layer();
    underFogLayer = new Konva.Layer();
    fogLayer = new Konva.Layer();
    overFogLayer = new Konva.Layer();
    overlayLayer = new Konva.Layer();
    stage.add(backgroundLayer);
    stage.add(underFogLayer);
    stage.add(fogLayer);
    stage.add(overFogLayer);
    stage.add(overlayLayer);
    brushLayer = new Konva.Layer();
    stage.add(brushLayer);
}

export function toRelativeCanvasPosition(absPosition) {
    return {
        x: absPosition.x / stage.width(),
        y: absPosition.y / stage.height()
    };
}

export function toAbsoluteCanvasPosition(relativePosition) {
    return {
        x: relativePosition.x * stage.width(),
        y: relativePosition.y * stage.height()
    };
}

export function getRelativeTokenPosition(mousePosition) {
    const tokenSize = getTokenSize();
    const relativeTokenWidth = tokenSize / canvas_container.width;
    const relativeTokenHeight = tokenSize / canvas_container.height;
    let tokenX = mousePosition.x - relativeTokenWidth / 2;
    tokenX = Math.max(0, Math.min(tokenX, 1 - relativeTokenWidth));
    let tokenY = mousePosition.y - relativeTokenHeight / 2;
    tokenY = Math.max(0, Math.min(tokenY, 1 - relativeTokenHeight));
    return { x: tokenX, y: tokenY };
}

export function isHoveringToken(token, mousePos) {
    const tokenSize = getTokenSize()
    const relativeTokenWidth = tokenSize / canvas_container.width;
    const relativeTokenHeight = tokenSize / canvas_container.height;
    return (
        mousePos.x > token.x &&
        mousePos.x < token.x + relativeTokenWidth &&
        mousePos.y > token.y &&
        mousePos.y < token.y + relativeTokenHeight
    );
}

export function drawOverlay() {
    overlayLayer.destroyChildren();
    // Draw defog rectangle
    if ((mouseAction === 'defog') && defogStartPosition && lastMovePosition) {
        const absoluteDefogStartPosition = toAbsoluteCanvasPosition(defogStartPosition);
        const absoluteLastMovePosition = toAbsoluteCanvasPosition(lastMovePosition);
        const rect = new Konva.Rect({
            x: absoluteDefogStartPosition.x,
            y: absoluteDefogStartPosition.y,
            width: absoluteLastMovePosition.x - absoluteDefogStartPosition.x,
            height: absoluteLastMovePosition.y - absoluteDefogStartPosition.y,
            stroke: "white",
            strokeWidth: 2,
            dash: [5, 5],
        });
        overlayLayer.add(rect);
    }

}

export async function drawBackground() {
    backgroundLayer.destroyChildren();
    // Draw background
    if (background.complete) {
        const bgImg = new Konva.Image({
            image: background,
            x: 0,
            y: 0,
            width: stage.width(),
            height: stage.height(),
        });
        backgroundLayer.add(bgImg);
    } else {
        console.log('Background image not loaded yet.');
        return false;
    }
    if (isGridView) {
        drawGrid();
    }
    return true;
}

export async function drawTokens() {
    underFogLayer.destroyChildren();
    overFogLayer.destroyChildren();
    for (const token of tokens.values()) {
        if (token.hidden) {
            addTokenToLayer(token, underFogLayer);
        } else {
            addTokenToLayer(token, overFogLayer);
        }
    }
}

let fogImage;
export function drawFogInitial() {
    fogLayer.destroyChildren();
    if (fogEnabled) {
        if (fog.complete) {
            fogImage = new Konva.Image({
                image: fog,
                x: 0,
                y: 0,
                width: stage.width(),
                height: stage.height(),
                opacity: gm_mode ? 0.5 : 1.0,
            });
            fogLayer.add(fogImage);
        } else {
            console.log('Fog image not loaded yet.');
        }
    }
    fogLayer.draw();
}

export function updateFogDraw() {
    // Draw fog
    if (fogEnabled) {
        fog.onload = function () {
            if (!fogImage) {
                fogImage = new Konva.Image({
                    image: fog,
                    x: 0,
                    y: 0,
                    width: stage.width(),
                    height: stage.height(),
                    opacity: gm_mode ? 0.5 : 1.0,
                });
                fogLayer.add(fogImage);
            } else {
                fogImage.image(fog);
            }
            fogLayer.draw();
        };
        fog.src = '/api/fog_of_war?' + Date.now(); // Prevent caching
    } else {
        fogLayer.destroyChildren();
        fogImage = null;
    }
}

export function drawAll() {
    resizeCanvas();

    // Redraw all layers
    drawBackground();
    drawFogInitial();
    drawTokens();
    drawOverlay();
}

function drawGrid() {
    const tokenSize = getTokenSize();
    const width = stage.width();
    const height = stage.height();

    for (let x = 0; x <= width; x += tokenSize) {
        const line = new Konva.Line({
            points: [x, 0, x, height],
            stroke: '#8B4513',
            strokeWidth: 1,
        });
        backgroundLayer.add(line);
    }
    for (let y = 0; y <= height; y += tokenSize) {
        const line = new Konva.Line({
            points: [0, y, width, y],
            stroke: '#8B4513',
            strokeWidth: 1,
        });
        backgroundLayer.add(line);
    }
}

function addTokenToLayer(token, layer) {
    const tokenSize = getTokenSize();
    if (token.img.complete) {
        const tokenGroup = new Konva.Group();
        const abs = toAbsoluteCanvasPosition({ x: token.x, y: token.y });
        const tokenImg = new Konva.Image({
            image: token.img,
            x: abs.x,
            y: abs.y,
            width: tokenSize,
            height: tokenSize,
        });
        tokenGroup.add(tokenImg);

        if (token.dead) {
            const cross = new Konva.Group();
            cross.add(new Konva.Line({
                points: [abs.x, abs.y, abs.x + tokenSize, abs.y + tokenSize],
                stroke: '#8B4513',
                strokeWidth: tokenSize / 10,
            }));
            cross.add(new Konva.Line({
                points: [abs.x + tokenSize, abs.y, abs.x, abs.y + tokenSize],
                stroke: '#8B4513',
                strokeWidth: tokenSize / 10,
            }));
            tokenGroup.add(cross);
        }
        layer.add(tokenGroup);
    } else {
        console.log('Image not loaded yet:', token.img.src);
    }
}

export function drawToken(token) {
    drawTokens();
}