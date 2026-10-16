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

// Zoom configuration
const ZOOM_CONFIG = {
    MIN_ZOOM: 0.5,
    MAX_ZOOM: 3,
    ZOOM_STEP: 0.1,
    WHEEL_ZOOM_SPEED: 0.05,
};

export let currentZoom = 1;
let isPanning = false;
let panStartPos = null;

export function resizeCanvas() {
    const old_width = canvas_container.width;
    const old_height = canvas_container.height;
    canvas_container.width = window.innerWidth - 20;
    if (background.complete) {
        canvas_container.height = canvas_container.width / background.width * background.height;
    } else {
        canvas_container.height = window.innerHeight - titleHeight * 2;
    }
    if (old_width !== canvas_container.width || old_height !== canvas_container.height) {
        setupKonva();
    }
}

let backgroundLayer, fogLayer, underFogLayer, overFogLayer;
export let overlayLayer;
export let brushLayer;
export let stage;

function setupKonva() {
    // If stage already exists, just resize it
    if (stage) {
        stage.width(canvas_container.width);
        stage.height(canvas_container.height);
        stage.batchDraw();
        return;
    }

    // Only create a new stage if one doesn't exist
    stage = new Konva.Stage({
        container: 'canvas-container',
        width: canvas_container.width,
        height: canvas_container.height,
    });
    backgroundLayer = new Konva.Layer();
    underFogLayer = new Konva.Layer();
    fogLayer = new Konva.Layer();
    brushLayer = new Konva.Layer();
    overFogLayer = new Konva.Layer();
    overlayLayer = new Konva.Layer();
    stage.add(backgroundLayer);
    stage.add(underFogLayer);
    stage.add(fogLayer);
    stage.add(brushLayer);
    stage.add(overFogLayer);
    stage.add(overlayLayer);

    setupZoomControls();
}

function setupZoomControls() {
    // Mouse wheel zoom
    canvas_container.addEventListener('wheel', handleMouseWheelZoom, { passive: false });

    // Touch pinch zoom
    canvas_container.addEventListener('touchmove', handleTouchPinch, { passive: false });

    // Keyboard shortcuts
    document.addEventListener('keydown', handleKeyboardZoom);
}

function handleMouseWheelZoom(e) {
    e.preventDefault();

    const mousePos = stage.getPointerPosition();
    const oldZoom = currentZoom;

    // Zoom in/out based on wheel direction
    const zoomChange = e.deltaY > 0 ? -ZOOM_CONFIG.WHEEL_ZOOM_SPEED : ZOOM_CONFIG.WHEEL_ZOOM_SPEED;
    const newZoom = Math.max(
        ZOOM_CONFIG.MIN_ZOOM,
        Math.min(ZOOM_CONFIG.MAX_ZOOM, currentZoom + zoomChange)
    );

    if (newZoom === currentZoom) return;

    currentZoom = newZoom;
    applyZoom(mousePos, oldZoom, newZoom);
}

function handleTouchPinch(e) {
    if (e.touches.length !== 2) return;

    e.preventDefault();

    const touch1 = e.touches[0];
    const touch2 = e.touches[1];

    const distance = Math.hypot(
        touch1.clientX - touch2.clientX,
        touch1.clientY - touch2.clientY
    );

    if (!window.lastPinchDistance) {
        window.lastPinchDistance = distance;
        return;
    }

    const oldZoom = currentZoom;
    const zoomChange = (distance - window.lastPinchDistance) * 0.005; // Sensitivity factor
    const newZoom = Math.max(
        ZOOM_CONFIG.MIN_ZOOM,
        Math.min(ZOOM_CONFIG.MAX_ZOOM, currentZoom + zoomChange)
    );

    if (newZoom !== currentZoom) {
        const midX = (touch1.clientX + touch2.clientX) / 2;
        const midY = (touch1.clientY + touch2.clientY) / 2;
        const rect = canvas_container.getBoundingClientRect();
        const centerPos = {
            x: midX - rect.left,
            y: midY - rect.top
        };

        currentZoom = newZoom;
        applyZoom(centerPos, oldZoom, newZoom);
    }

    window.lastPinchDistance = distance;
}

function handleTouchEnd(e) {
    window.lastPinchDistance = null;
}

function handleKeyboardZoom(e) {
    if (e.ctrlKey || e.metaKey) {
        const oldZoom = currentZoom;
        let newZoom = currentZoom;

        if (e.key === '+' || e.key === '=') {
            e.preventDefault();
            newZoom = Math.min(ZOOM_CONFIG.MAX_ZOOM, currentZoom + ZOOM_CONFIG.ZOOM_STEP);
        } else if (e.key === '-' || e.key === '_') {
            e.preventDefault();
            newZoom = Math.max(ZOOM_CONFIG.MIN_ZOOM, currentZoom - ZOOM_CONFIG.ZOOM_STEP);
        } else if (e.key === '0') {
            e.preventDefault();
            newZoom = 1; // Reset zoom
        }

        if (newZoom !== oldZoom) {
            currentZoom = newZoom;
            const centerPos = {
                x: canvas_container.width / 2,
                y: canvas_container.height / 2
            };
            applyZoom(centerPos, oldZoom, newZoom);
        }
    }
}

function applyZoom(centerPos, oldZoom, newZoom) {
    // Calculate the position in the old coordinate system
    const oldPos = stage.getAbsolutePosition();

    // Adjust scale to maintain center point during zoom
    if (centerPos) {
        const posX = (centerPos.x - oldPos.x) / oldZoom;
        const posY = (centerPos.y - oldPos.y) / oldZoom;

        const newAbsPos = {
            x: centerPos.x - posX * newZoom,
            y: centerPos.y - posY * newZoom,
        };

        stage.position(newAbsPos);
    }

    stage.scale({ x: newZoom, y: newZoom });
    stage.batchDraw();
}

export function zoomToFit() {
    const padding = 0.1;
    const scaleX = (canvas_container.width * (1 - padding)) / stage.width();
    const scaleY = (canvas_container.height * (1 - padding)) / stage.height();
    currentZoom = Math.min(scaleX, scaleY, ZOOM_CONFIG.MAX_ZOOM);

    stage.scale({ x: currentZoom, y: currentZoom });
    stage.position({ x: 0, y: 0 });
    stage.batchDraw();
}

export function resetZoom() {
    currentZoom = 1;
    stage.scale({ x: 1, y: 1 });
    stage.position({ x: 0, y: 0 });
    stage.batchDraw();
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
    return (
        mousePos.x > tokenX - tokenSize &&
        mousePos.x < tokenX + tokenSize * 2 &&
        mousePos.y > tokenY - tokenSize &&
        mousePos.y < tokenY + tokenSize * 2
    );
}

export function drawOverlay() {
    overlayLayer.destroyChildren();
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
        fog.src = '/api/fog_of_war?' + Date.now();
    } else {
        fogLayer.destroyChildren();
        fogImage = null;
    }
}

export function drawAll() {
    resizeCanvas();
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

        if (token.rotation % 360 != tokenData.group.rotation()) {
            tokenData.group.rotation(token.rotation);
        }
        let position = toAbsoluteCanvasPosition({ x: token.x, y: token.y });
        position.x;
        position.y;
        tokenData.group.position(position);
        tokenData.layer.draw();
    } else {
        addTokenToLayer(token, token.hidden ? underFogLayer : overFogLayer);
    }
}

// Clean up touch events
document.addEventListener('touchend', handleTouchEnd);
