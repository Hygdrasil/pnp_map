import { isToken, postJson, appPath, getJson, isStringArray } from './api.js';
import { requireElement } from './dom.js';
import { extendGridPath } from './geometry.js';
import {
    toRelativeCanvasPosition,
    clampTokenPosition,
    getGridCellAtPosition,
    getGridCoordinatesAtPosition,
    isHoveringToken,
    drawToken,
    drawOverlay,
    stage,
    currentZoom,
    panStageBy,
    drawTokenMoves,
} from './canvas_helper.js';
import { tokens, postTokenMovePreview, addToken, handleTokenModification, tokenMouseUp } from './images.js';
import { drawMouseUp, drawMouseDown, drawMouseMove, clearDrawIndicator, cancelDraw } from './draw_helper.js';
import { fogEnabled, gm_mode } from './user_elements.js';
import { createLocalTokenMove } from './token_moves.js';
import { selectInitiativeToken } from './initiative.js';
import type { Area, GridPosition, MouseAction, MovementPoint, Point, StartMovementRequest, Token, TokenImage, TokenMoveCell } from './types.js';

interface PointerSample {
    readonly position: GridPosition;
    readonly time: number;
}

let currentToken: TokenImage | null = null;
let tokenPointerSamples: PointerSample[] = [];
let movementPoints: MovementPoint[] = [];
export let defogStartPosition: Point | null = null;
export let lastMovePosition: Point | null = null;
export let tokenMovePath: TokenMoveCell[] = [];
export let mouseAction: MouseAction = 'drag';

const canvas = requireElement('canvas-container', HTMLDivElement);
let isPanningMap = false;
// Set while a pinch is in progress, until every finger has left the screen.
let isMultiTouch = false;
let lastPanPoint: Point | null = null;
let currentTokenMovePosition: Point | null = null;
let tokenMovePreviewStarted = false;
let tokenMoveHeartbeat: number | null = null;

function sendLocalTokenMovePreview(
    active: boolean = true,
    token: TokenImage | null = currentToken,
    position: Point | null = currentTokenMovePosition,
    path: readonly TokenMoveCell[] = tokenMovePath,
): void {
    if (!token || !position) return;
    const preview = createLocalTokenMove(
        token.id,
        position,
        path,
        active
    );
    postTokenMovePreview(preview);
    tokenMovePreviewStarted = active;
    drawTokenMoves();
}

function stopTokenMoveHeartbeat(): void {
    if (tokenMoveHeartbeat !== null) {
        window.clearInterval(tokenMoveHeartbeat);
        tokenMoveHeartbeat = null;
    }
}

function startTokenMoveHeartbeat(): void {
    if (tokenMoveHeartbeat !== null) return;
    tokenMoveHeartbeat = window.setInterval(() => {
        if (currentToken && tokenMovePreviewStarted) sendLocalTokenMovePreview();
    }, 500);
}

function cancelCurrentTokenMove(): void {
    stopTokenMoveHeartbeat();
    if (currentToken) currentToken.isDragging = false;
    if (tokenMovePreviewStarted) sendLocalTokenMovePreview(false);
    currentToken = null;
    currentTokenMovePosition = null;
    tokenMovePath = [];
    movementPoints = [];
    tokenPointerSamples = [];
    drawTokenMoves();
}

function isMouseAction(value: string): value is MouseAction {
    return value === 'drag' || value === 'defog' || value === 'Remove' || value === 'draw' || value === 'modifyToken';
}

function updateMouseAction(selectedValue: MouseAction): void {
    cancelCurrentTokenMove();
    stopMapPan();
    if (mouseAction === 'draw' && selectedValue !== 'draw') {
        clearDrawIndicator();
    }
    mouseAction = selectedValue;
    drawOverlay();
    requireElement('draw-options', HTMLElement).style.display = selectedValue === 'draw' ? 'block' : 'none';
    requireElement('token-options', HTMLElement).style.display = selectedValue === 'modifyToken' ? 'block' : 'none';
}

for (const radio of document.querySelectorAll<HTMLInputElement>('input[name="mouseAction"]')) {
    radio.addEventListener('change', () => {
        if (radio.checked && isMouseAction(radio.value)) updateMouseAction(radio.value);
    });
}

