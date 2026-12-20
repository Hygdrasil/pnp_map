import 'https://cdn.jsdelivr.net/npm/konva@10.2.0/konva.min.js';

export const canvas_container = document.getElementById('canvas-container');
const map_viewport = document.getElementById('map-viewport');
export const mapBounds = { x: 0, y: 0, width: 1, height: 1 };

import {
    tokens,
    background,
    fog,
    isDead,
} from './images.js';

import {
    activeTokenMoves,
} from './token_moves.js';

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

import {
    isTokenAnimating,
} from './token_animation.js';

export const tokenGroups = new Map();
const tokenPulses = new Map();
let selectedInitiativeTokenId = null;
const TOKEN_PULSE_FRAME_INTERVAL = 1000 / 30;
let tokenPulseFrame;
let lastTokenPulseRender = 0;

// Zoom configuration
const ZOOM_CONFIG = {
    MIN_ZOOM: 0.2,
    MAX_ZOOM: 4,
    ZOOM_STEP: 1.2,
    WHEEL_ZOOM_SPEED: 0.001,
};

export let currentZoom = 1;

export function resizeCanvas() {
    const old_width = canvas_container.width;
    const old_height = canvas_container.height;
    const oldBounds = { ...mapBounds };
    const availableWidth = Math.max(1, map_viewport.clientWidth || window.innerWidth - 20);
    const availableHeight = Math.max(1, map_viewport.clientHeight || window.innerHeight - 100);
    const hasMapSize = background.complete && background.naturalWidth > 0 && background.naturalHeight > 0;
    const mapWidth = hasMapSize ? background.naturalWidth : 1000;
    const mapHeight = hasMapSize ? background.naturalHeight : 1000;
    const fitScale = Math.min(availableWidth / mapWidth, availableHeight / mapHeight);
    mapBounds.width = Math.max(1, mapWidth * fitScale);
    mapBounds.height = Math.max(1, mapHeight * fitScale);
    mapBounds.x = (availableWidth - mapBounds.width) / 2;
    mapBounds.y = (availableHeight - mapBounds.height) / 2;
    canvas_container.width = availableWidth;
    canvas_container.height = availableHeight;
    canvas_container.style.width = `${availableWidth}px`;
    canvas_container.style.height = `${availableHeight}px`;
    const mapBoundsChanged = Math.abs(oldBounds.x - mapBounds.x) > 0.1
        || Math.abs(oldBounds.y - mapBounds.y) > 0.1
        || Math.abs(oldBounds.width - mapBounds.width) > 0.1
        || Math.abs(oldBounds.height - mapBounds.height) > 0.1;
    if (old_width !== canvas_container.width || old_height !== canvas_container.height || mapBoundsChanged) {
        setupKonva();
    }
}

let backgroundLayer, fogLayer, underFogPulseLayer, underFogLayer;
let overFogPulseLayer, overFogLayer, movementLayer;
export let overlayLayer;
export let brushLayer;
export let stage;

function setupKonva() {
    // If stage already exists, just resize it
    if (stage) {
        stage.width(canvas_container.width);
        stage.height(canvas_container.height);
        currentZoom = 1;
        stage.scale({ x: 1, y: 1 });
        stage.position({ x: 0, y: 0 });
        stage.batchDraw();
        updateZoomLevel();
        return;
    }

    // Only create a new stage if one doesn't exist
    stage = new Konva.Stage({
        container: 'canvas-container',
        width: canvas_container.width,
        height: canvas_container.height,
    });
    backgroundLayer = new Konva.Layer();
    underFogPulseLayer = new Konva.Layer({ listening: false });
    underFogLayer = new Konva.Layer();
    fogLayer = new Konva.Layer();
    brushLayer = new Konva.Layer();
    overFogPulseLayer = new Konva.Layer({ listening: false });
    overFogLayer = new Konva.Layer();
    movementLayer = new Konva.Layer();
    overlayLayer = new Konva.Layer();
    stage.add(backgroundLayer);
    stage.add(underFogPulseLayer);
    stage.add(underFogLayer);
    stage.add(fogLayer);
    stage.add(brushLayer);
    stage.add(overFogPulseLayer);
    stage.add(overFogLayer);
    stage.add(movementLayer);
    stage.add(overlayLayer);

    setupZoomControls();
}

function startTokenPulseAnimation() {
    if (tokenPulseFrame === undefined) {
        tokenPulseFrame = requestAnimationFrame(animateTokenPulses);
    }
}

