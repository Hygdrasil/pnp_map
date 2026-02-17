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

import {
    drawAllDrawings,
} from './draw_helper.js';

export const tokenGroups = new Map();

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

let backgroundLayer, fogLayer, underFogLayer, overFogLayer, overlayLayer;
export let brushLayer;
export let stage;
function setupKonva() {
    stage = new Konva.Stage({
        container: 'canvas-container',
        width: canvas_container.width,
        height: canvas_container.height,
    });
    backgroundLayer = new Konva.Layer();
    underFogLayer = new Konva.Layer();
    fogLayer = new Konva.Layer();
    overFogLayer = new Konva.Layer();
    overlayLayer = new Konva.Layer();
    brushLayer = new Konva.Layer();
    stage.add(backgroundLayer);
    stage.add(underFogLayer);
    stage.add(fogLayer);
    stage.add(overFogLayer);
    stage.add(overlayLayer);
    stage.add(brushLayer);
}

export function toRelativeCanvasPosition(absPosition) {
    return {
        x: absPosition.x / canvas_container.width,
        y: absPosition.y / canvas_container.height
    };
}

export function toAbsoluteCanvasPosition(relativePosition) {
    return {
        x: relativePosition.x * canvas_container.width,
        y: relativePosition.y * canvas_container.height
    };
}

export function isHoveringToken(token, mousePos) {
    const tokenSize = getTokenSize() * token.size / 2;
    mousePos = toAbsoluteCanvasPosition(mousePos);
    const { x: tokenX, y: tokenY } = toAbsoluteCanvasPosition({ x: token.x, y: token.y });
    console.log('Checking token:', token.id, 'at position:', tokenX, tokenY, 'with size:', tokenSize, mousePos);
    //const relativeTokenWidth = tokenSize / canvas_container.width;
    //const relativeTokenHeight = tokenSize / canvas_container.height;
    return (
        mousePos.x > tokenX - tokenSize &&
        mousePos.x < tokenX + tokenSize * 2 &&
        mousePos.y > tokenY - tokenSize &&
        mousePos.y < tokenY + tokenSize * 2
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
            width: canvas_container.width,
            height: canvas_container.height,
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
    tokenGroups.clear();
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
                width: canvas_container.width,
                height: canvas_container.height,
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
                    width: canvas_container.width,
                    height: canvas_container.height,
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
    drawAllDrawings();
}

function drawGrid() {
    const tokenSize = getTokenSize();
    const width = canvas_container.width;
    const height = canvas_container.height;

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
        const abs = { x: -tokenSize / 2, y: -tokenSize / 2 };
        const tokenImg = new Konva.Image({
            image: token.img,
            x: abs.x,
            y: abs.y,
            width: tokenSize,
            height: tokenSize,
        });
        tokenGroup.add(tokenImg);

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
        layer.add(tokenGroup);

        tokenGroups.set(token.id, { "group": tokenGroup, "layer": layer, "cross": cross });
        drawToken(token);
    } else {
        console.log('Image not loaded yet:', token.img.src);
    }
}

export function drawToken(token) {
    const tokenData = tokenGroups.get(token.id);
    if (tokenData) {
        const shouldBeInLayer = token.hidden ? underFogLayer : overFogLayer;
        if (tokenData.layer !== shouldBeInLayer) {
            tokenData.group.moveTo(shouldBeInLayer);
            tokenData.layer.draw();
            tokenData.layer = shouldBeInLayer;
        }
        tokenData.cross.visible(token.dead);

        if (token.size != tokenData.group.scaleX()) {
            tokenData.group.scale({ x: token.size, y: token.size });
        }

        const tokenSize = getTokenSize();
        const offset = (tokenSize * token.size) / 4;

        if (token.rotation % 360 != tokenData.group.rotation()) {
            tokenData.group.rotation(token.rotation);
        }
        let position = toAbsoluteCanvasPosition({ x: token.x, y: token.y });
        position.x += offset;
        position.y += offset;
        tokenData.group.position(position);
        tokenData.layer.draw();
    } else {
        addTokenToLayer(token, token.hidden ? underFogLayer : overFogLayer);
    }
}