function selectTokenAtPosition(position: Point): TokenImage | null {
    currentToken = [...tokens.values()].reverse().find(token => isHoveringToken(token, position)) ?? null;
    if (currentToken) {
        if (!currentToken.hidden || gm_mode) {
            selectInitiativeToken(currentToken.id);
            currentToken.isDragging = true;
            tokenMovePath = [getGridCellAtPosition({ x: currentToken.x, y: currentToken.y })];
            currentTokenMovePosition = { x: currentToken.x, y: currentToken.y };
            movementPoints = [{ x: currentToken.x, y: currentToken.y }];
            tokenMovePreviewStarted = false;
            tokenPointerSamples = [{
                position: getGridCoordinatesAtPosition(position),
                time: performance.now(),
            }];
            return currentToken;
        }
    }
    currentToken = null;
    currentTokenMovePosition = null;
    tokenMovePath = [];
    movementPoints = [];
    tokenPointerSamples = [];
    return null;
}

function highlightInitiativeTokenAtPosition(position: Point): void {
    const token = [...tokens.values()].reverse().find(candidate => isHoveringToken(candidate, position));
    if (token && (!token.hidden || gm_mode)) {
        selectInitiativeToken(token.id);
    }
}

function recordTokenPointerPosition(position: Point): void {
    const now = performance.now();
    tokenPointerSamples = tokenPointerSamples.filter(sample => now - sample.time <= 120);
    tokenPointerSamples.push({ position: getGridCoordinatesAtPosition(position), time: now });
}

function isRecentDiagonalMotion(columnDirection: number, rowDirection: number): boolean {
    if (tokenPointerSamples.length < 2) return false;
    const firstSample = tokenPointerSamples[0];
    const lastSample = tokenPointerSamples[tokenPointerSamples.length - 1];
    if (!firstSample || !lastSample) return false;
    const first = firstSample.position;
    const last = lastSample.position;
    const columnDelta = last.column - first.column;
    const rowDelta = last.row - first.row;
    const columnDistance = Math.abs(columnDelta);
    const rowDistance = Math.abs(rowDelta);

    return columnDelta * columnDirection > 0
        && rowDelta * rowDirection > 0
        && columnDistance > 0
        && rowDistance > 0
        && columnDistance / rowDistance >= 0.5
        && columnDistance / rowDistance <= 2;
}

function appendTokenMovePathTo(nextCell: TokenMoveCell): void {
    const previousCell = tokenMovePath[tokenMovePath.length - 2];
    const columnDirection = previousCell ? nextCell.column - previousCell.column : 0;
    const rowDirection = previousCell ? nextCell.row - previousCell.row : 0;
    const recentDiagonalMotion = Math.abs(columnDirection) === 1
        && Math.abs(rowDirection) === 1
        && isRecentDiagonalMotion(columnDirection, rowDirection);
    tokenMovePath = extendGridPath(tokenMovePath, nextCell, recentDiagonalMotion);
}

function startMapPan(clientX: number, clientY: number): void {
    isPanningMap = true;
    lastPanPoint = { x: clientX, y: clientY };
    requireElement('map-viewport', HTMLElement).classList.add('is-panning');
}

function moveMapPan(clientX: number, clientY: number): void {
    if (!isPanningMap || !lastPanPoint) return;
    const rect = canvas.getBoundingClientRect();
    const scaleX = rect.width ? stage.width() / rect.width : 1;
    const scaleY = rect.height ? stage.height() / rect.height : 1;
    panStageBy((clientX - lastPanPoint.x) * scaleX, (clientY - lastPanPoint.y) * scaleY);
    lastPanPoint = { x: clientX, y: clientY };
}

function stopMapPan(): void {
    isPanningMap = false;
    lastPanPoint = null;
    requireElement('map-viewport', HTMLElement).classList.remove('is-panning');
}

function onTouchStart(position: Point): boolean {
    switch (mouseAction) {
        case 'drag':
            return selectTokenAtPosition(position) !== null;
        case 'defog':
            defogStartPosition = position;
            return true;
        case 'Remove':
            return selectTokenAtPosition(position) !== null;
        case 'draw':
            lastMovePosition = position;
            drawMouseDown(position);
            return true;
        case 'modifyToken':
            return true;
        default: return false;
    }
}

