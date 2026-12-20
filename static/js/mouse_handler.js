let currentToken = null;
let tokenPointerSamples = [];
let movementPoints = [];
export let defogStartPosition = null;
export let lastMovePosition = null;
export let tokenMovePath = [];
export let mouseAction = 'drag';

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

import {
    tokens,
    postTokenMovePreview,
    addToken,
    handleTokenModification,
    tokenMouseUp
} from './images.js';

import {
    drawMouseUp,
    drawMouseDown,
    drawMouseMove,
    clearDrawIndicator,
} from './draw_helper.js';

import {
    fogEnabled,
    gm_mode,
} from './user_elements.js';

import {
    createLocalTokenMove,
} from './token_moves.js';

import {
    selectInitiativeToken,
} from './initiative.js';

const canvas = document.getElementById('canvas-container');
let isPanningMap = false;
let lastPanPoint = null;
let currentTokenMovePosition = null;
let tokenMovePreviewStarted = false;
let tokenMoveHeartbeat = null;

function sendLocalTokenMovePreview(
    active = true,
    token = currentToken,
    position = currentTokenMovePosition,
    path = tokenMovePath
) {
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

function stopTokenMoveHeartbeat() {
    if (tokenMoveHeartbeat !== null) {
        window.clearInterval(tokenMoveHeartbeat);
        tokenMoveHeartbeat = null;
    }
}

function startTokenMoveHeartbeat() {
    if (tokenMoveHeartbeat !== null) return;
    tokenMoveHeartbeat = window.setInterval(() => {
        if (currentToken && tokenMovePreviewStarted) sendLocalTokenMovePreview();
    }, 500);
}

function cancelCurrentTokenMove() {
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

document.addEventListener('DOMContentLoaded', () => {
    // Set "drag" as the default selected mouse action
    const dragRadio = document.querySelector('input[type="radio"][name="mouseAction"][value="drag"]');
    if (dragRadio) {
        dragRadio.checked = true;
        if (typeof updateMouseAction === "function") {
            updateMouseAction("drag");
        }
    }
});

function updateMouseAction(selectedValue) {
    cancelCurrentTokenMove();
    stopMapPan();
    if (mouseAction === 'draw' && selectedValue !== 'draw') {
        clearDrawIndicator();
    }
    mouseAction = selectedValue;
    drawOverlay();
    const drawOptions = document.getElementById('draw-options');
    if (drawOptions) {
        if (selectedValue === 'draw') {
            drawOptions.style.display = 'block';
        } else {
            drawOptions.style.display = 'none';
        }

        if (selectedValue === 'modifyToken') {
            document.getElementById('token-options').style.display = 'block';
        } else {
            document.getElementById('token-options').style.display = 'none';
        }
    }
}

window.updateMouseAction = updateMouseAction;

function selectTokenAtPosition(position) {
    currentToken = [...tokens.values()].reverse().find(token => isHoveringToken(token, position));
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

function highlightInitiativeTokenAtPosition(position) {
    const token = [...tokens.values()].reverse().find(candidate => isHoveringToken(candidate, position));
    if (token && (!token.hidden || gm_mode)) {
        selectInitiativeToken(token.id);
    }
}

function recordTokenPointerPosition(position) {
    const now = performance.now();
    tokenPointerSamples = tokenPointerSamples.filter(sample => now - sample.time <= 120);
    tokenPointerSamples.push({ position: getGridCoordinatesAtPosition(position), time: now });
}

function isRecentDiagonalMotion(columnDirection, rowDirection) {
    if (tokenPointerSamples.length < 2) return false;
    const first = tokenPointerSamples[0].position;
    const last = tokenPointerSamples[tokenPointerSamples.length - 1].position;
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

function appendTokenMovePathTo(nextCell) {
    const lastCell = tokenMovePath[tokenMovePath.length - 1];
    if (!lastCell) {
        tokenMovePath = [nextCell];
        return;
    }

    // If a diagonal gesture crosses one grid boundary a little before the other,
    // replace that first cardinal step with a diagonal step once both are clear.
    if (tokenMovePath.length > 1) {
        const previousCell = tokenMovePath[tokenMovePath.length - 2];
        const previousColumnStep = lastCell.column - previousCell.column;
        const previousRowStep = lastCell.row - previousCell.row;
        const nextColumnStep = nextCell.column - previousCell.column;
        const nextRowStep = nextCell.row - previousCell.row;
        const previousStepIsCardinal = Math.abs(previousColumnStep) + Math.abs(previousRowStep) === 1;
        const nextCellIsDiagonal = Math.abs(nextColumnStep) === 1 && Math.abs(nextRowStep) === 1;
        const continuesPreviousDirection = (previousColumnStep === 0
            || Math.sign(previousColumnStep) === Math.sign(nextColumnStep))
            && (previousRowStep === 0 || Math.sign(previousRowStep) === Math.sign(nextRowStep));

        if (previousStepIsCardinal
            && nextCellIsDiagonal
            && continuesPreviousDirection
            && isRecentDiagonalMotion(nextColumnStep, nextRowStep)) {
            tokenMovePath[tokenMovePath.length - 1] = nextCell;
            return;
        }
    }

    let column = lastCell.column;
    let row = lastCell.row;
    const targetColumn = nextCell.column;
    const targetRow = nextCell.row;
    const columnDelta = Math.abs(targetColumn - column);
    const columnStep = column < targetColumn ? 1 : -1;
    const rowDelta = -Math.abs(targetRow - row);
    const rowStep = row < targetRow ? 1 : -1;
    let error = columnDelta + rowDelta;

    while (column !== targetColumn || row !== targetRow) {
        const doubledError = 2 * error;
        if (doubledError >= rowDelta) {
            error += rowDelta;
            column += columnStep;
        }
        if (doubledError <= columnDelta) {
            error += columnDelta;
            row += rowStep;
        }

        const cell = { column, row };
        let existingCellIndex = -1;
        for (let index = tokenMovePath.length - 1; index >= 0; index--) {
            if (tokenMovePath[index].column === column && tokenMovePath[index].row === row) {
                existingCellIndex = index;
                break;
            }
        }
        if (existingCellIndex >= 0) {
            tokenMovePath = tokenMovePath.slice(0, existingCellIndex + 1);
        } else {
            tokenMovePath.push(cell);
        }
    }
}

function startMapPan(clientX, clientY) {
    isPanningMap = true;
    lastPanPoint = { x: clientX, y: clientY };
    document.getElementById('map-viewport').classList.add('is-panning');
}

function moveMapPan(clientX, clientY) {
    if (!isPanningMap || !lastPanPoint) return;
    const rect = canvas.getBoundingClientRect();
    const scaleX = rect.width ? stage.width() / rect.width : 1;
    const scaleY = rect.height ? stage.height() / rect.height : 1;
    panStageBy((clientX - lastPanPoint.x) * scaleX, (clientY - lastPanPoint.y) * scaleY);
    lastPanPoint = { x: clientX, y: clientY };
}

function stopMapPan() {
    isPanningMap = false;
    lastPanPoint = null;
    document.getElementById('map-viewport').classList.remove('is-panning');
}

function onTouchStart(position) {
    switch (mouseAction) {
        case 'drag':
            return selectTokenAtPosition(position);
        case 'defog':
            defogStartPosition = position;
            return true;
        case 'removeToken':
        case 'hideToken':
        case 'markDead':
            return selectTokenAtPosition(position);
        case 'draw':
            lastMovePosition = position;
            drawMouseDown(position);
            return true;
        case 'modifyToken':
            return true;
        default: return false
    }
}

async function onTouchMove(position) {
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
        default:
            return true;
    }
}

async function onTouchEnd(position) {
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
        case 'draw':
            drawMouseUp(position);
            return true;
        case 'modifyToken':
            highlightInitiativeTokenAtPosition(position);
            tokenMouseUp(position);
            return true;
        default:
            const clickedToken = currentToken;
            const releasedToken = selectTokenAtPosition(position);
            if (!clickedToken && releasedToken) {
                selectInitiativeToken(releasedToken.id);
            }
            if (clickedToken === releasedToken && clickedToken) {
                selectInitiativeToken(clickedToken.id);
                currentToken = null;
                return await handleTokenModification(clickedToken, mouseAction);
            }
    }
    return false;
}
function moveSelectedToken(mousePosition) {
    if (currentToken && currentToken.isDragging) {
        currentTokenMovePosition = clampTokenPosition(mousePosition, currentToken.size);
        recordTokenPointerPosition(currentTokenMovePosition);
        appendTokenMovePathTo(getGridCellAtPosition(currentTokenMovePosition));
        const last = movementPoints[movementPoints.length - 1];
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

async function releaseSelectedToken() {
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
        const sampledPath = path.length <= 512
            ? path
            : Array.from({ length: 512 }, (_, index) =>
                path[Math.round(index * (path.length - 1) / 511)]
            );
        const distanceInSquares = sampledPath.slice(1).reduce((sum, point, index) => {
            const previousGridPosition = getGridCoordinatesAtPosition(sampledPath[index]);
            const gridPosition = getGridCoordinatesAtPosition(point);
            return sum + Math.hypot(
                gridPosition.column - previousGridPosition.column,
                gridPosition.row - previousGridPosition.row
            );
        }, 0);
        const duration = Math.max(1, Math.round(distanceInSquares * 40));

        const response = await fetch('/api/movement/start', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                token_id: token.id,
                path: sampledPath,
                duration_ms: duration,
            }),
        });
        if (!response.ok) throw new Error('Movement rejected by server');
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

function getMousePos(e) {
    return getMapPositionFromClientPoint(e.clientX, e.clientY);
}

function getMapPositionFromClientPoint(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return { x: -1, y: -1 };

    const canvasPosition = {
        x: (clientX - rect.left) * stage.width() / rect.width,
        y: (clientY - rect.top) * stage.height() / rect.height,
    };
    const stagePosition = stage.getAbsoluteTransform().copy().invert().point(canvasPosition);
    return toRelativeCanvasPosition(stagePosition);
}


canvas.addEventListener('mousedown', (e) => {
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

canvas.addEventListener('mousemove', async (e) => {
    if (isPanningMap) return;
    const mousePos = getMousePos(e);
    await onTouchMove(mousePos);
});

canvas.addEventListener('mouseup', async (e) => {
    if (isPanningMap) {
        stopMapPan();
        return;
    }
    const mousePos = getMousePos(e);
    await onTouchEnd(mousePos);
});

window.addEventListener('mousemove', (e) => moveMapPan(e.clientX, e.clientY));
window.addEventListener('mouseup', () => {
    stopMapPan();
    if (mouseAction === 'drag' && currentToken) releaseSelectedToken();
});
window.addEventListener('blur', () => {
    stopMapPan();
    cancelCurrentTokenMove();
});

canvas.addEventListener('touchstart', (e) => {
    if (e.touches.length > 1) {
        cancelCurrentTokenMove();
        stopMapPan();
        return;
    }
    const touchPos = getTouchPos(e);
    if (mouseAction === 'drag') {
        selectTokenAtPosition(touchPos);
        if (!currentToken && currentZoom > 1) {
            startMapPan(e.touches[0].clientX, e.touches[0].clientY);
        }
        e.preventDefault();
        return;
    }
    if (onTouchStart(touchPos)) {
        e.preventDefault(); // Prevent scrolling
    }
});

canvas.addEventListener('touchmove', async (e) => {
    if (e.touches.length > 1) return;
    if (isPanningMap) {
        moveMapPan(e.touches[0].clientX, e.touches[0].clientY);
        e.preventDefault();
        return;
    }
    const position = getTouchPos(e);
    if (await onTouchMove(position)) {
        e.preventDefault();
    }
});

canvas.addEventListener('touchend', async (e) => {
    if (e.touches.length > 0) return;
    if (isPanningMap) {
        stopMapPan();
        e.preventDefault();
        return;
    }
    const touch = e.changedTouches[0];
    const position = getMapPositionFromClientPoint(touch.clientX, touch.clientY);

    console.log('Touch end event detected.');
    if (await onTouchEnd(position)) {
        e.preventDefault();
    }
});

canvas.addEventListener('touchcancel', () => cancelCurrentTokenMove());

canvas.addEventListener('dragover', (event) => {
    event.preventDefault(); // Prevent default behavior to allow drop
});

canvas.addEventListener('drop', async (event) => {
    event.preventDefault();
    const rect = canvas.getBoundingClientRect();
    let position = {
        x: event.clientX - rect.left,
        y: event.clientY - rect.top
    };
    const mousePos = toRelativeCanvasPosition(position);
    console.log('Drop event detected at position:', mousePos);
    const files = event.dataTransfer.files;

    for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const response = await fetch('/api/upload_token', {
            method: 'POST',
            body: file
        });

        if (response.ok) {
            const token = await response.json();
            const tokenPosition = clampTokenPosition(mousePos, token.size);
            token.x = tokenPosition.x;
            token.y = tokenPosition.y;
            const registerResponse = await fetch('/api/token_register', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify(token)
            });

            if (!registerResponse.ok) {
                console.error('Failed to register token:', registerResponse.statusText);
            }
        }
    }
});

function getTouchPos(e) {
    const touch = e.touches[0];
    return getMapPositionFromClientPoint(touch.clientX, touch.clientY);
}

async function updateFogOfWar(area) {
    if (!fogEnabled || !defogStartPosition || !(mouseAction === 'defog')) {
        return false;
    }

    const response = await fetch('/api/defog', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
        },
        body: JSON.stringify(area)
    });

    if (!response.ok) {
        console.error('Failed to update fog of war:', response.statusText);
    }
    return true;
}

export async function updateToken(token) {
    let existingToken = tokens.get(token.id);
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
