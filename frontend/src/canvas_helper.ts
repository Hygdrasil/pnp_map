import { appPath } from './api.js';
import { requireElement } from './dom.js';
import { clampTokenPosition as clampToken, gridCell, gridCellCenter, gridCoordinates, isPointInsideToken, normalizeArea, toAbsolutePosition, toRelativePosition } from './geometry.js';
import type { GridPosition, Point, TokenImage, TokenGroupData, TokenPulseData, ViewportBounds } from './types.js';
import type KonvaNamespace from 'konva';

export const canvas_container = requireElement('canvas-container', HTMLDivElement);
const map_viewport = requireElement('map-viewport', HTMLDivElement);
export const mapBounds: ViewportBounds = { x: 0, y: 0, width: 1, height: 1 };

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

export const tokenGroups = new Map<string, TokenGroupData>();
const tokenPulses = new Map<string, TokenPulseData>();
let selectedInitiativeTokenId: string | null = null;
const TOKEN_PULSE_FRAME_INTERVAL = 1000 / 30;
let tokenPulseFrame: number | undefined;
let lastTokenPulseRender = 0;
let canvasWidth = 1;
let canvasHeight = 1;
let zoomControlsReady = false;
let lastPinchDistance: number | null = null;

const stageInstance = new Konva.Stage({ container: canvas_container, width: 1, height: 1 });
const backgroundLayer = new Konva.Layer();
const underFogPulseLayer = new Konva.Layer({ listening: false });
const underFogLayer = new Konva.Layer();
const fogLayer = new Konva.Layer();
export const brushLayer = new Konva.Layer();
const overFogPulseLayer = new Konva.Layer({ listening: false });
const overFogLayer = new Konva.Layer();
const movementLayer = new Konva.Layer();
export const overlayLayer = new Konva.Layer();
export const stage = stageInstance;

stage.add(backgroundLayer);
stage.add(underFogPulseLayer);
stage.add(underFogLayer);
stage.add(fogLayer);
stage.add(brushLayer);
stage.add(overFogPulseLayer);
stage.add(overFogLayer);
stage.add(movementLayer);
stage.add(overlayLayer);

// Zoom configuration
const ZOOM_CONFIG = {
    MIN_ZOOM: 0.2,
    MAX_ZOOM: 4,
    ZOOM_STEP: 1.2,
    WHEEL_ZOOM_SPEED: 0.001,
};

export let currentZoom = 1;

export function resizeCanvas(): void {
    const oldWidth = canvasWidth;
    const oldHeight = canvasHeight;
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
    canvasWidth = availableWidth;
    canvasHeight = availableHeight;
    canvas_container.style.width = `${availableWidth}px`;
    canvas_container.style.height = `${availableHeight}px`;
    const mapBoundsChanged = Math.abs(oldBounds.x - mapBounds.x) > 0.1
        || Math.abs(oldBounds.y - mapBounds.y) > 0.1
        || Math.abs(oldBounds.width - mapBounds.width) > 0.1
        || Math.abs(oldBounds.height - mapBounds.height) > 0.1;
    if (oldWidth !== canvasWidth || oldHeight !== canvasHeight || mapBoundsChanged) {
        setupKonva();
    }
}

function setupKonva(): void {
    stage.width(canvasWidth);
    stage.height(canvasHeight);
    currentZoom = 1;
    stage.scale({ x: 1, y: 1 });
    stage.position({ x: 0, y: 0 });
    stage.batchDraw();
    updateZoomLevel();
    if (!zoomControlsReady) {
        setupZoomControls();
        zoomControlsReady = true;
    }
}

function startTokenPulseAnimation(): void {
    if (tokenPulseFrame === undefined) {
        tokenPulseFrame = requestAnimationFrame(animateTokenPulses);
    }
}