function animateTokenPulses(timestamp) {
    if (tokenPulses.size === 0) {
        tokenPulseFrame = undefined;
        return;
    }

    tokenPulseFrame = requestAnimationFrame(animateTokenPulses);
    if (timestamp - lastTokenPulseRender < TOKEN_PULSE_FRAME_INTERVAL) return;

    lastTokenPulseRender = timestamp;
    const time = timestamp / 1000;
    const pulse = (Math.sin(time * Math.PI * 2 * 0.4) + 1) / 2;
    const expansion = 4 + pulse * 8;

    for (const [tokenId, { node, baseSize }] of tokenPulses) {
        const isSelected = tokenId === selectedInitiativeTokenId;
        node.setAttrs({
            radius: baseSize / 2 + (isSelected ? 6 + pulse * 12 : expansion),
            opacity: isSelected ? 0.45 + pulse * 0.5 : 0.25 + pulse * 0.65,
            strokeWidth: isSelected ? 3 + pulse * 2 : 2 + pulse * 1.5,
        });
    }

    underFogPulseLayer.batchDraw();
    overFogPulseLayer.batchDraw();
}

function setupZoomControls() {
    // Mouse wheel zoom
    canvas_container.addEventListener('wheel', handleMouseWheelZoom, { passive: false });

    // Touch pinch zoom
    canvas_container.addEventListener('touchmove', handleTouchPinch, { passive: false });

    // Keyboard shortcuts
    document.addEventListener('keydown', handleKeyboardZoom);

    document.getElementById('zoom-in')?.addEventListener('click', () => zoomBy(ZOOM_CONFIG.ZOOM_STEP));
    document.getElementById('zoom-out')?.addEventListener('click', () => zoomBy(1 / ZOOM_CONFIG.ZOOM_STEP));
    document.getElementById('zoom-level')?.addEventListener('click', resetZoom);
    updateZoomLevel();
}

function handleMouseWheelZoom(e) {
    e.preventDefault();

    const rect = canvas_container.getBoundingClientRect();
    const deltaMultiplier = e.deltaMode === WheelEvent.DOM_DELTA_LINE
        ? 16
        : e.deltaMode === WheelEvent.DOM_DELTA_PAGE
            ? rect.height
            : 1;
    const delta = e.deltaY * deltaMultiplier;
    const pointerPosition = {
        x: (e.clientX - rect.left) * stage.width() / rect.width,
        y: (e.clientY - rect.top) * stage.height() / rect.height,
    };

    zoomTo(currentZoom * Math.exp(-delta * ZOOM_CONFIG.WHEEL_ZOOM_SPEED), pointerPosition);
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

    const midX = (touch1.clientX + touch2.clientX) / 2;
    const midY = (touch1.clientY + touch2.clientY) / 2;
    const rect = canvas_container.getBoundingClientRect();
    const centerPos = {
        x: (midX - rect.left) * stage.width() / rect.width,
        y: (midY - rect.top) * stage.height() / rect.height,
    };

    zoomTo(currentZoom * distance / window.lastPinchDistance, centerPos);

    window.lastPinchDistance = distance;
}

function handleTouchEnd(e) {
    window.lastPinchDistance = null;
}

function handleKeyboardZoom(e) {
    if (e.ctrlKey || e.metaKey) {
        let zoomFactor = 1;

        if (e.key === '+' || e.key === '=') {
            e.preventDefault();
            zoomFactor = ZOOM_CONFIG.ZOOM_STEP;
        } else if (e.key === '-' || e.key === '_') {
            e.preventDefault();
            zoomFactor = 1 / ZOOM_CONFIG.ZOOM_STEP;
        } else if (e.key === '0') {
            e.preventDefault();
            resetZoom();
        }

        if (zoomFactor !== 1) {
            zoomBy(zoomFactor);
        }
    }
}

function zoomBy(factor) {
    zoomTo(currentZoom * factor, {
        x: stage.width() / 2,
        y: stage.height() / 2,
    });
}

function zoomTo(requestedZoom, centerPos) {
    const newZoom = Math.max(
        ZOOM_CONFIG.MIN_ZOOM,
        Math.min(ZOOM_CONFIG.MAX_ZOOM, requestedZoom)
    );

    if (Math.abs(newZoom - currentZoom) < 0.0001) return;

    const oldZoom = currentZoom;
    currentZoom = newZoom;
    applyZoom(centerPos, oldZoom, newZoom);
    updateZoomLevel();
}