function onTouchMove(position: Point): boolean {
    switch (mouseAction) {
        case 'drag':
            return moveSelectedToken(position);
        case 'defog':
            lastMovePosition = position;
            drawOverlay();
            return true;
        case 'draw':
            lastMovePosition = position;
            drawMouseMove(position);
            return true;
        case 'modifyToken':
            return true;
        case 'Remove':
            return false;
        default:
            return true;
    }
}

async function onTouchEnd(position: Point): Promise<boolean> {
    switch (mouseAction) {
        case 'drag':
            return await releaseSelectedToken();
        case 'defog':
            if (defogStartPosition) {
                const area = { start: defogStartPosition, end: position };
                await updateFogOfWar(area);
                defogStartPosition = null;
                return true;
            }
            return false;
        case 'draw':
            drawMouseUp(position);
            return true;
        case 'modifyToken':
            highlightInitiativeTokenAtPosition(position);
            tokenMouseUp(position);
            return true;
        case 'Remove': {
            const clickedToken = currentToken;
            const releasedToken = selectTokenAtPosition(position);
            if (!clickedToken && releasedToken) {
                selectInitiativeToken(releasedToken.id);
            }
            if (clickedToken === releasedToken && clickedToken) {
                selectInitiativeToken(clickedToken.id);
                clickedToken.isDragging = false;
                currentToken = null;
                return await handleTokenModification(clickedToken, 'Remove');
            }
            return false;
        }
    }
}
function moveSelectedToken(mousePosition: Point): boolean {
    if (currentToken && currentToken.isDragging) {
        currentTokenMovePosition = clampTokenPosition(mousePosition, currentToken.size);
        recordTokenPointerPosition(currentTokenMovePosition);
        appendTokenMovePathTo(getGridCellAtPosition(currentTokenMovePosition));
        const last = movementPoints[movementPoints.length - 1];
        if (!last) return false;
        const distance = Math.hypot(
            currentTokenMovePosition.x - last.x,
            currentTokenMovePosition.y - last.y
        );
        if (distance > 0.001) {
            movementPoints.push({
                x: currentTokenMovePosition.x,
                y: currentTokenMovePosition.y,
            });
        }
        sendLocalTokenMovePreview();
        startTokenMoveHeartbeat();
        return true;
    }
    return false;
}

async function releaseSelectedToken(): Promise<boolean> {
    if (!currentToken) return false;

    const token = currentToken;
    token.isDragging = false;
    selectInitiativeToken(token.id);
    stopTokenMoveHeartbeat();

    const finalPosition = currentTokenMovePosition;
    if (!finalPosition) {
        cancelCurrentTokenMove();
        return false;
    }

    const path = [...movementPoints];
    const last = path[path.length - 1];
    if (!last || last.x !== finalPosition.x || last.y !== finalPosition.y) {
        path.push(finalPosition);
    }

    currentToken = null;

    try {
        if (path.length < 2) return true;

        // Keep the request within the server's 512 point limit while retaining
        // both ends of a long sampled path.
        const sampledPath: MovementPoint[] = [];
        const sampleCount = Math.min(512, path.length);
        for (let index = 0; index < sampleCount; index += 1) {
            const pointIndex = sampleCount === path.length
                ? index
                : Math.round(index * (path.length - 1) / (sampleCount - 1));
            const sample = path[pointIndex];
            if (sample) sampledPath.push(sample);
        }
        const distanceInSquares = sampledPath.slice(1).reduce((sum, point, index) => {
            const previousPoint = sampledPath[index];
            if (!previousPoint) return sum;
            const previousGridPosition = getGridCoordinatesAtPosition(previousPoint);
            const gridPosition = getGridCoordinatesAtPosition(point);
            return sum + Math.hypot(
                gridPosition.column - previousGridPosition.column,
                gridPosition.row - previousGridPosition.row
            );
        }, 0);
        const duration = Math.min(30_000, Math.max(1, Math.round(distanceInSquares * 40)));

        const request: StartMovementRequest = {
            token_id: token.id,
            path: sampledPath,
            duration_ms: duration,
        };
        await postJson(appPath('/api/movement/start'), request);
    } catch (error) {
        console.error('Movement failed:', error);
        drawToken(token);
    } finally {
        if (tokenMovePreviewStarted) {
            sendLocalTokenMovePreview(false, token, finalPosition);
        }
        currentTokenMovePosition = null;
        tokenMovePath = [];
        movementPoints = [];
        tokenPointerSamples = [];
        drawTokenMoves();
    }

    return true;
}