function animateTokenPulses(timestamp: number): void {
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

function setupZoomControls(): void {
    // Mouse wheel zoom
    canvas_container.addEventListener('wheel', handleMouseWheelZoom, { passive: false });

    // Touch pinch zoom
    canvas_container.addEventListener('touchmove', handleTouchPinch, { passive: false });
    canvas_container.addEventListener('touchend', handleTouchEnd);
    canvas_container.addEventListener('touchcancel', handleTouchEnd);

    // Keyboard shortcuts
    document.addEventListener('keydown', handleKeyboardZoom);

    document.getElementById('zoom-in')?.addEventListener('click', () => zoomBy(ZOOM_CONFIG.ZOOM_STEP));
    document.getElementById('zoom-out')?.addEventListener('click', () => zoomBy(1 / ZOOM_CONFIG.ZOOM_STEP));
    document.getElementById('zoom-level')?.addEventListener('click', resetZoom);
    updateZoomLevel();
}

function handleMouseWheelZoom(e: WheelEvent): void {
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

function handleTouchPinch(e: TouchEvent): void {
    if (e.touches.length !== 2) return;

    e.preventDefault();

    const touch1 = e.touches.item(0);
    const touch2 = e.touches.item(1);
    if (!touch1 || !touch2) return;

    const distance = Math.hypot(
        touch1.clientX - touch2.clientX,
        touch1.clientY - touch2.clientY
    );

    if (lastPinchDistance === null || lastPinchDistance === 0) {
        lastPinchDistance = distance;
        return;
    }

    const midX = (touch1.clientX + touch2.clientX) / 2;
    const midY = (touch1.clientY + touch2.clientY) / 2;
    const rect = canvas_container.getBoundingClientRect();
    const centerPos = {
        x: (midX - rect.left) * stage.width() / rect.width,
        y: (midY - rect.top) * stage.height() / rect.height,
    };

    zoomTo(currentZoom * distance / lastPinchDistance, centerPos);

    lastPinchDistance = distance;
}

function handleTouchEnd(_e: TouchEvent): void {
    lastPinchDistance = null;
}

function handleKeyboardZoom(e: KeyboardEvent): void {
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

function zoomBy(factor: number): void {
    zoomTo(currentZoom * factor, {
        x: stage.width() / 2,
        y: stage.height() / 2,
    });
}

function zoomTo(requestedZoom: number, centerPos: Point): void {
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

function updateZoomLevel(): void {
    map_viewport.classList.toggle('can-pan', currentZoom > 1);
    const zoomLevel = document.getElementById('zoom-level');
    if (zoomLevel) {
        zoomLevel.textContent = `${Math.round(currentZoom * 100)}%`;
        zoomLevel.setAttribute('aria-label', `Reset zoom, currently ${Math.round(currentZoom * 100)} percent`);
    }
    const zoomOut = document.getElementById('zoom-out');
    const zoomIn = document.getElementById('zoom-in');
    if (zoomOut instanceof HTMLButtonElement) zoomOut.disabled = currentZoom <= ZOOM_CONFIG.MIN_ZOOM;
    if (zoomIn instanceof HTMLButtonElement) zoomIn.disabled = currentZoom >= ZOOM_CONFIG.MAX_ZOOM;
}

function applyZoom(centerPos: Point, oldZoom: number, newZoom: number): void {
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

function clampStagePosition(): void {
    if (!stage) return;

    const position = stage.position();
    const clampAxis = (offset: number, dimension: number, mapOffset: number, mapDimension: number): number => {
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

export function panStageBy(deltaX: number, deltaY: number): void {
    if (!stage || currentZoom <= 1) return;

    const position = stage.position();
    stage.position({ x: position.x + deltaX, y: position.y + deltaY });
    clampStagePosition();
    stage.batchDraw();
}

export function zoomToFit(): void {
    resetZoom();
}

export function resetZoom(): void {
    currentZoom = 1;
    stage.scale({ x: 1, y: 1 });
    stage.position({ x: 0, y: 0 });
    stage.batchDraw();
    updateZoomLevel();
}

export function toRelativeCanvasPosition(absPosition: Point): Point {
    return toRelativePosition(absPosition, mapBounds);
}

export function toAbsoluteCanvasPosition(relativePosition: Point): Point {
    return toAbsolutePosition(relativePosition, mapBounds);
}

export function clampTokenPosition(relativePosition: Point, tokenScale = 1): Point {
    return clampToken(relativePosition, tokenScale, getTokenSize(), mapBounds);
}

export function getGridCellAtPosition(relativePosition: Point): GridPosition {
    return gridCell(getGridCoordinatesAtPosition(relativePosition));
}

export function getGridCoordinatesAtPosition(relativePosition: Point): GridPosition {
    return gridCoordinates(relativePosition, getTokenSize(), mapBounds);
}

function getGridCellCenter(cell: GridPosition): Point {
    return gridCellCenter(cell, getTokenSize(), mapBounds);
}

export function isHoveringToken(token: TokenImage, mousePos: Point): boolean {
    return isPointInsideToken(mousePos, token, getTokenSize(), mapBounds);
}

export function drawOverlay(): void {
    overlayLayer.destroyChildren();
    if ((mouseAction === 'defog') && defogStartPosition && lastMovePosition) {
        const area = normalizeArea({ start: defogStartPosition, end: lastMovePosition }, mapBounds);
        const rect = new Konva.Rect({
            x: area.x,
            y: area.y,
            width: area.width,
            height: area.height,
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

function colorForMover(moverId: string): string {
    let hash = 0;
    for (const character of moverId) {
        hash = (hash * 31 + character.charCodeAt(0)) | 0;
    }
    return movementColors[Math.abs(hash) % movementColors.length] ?? '#ffd54a';
}

export function drawTokenMoves(): void {
    movementLayer.destroyChildren();

    for (const [moverId, move] of activeTokenMoves) {
        const token = tokens.get(move.token_id);
        if (!token || !token.img.complete || (token.hidden && !gm_mode)) continue;

        const color = colorForMover(moverId);
        const centers = move.path.map(getGridCellCenter);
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
            const lowerCenter = centers[lowerIndex];
            const upperCenter = centers[upperIndex];
            if (!lowerCenter || !upperCenter) continue;
            const labelPosition = {
                x: (lowerCenter.x + upperCenter.x) / 2,
                y: (lowerCenter.y + upperCenter.y) / 2,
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

export async function drawBackground(): Promise<boolean> {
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

export async function drawTokens(): Promise<void> {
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

let fogImage: KonvaNamespace.Image | null = null;
export function drawFogInitial(): void {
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

export function updateFogDraw(): void {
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
        fog.src = appPath('/api/fog_of_war?') + Date.now();
    } else {
        fogLayer.destroyChildren();
        fogImage = null;
    }
}

export function drawAll(): void {
    resizeCanvas();
    drawBackground();
    drawFogInitial();
    drawTokens();
    drawOverlay();
    drawAllDrawings();
}

function drawGrid(): void {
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

function updateTokenPulse(token: TokenImage, tokenData: TokenGroupData): void {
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

export function setInitiativeTokenSelection(tokenId: string | null): void {
    selectedInitiativeTokenId = tokenId;
    for (const token of tokens.values()) {
        const tokenData = tokenGroups.get(token.id);
        if (!tokenData) continue;
        updateTokenPulse(token, tokenData);
        tokenData.pulseLayer.batchDraw();
    }
}

function addTokenToLayer(token: TokenImage, layer: KonvaNamespace.Layer): void {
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

        const tokenData: TokenGroupData = {
            group: tokenGroup,
            layer,
            cross,
            pulse,
            pulseLayer,
        };
        tokenGroups.set(token.id, tokenData);
        updateTokenPulse(token, tokenData);
        tokenPulses.set(token.id, { node: pulse, baseSize: tokenSize });
        startTokenPulseAnimation();
        drawToken(token);
    } else {
        console.log('Image not loaded yet:', token.img.src);
    }
}

export function drawToken(token: TokenImage): void {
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