function updateZoomLevel() {
    map_viewport.classList.toggle('can-pan', currentZoom > 1);
    const zoomLevel = document.getElementById('zoom-level');
    if (zoomLevel) {
        zoomLevel.textContent = `${Math.round(currentZoom * 100)}%`;
        zoomLevel.setAttribute('aria-label', `Reset zoom, currently ${Math.round(currentZoom * 100)} percent`);
    }
    const zoomOut = document.getElementById('zoom-out');
    const zoomIn = document.getElementById('zoom-in');
    if (zoomOut) zoomOut.disabled = currentZoom <= ZOOM_CONFIG.MIN_ZOOM;
    if (zoomIn) zoomIn.disabled = currentZoom >= ZOOM_CONFIG.MAX_ZOOM;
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
    clampStagePosition();
    stage.batchDraw();
}

function clampStagePosition() {
    if (!stage) return;

    const position = stage.position();
    const clampAxis = (offset, dimension, mapOffset, mapDimension) => {
        const scaledMapDimension = mapDimension * currentZoom;
        if (scaledMapDimension <= dimension) {
            return (dimension - scaledMapDimension) / 2 - mapOffset * currentZoom;
        }
        const minimumOffset = dimension - (mapOffset + mapDimension) * currentZoom;
        const maximumOffset = -mapOffset * currentZoom;
        return Math.max(minimumOffset, Math.min(maximumOffset, offset));
    };

    stage.position({
        x: clampAxis(position.x, stage.width(), mapBounds.x, mapBounds.width),
        y: clampAxis(position.y, stage.height(), mapBounds.y, mapBounds.height),
    });
}

export function panStageBy(deltaX, deltaY) {
    if (!stage || currentZoom <= 1) return;

    const position = stage.position();
    stage.position({ x: position.x + deltaX, y: position.y + deltaY });
    clampStagePosition();
    stage.batchDraw();
}

export function zoomToFit() {
    resetZoom();
}

export function resetZoom() {
    currentZoom = 1;
    stage.scale({ x: 1, y: 1 });
    stage.position({ x: 0, y: 0 });
    stage.batchDraw();
    updateZoomLevel();
}

export function toRelativeCanvasPosition(absPosition) {
    return {
        x: (absPosition.x - mapBounds.x) / mapBounds.width,
        y: (absPosition.y - mapBounds.y) / mapBounds.height
    };
}

export function toAbsoluteCanvasPosition(relativePosition) {
    return {
        x: mapBounds.x + relativePosition.x * mapBounds.width,
        y: mapBounds.y + relativePosition.y * mapBounds.height
    };
}

export function clampTokenPosition(relativePosition, tokenScale = 1) {
    const halfTokenSize = getTokenSize() * Math.max(0, Number(tokenScale) || 0) / 2;
    const clampAxis = (value, dimension) => {
        const margin = Math.min(0.5, halfTokenSize / dimension);
        const position = Number.isFinite(value) ? value : 0.5;
        return Math.max(margin, Math.min(1 - margin, position));
    };

    return {
        x: clampAxis(relativePosition.x, mapBounds.width),
        y: clampAxis(relativePosition.y, mapBounds.height),
    };
}

export function getGridCellAtPosition(relativePosition) {
    const gridPosition = getGridCoordinatesAtPosition(relativePosition);
    return {
        column: Math.floor(gridPosition.column),
        row: Math.floor(gridPosition.row),
    };
}

export function getGridCoordinatesAtPosition(relativePosition) {
    const position = toAbsoluteCanvasPosition(relativePosition);
    const gridSize = getTokenSize();
    return {
        column: (position.x - mapBounds.x) / gridSize,
        row: (position.y - mapBounds.y) / gridSize,
    };
}

function getGridCellCenter(cell) {
    const gridSize = getTokenSize();
    return {
        x: mapBounds.x + (cell.column + 0.5) * gridSize,
        y: mapBounds.y + (cell.row + 0.5) * gridSize,
    };
}

export function isHoveringToken(token, mousePos) {
    if (mousePos.x < 0 || mousePos.x > 1 || mousePos.y < 0 || mousePos.y > 1) return false;
    const tokenSize = getTokenSize() * token.size / 2;
    mousePos = toAbsoluteCanvasPosition(mousePos);
    const { x: tokenX, y: tokenY } = toAbsoluteCanvasPosition({ x: token.x, y: token.y });
    return (
        mousePos.x > tokenX - tokenSize &&
        mousePos.x < tokenX + tokenSize &&
        mousePos.y > tokenY - tokenSize &&
        mousePos.y < tokenY + tokenSize
    );
}