function getMousePos(e: MouseEvent): Point {
    return getMapPositionFromClientPoint(e.clientX, e.clientY);
}

function getMapPositionFromClientPoint(clientX: number, clientY: number): Point {
    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return { x: -1, y: -1 };

    const canvasPosition = {
        x: (clientX - rect.left) * stage.width() / rect.width,
        y: (clientY - rect.top) * stage.height() / rect.height,
    };
    const stagePosition = stage.getAbsoluteTransform().copy().invert().point(canvasPosition);
    return toRelativeCanvasPosition(stagePosition);
}


canvas.addEventListener('mousedown', (e: MouseEvent) => {
    const mousePos = getMousePos(e);
    if (mouseAction === 'drag' && e.button === 0) {
        selectTokenAtPosition(mousePos);
        if (!currentToken && currentZoom > 1) {
            startMapPan(e.clientX, e.clientY);
        }
        e.preventDefault();
        return;
    }
    e.preventDefault();
    onTouchStart(mousePos);
});

canvas.addEventListener('mousemove', (e: MouseEvent) => {
    if (isPanningMap) return;
    const mousePos = getMousePos(e);
    onTouchMove(mousePos);
});

canvas.addEventListener('mouseup', async (e: MouseEvent) => {
    if (isPanningMap) {
        stopMapPan();
        return;
    }
    const mousePos = getMousePos(e);
    await onTouchEnd(mousePos);
});

window.addEventListener('mousemove', (e: MouseEvent) => moveMapPan(e.clientX, e.clientY));
window.addEventListener('mouseup', () => {
    stopMapPan();
    if (mouseAction === 'drag' && currentToken) releaseSelectedToken();
});
window.addEventListener('blur', () => {
    stopMapPan();
    cancelCurrentTokenMove();
});

canvas.addEventListener('touchstart', (e: TouchEvent) => {
    if (e.touches.length > 1) {
        isMultiTouch = true;
        cancelCurrentTokenMove();
        stopMapPan();
        cancelDraw();
        defogStartPosition = null;
        drawOverlay();
        return;
    }
    isMultiTouch = false;
    const touchPos = getTouchPos(e);
    if (mouseAction === 'drag') {
        selectTokenAtPosition(touchPos);
        const touch = e.touches.item(0);
        if (!currentToken && currentZoom > 1 && touch) {
            startMapPan(touch.clientX, touch.clientY);
        }
        e.preventDefault();
        return;
    }
    if (onTouchStart(touchPos)) {
        e.preventDefault(); // Prevent scrolling
    }
});

canvas.addEventListener('touchmove', async (e: TouchEvent) => {
    if (isMultiTouch || e.touches.length > 1) return;
    if (isPanningMap) {
        const touch = e.touches.item(0);
        if (touch) moveMapPan(touch.clientX, touch.clientY);
        e.preventDefault();
        return;
    }
    const position = getTouchPos(e);
    if (await onTouchMove(position)) {
        e.preventDefault();
    }
});

canvas.addEventListener('touchend', async (e: TouchEvent) => {
    if (isMultiTouch || e.touches.length > 0) return;
    if (isPanningMap) {
        stopMapPan();
        e.preventDefault();
        return;
    }
    const touch = e.changedTouches.item(0);
    if (!touch) return;
    const position = getMapPositionFromClientPoint(touch.clientX, touch.clientY);

    console.log('Touch end event detected.');
    if (await onTouchEnd(position)) {
        e.preventDefault();
    }
});

canvas.addEventListener('touchcancel', () => {
    cancelCurrentTokenMove();
    stopMapPan();
    cancelDraw();
    defogStartPosition = null;
    drawOverlay();
});

canvas.addEventListener('dragover', (event: DragEvent) => {
    event.preventDefault(); // Prevent default behavior to allow drop
});