export function drawOverlay() {
    if (!overlayLayer) return;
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

    overlayLayer.draw();
}

const movementColors = [
    '#ffd54a', '#58d68d', '#5dade2', '#f1948a', '#af7ac5', '#48c9b0',
    '#ff8a65', '#7986cb', '#dce775', '#4db6ac', '#f06292', '#aed581',
];

function colorForMover(moverId) {
    let hash = 0;
    for (const character of moverId) {
        hash = (hash * 31 + character.charCodeAt(0)) | 0;
    }
    return movementColors[Math.abs(hash) % movementColors.length];
}

export function drawTokenMoves() {
    if (!movementLayer) return;
    movementLayer.destroyChildren();

    for (const [moverId, move] of activeTokenMoves) {
        const token = tokens.get(move.token_id);
        if (!token || !token.img.complete || (token.hidden && !gm_mode)) continue;

        const color = colorForMover(moverId);
        const centers = (move.path || []).map(getGridCellCenter);
        if (centers.length > 1) {
            movementLayer.add(new Konva.Line({
                points: centers.flatMap(center => [center.x, center.y]),
                stroke: color,
                strokeWidth: 2,
                dash: [2, 5],
                lineCap: 'round',
                shadowColor: '#111111',
                shadowBlur: 3,
                shadowOpacity: 0.9,
                listening: false,
            }));

            const middleIndex = (centers.length - 1) / 2;
            const lowerIndex = Math.floor(middleIndex);
            const upperIndex = Math.ceil(middleIndex);
            const labelPosition = {
                x: (centers[lowerIndex].x + centers[upperIndex].x) / 2,
                y: (centers[lowerIndex].y + centers[upperIndex].y) / 2,
            };
            const label = new Konva.Text({
                text: `${(centers.length - 1) * 5} ft`,
                fontFamily: 'Arial, sans-serif',
                fontSize: 14,
                fontStyle: 'bold',
                fill: '#ffffff',
                padding: 4,
                listening: false,
            });
            const labelX = labelPosition.x - label.width() / 2;
            const labelY = labelPosition.y - label.height() - 6;
            movementLayer.add(new Konva.Rect({
                x: labelX,
                y: labelY,
                width: label.width(),
                height: label.height(),
                fill: 'rgba(0, 0, 0, 0.82)',
                stroke: color,
                strokeWidth: 1,
                cornerRadius: 4,
                opacity: 0.9,
                listening: false,
            }));
            label.position({ x: labelX, y: labelY });
            movementLayer.add(label);
        }

        const position = toAbsoluteCanvasPosition({ x: move.x, y: move.y });
        const size = getTokenSize() * token.size;
        const ghost = new Konva.Group({
            x: position.x,
            y: position.y,
            rotation: token.rotation,
            opacity: 0.48,
            listening: false,
        });
        ghost.add(new Konva.Image({
            image: token.img,
            x: -size / 2,
            y: -size / 2,
            width: size,
            height: size,
        }));
        if (isDead(token)) {
            ghost.add(new Konva.Line({
                points: [-size / 2, -size / 2, size / 2, size / 2],
                stroke: '#8B4513',
                strokeWidth: size / 10,
            }));
            ghost.add(new Konva.Line({
                points: [size / 2, -size / 2, -size / 2, size / 2],
                stroke: '#8B4513',
                strokeWidth: size / 10,
            }));
        }
        movementLayer.add(ghost);
    }
    movementLayer.draw();
}

export async function drawBackground() {
    backgroundLayer.destroyChildren();
    if (background.complete) {
        const bgImg = new Konva.Image({
            image: background,
            x: mapBounds.x,
            y: mapBounds.y,
            width: mapBounds.width,
            height: mapBounds.height,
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
    underFogPulseLayer.destroyChildren();
    underFogLayer.destroyChildren();
    overFogPulseLayer.destroyChildren();
    overFogLayer.destroyChildren();
    tokenGroups.clear();
    tokenPulses.clear();
    for (const token of tokens.values()) {
        if (token.hidden) {
            addTokenToLayer(token, underFogLayer);
        } else {
            addTokenToLayer(token, overFogLayer);
        }
    }
    drawTokenMoves();
}

let fogImage;
export function drawFogInitial() {
    fogLayer.destroyChildren();
    if (fogEnabled) {
        if (fog.complete) {
            fogImage = new Konva.Image({
                image: fog,
                x: mapBounds.x,
                y: mapBounds.y,
                width: mapBounds.width,
                height: mapBounds.height,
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
                    x: mapBounds.x,
                    y: mapBounds.y,
                    width: mapBounds.width,
                    height: mapBounds.height,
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
    const { x: mapX, y: mapY, width, height } = mapBounds;

    for (let x = 0; x <= width; x += tokenSize) {
        const line = new Konva.Line({
            points: [mapX + x, mapY, mapX + x, mapY + height],
            stroke: '#8B4513',
            strokeWidth: 1,
        });
        backgroundLayer.add(line);
    }
    for (let y = 0; y <= height; y += tokenSize) {
        const line = new Konva.Line({
            points: [mapX, mapY + y, mapX + width, mapY + y],
            stroke: '#8B4513',
            strokeWidth: 1,
        });
        backgroundLayer.add(line);
    }
}

function updateTokenPulse(token, tokenData) {
    const isSelected = token.id === selectedInitiativeTokenId;
    const shouldPulseBeInLayer = isSelected
        ? overFogPulseLayer
        : token.hidden ? underFogPulseLayer : overFogPulseLayer;
    if (tokenData.pulseLayer !== shouldPulseBeInLayer) {
        const previousPulseLayer = tokenData.pulseLayer;
        tokenData.pulse.moveTo(shouldPulseBeInLayer);
        tokenData.pulseLayer = shouldPulseBeInLayer;
        previousPulseLayer.batchDraw();
    }

    const pulseColor = isSelected ? '#ffbe28' : token.hidden ? '#ff3030' : '#2196ff';
    tokenData.pulse.stroke(pulseColor);
    tokenData.pulse.shadowColor(pulseColor);
}

export function setInitiativeTokenSelection(tokenId) {
    selectedInitiativeTokenId = tokenId;
    for (const token of tokens.values()) {
        const tokenData = tokenGroups.get(token.id);
        if (!tokenData) continue;
        updateTokenPulse(token, tokenData);
        tokenData.pulseLayer.batchDraw();
    }
}

function addTokenToLayer(token, layer) {
    const tokenSize = getTokenSize();
    if (token.img.complete) {
        const tokenGroup = new Konva.Group({ listening: true });
        const abs = { x: -tokenSize / 2, y: -tokenSize / 2 };
        const pulseColor = token.id === selectedInitiativeTokenId
            ? '#ffbe28'
            : token.hidden ? '#ff3030' : '#2196ff';
        const pulse = new Konva.Circle({
            x: 0,
            y: 0,
            radius: tokenSize / 2 + 8,
            stroke: pulseColor,
            strokeWidth: 3,
            opacity: 0.8,
            shadowColor: pulseColor,
            shadowBlur: 12,
            shadowOpacity: 0.8,
            listening: false,
            perfectDrawEnabled: false,
        });
        const pulseLayer = token.hidden ? underFogPulseLayer : overFogPulseLayer;
        pulseLayer.add(pulse);

        const tokenImg = new Konva.Image({
            image: token.img,
            x: abs.x,
            y: abs.y,
            width: tokenSize,
            height: tokenSize,
            listening: true,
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

        tokenGroups.set(token.id, {
            group: tokenGroup,
            layer,
            cross,
            pulse,
            pulseLayer,
        });
        updateTokenPulse(token, tokenGroups.get(token.id));
        tokenPulses.set(token.id, { node: pulse, baseSize: tokenSize });
        startTokenPulseAnimation();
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
            const previousLayer = tokenData.layer;
            tokenData.group.moveTo(shouldBeInLayer);
            tokenData.layer = shouldBeInLayer;
            previousLayer.batchDraw();
        }
        updateTokenPulse(token, tokenData);
        tokenData.cross.visible(isDead(token));

        if (token.size != tokenData.group.scaleX()) {
            tokenData.group.scale({ x: token.size, y: token.size });
            tokenData.pulse.scale({ x: token.size, y: token.size });
        }

        const tokenSize = getTokenSize();

        if (token.rotation % 360 != tokenData.group.rotation()) {
            tokenData.group.rotation(token.rotation);
        }
        if (!isTokenAnimating(token.id)) {
            const position = toAbsoluteCanvasPosition({ x: token.x, y: token.y });
            tokenData.group.position(position);
            tokenData.pulse.position(position);
        }
        tokenData.layer.batchDraw();
        tokenData.pulseLayer.batchDraw();
    } else {
        addTokenToLayer(token, token.hidden ? underFogLayer : overFogLayer);
    }
}

// Clean up touch events
document.addEventListener('touchend', handleTouchEnd);