canvas.addEventListener('drop', async (event: DragEvent) => {
    event.preventDefault();
    const rect = canvas.getBoundingClientRect();
    const position = {
        x: event.clientX - rect.left,
        y: event.clientY - rect.top
    };
    const mousePos = toRelativeCanvasPosition(position);
    console.log('Drop event detected at position:', mousePos);
    const files = event.dataTransfer?.files;
    if (!files) return;

    await addTokenFiles(files, mousePos);
});

const addTokenInput = requireElement('add-token', HTMLInputElement);
const tokenDialog = requireElement('token-dialog', HTMLDialogElement);
const tokenLibrary = requireElement('token-library', HTMLDivElement);

function mapCenter(): Point {
    const rect = canvas.getBoundingClientRect();
    return getMapPositionFromClientPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
}

addTokenInput.addEventListener('change', async () => {
    const files = [...addTokenInput.files ?? []];
    addTokenInput.value = '';
    tokenDialog.close();
    await addTokenFiles(files, mapCenter());
});

requireElement('add-token-label', HTMLButtonElement).addEventListener('click', async () => {
    tokenLibrary.replaceChildren();
    tokenDialog.showModal();
    try {
        const paths = await getJson(appPath('/api/token_library'), isStringArray);
        tokenLibrary.replaceChildren(...paths.map(libraryButton));
        if (paths.length === 0) tokenLibrary.textContent = 'No tokens uploaded yet.';
    } catch (error) {
        console.error('Failed to load the token library:', error);
        tokenLibrary.textContent = 'Could not load the uploaded tokens.';
    }
});

function libraryButton(path: string): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button';
    const image = document.createElement('img');
    image.src = path;
    image.alt = path.slice(path.lastIndexOf('/') + 1);
    button.title = image.alt;
    button.append(image);
    button.addEventListener('click', async () => {
        tokenDialog.close();
        try {
            await placeToken(`/api/library_token?path=${encodeURIComponent(path)}`, null, mapCenter());
        } catch (error) {
            console.error(`Failed to add token ${path}:`, error);
            window.alert(`Could not add the token: ${error instanceof Error ? error.message : error}`);
        }
    });
    return button;
}

/** Get a new token from the server and put it onto the map. */
async function placeToken(url: string, body: File | null, mousePos: Point): Promise<void> {
    const response = await fetch(appPath(url), { method: 'POST', body });
    if (!response.ok) throw new Error(`Request failed with HTTP ${response.status}`);
    const payload: unknown = await response.json();
    if (!isToken(payload)) throw new Error('The server returned invalid token data');
    const positionForToken = clampTokenPosition(mousePos, payload.size);
    const token: Token = { ...payload, x: positionForToken.x, y: positionForToken.y };
    await postJson(appPath('/api/token_register'), token);
}

async function addTokenFiles(files: Iterable<File>, mousePos: Point): Promise<void> {
    for (const file of files) {
        try {
            await placeToken('/api/upload_token', file, mousePos);
        } catch (error) {
            console.error(`Failed to add uploaded token ${file.name}:`, error);
            window.alert(`Could not add token ${file.name}: ${error instanceof Error ? error.message : error}`);
        }
    }
}

function getTouchPos(e: TouchEvent): Point {
    const touch = e.touches.item(0);
    if (!touch) return { x: -1, y: -1 };
    return getMapPositionFromClientPoint(touch.clientX, touch.clientY);
}

async function updateFogOfWar(area: Area): Promise<boolean> {
    if (!fogEnabled || !defogStartPosition || !(mouseAction === 'defog')) {
        return false;
    }

    try {
        await postJson(appPath('/api/defog'), area);
    } catch (error) {
        console.error('Failed to update fog of war:', error);
        return false;
    }
    return true;
}

export async function updateToken(token: Token): Promise<boolean> {
    const existingToken = tokens.get(token.id);
    if (existingToken) {
        existingToken.x = token.x;
        existingToken.y = token.y;
        existingToken.hidden = token.hidden;
        existingToken.rotation = token.rotation;
        existingToken.size = token.size;
        existingToken.stats = token.stats;
        return false;
    } else {
        await addToken(token);
        return true;
    }
}
