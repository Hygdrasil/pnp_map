let currentToken = null;
export let defogStartPosition = null;
export let lastMovePosition = null;
export let mouseAction = 'drag';

import {
    toRelativeCanvasPosition,
    isHoveringToken,
    drawToken,
    drawOverlay,
    stage,
    overlayLayer,
    canvas_container,
    currentZoom,
    panStageBy,
} from './canvas_helper.js';

import {
    tokens,
    postToken,
    addToken,
    handleTokenModification,
    tokenMouseUp
} from './images.js';

import {
    drawMouseUp,
    drawMouseDown,
    drawMouseMove
} from './draw_helper.js';

import {
    fogEnabled,
    gm_mode,
} from './user_elements.js';

const canvas = document.getElementById('canvas-container');
let isPanningMap = false;
let lastPanPoint = null;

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
    currentToken = null;
    stopMapPan();
    mouseAction = selectedValue;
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
            currentToken.isDragging = true;
            return currentToken;
        }
    }
    currentToken = null;
    return null;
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
            tokenMouseUp(position);
            return true;
        default:
            let clickedToken = currentToken;
            if (clickedToken === selectTokenAtPosition(position) && clickedToken) {
                currentToken = null;
                return await handleTokenModification(clickedToken, mouseAction);
            }
    }
    return false;
}
function moveSelectedToken(mousePosition) {
    if (currentToken && currentToken.isDragging) {
        const newPosition = mousePosition;
        currentToken.x = newPosition.x;
        currentToken.y = newPosition.y;
        drawToken(currentToken);
        return true;
    }
    return false;
}

async function releaseSelectedToken() {
    if (currentToken) {
        currentToken.isDragging = false;
        await postToken(currentToken);
        currentToken = null;
        return true;
    }

    return false;
}

function getMousePos(e) {
    const pointerPos = overlayLayer.getRelativePointerPosition();
    return toRelativeCanvasPosition(pointerPos);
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
window.addEventListener('mouseup', stopMapPan);
window.addEventListener('blur', stopMapPan);

canvas.addEventListener('touchstart', (e) => {
    if (e.touches.length > 1) {
        if (currentToken) currentToken.isDragging = false;
        currentToken = null;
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
    let position = {
        x: e.changedTouches[0].clientX - canvas.getBoundingClientRect().left,
        y: e.changedTouches[0].clientY - canvas.getBoundingClientRect().top
    }
    position = toRelativeCanvasPosition(position);

    console.log('Touch end event detected.');
    if (await onTouchEnd(position)) {
        e.preventDefault();
    }
});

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
            const tokenPosition = mousePos;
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
    const pointerPos = overlayLayer.getRelativePointerPosition();
    return toRelativeCanvasPosition(pointerPos);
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
        if (currentToken !== existingToken || mouseAction !== 'drag') {
            existingToken.x = token.x;
            existingToken.y = token.y;
            existingToken.dead = token.dead;
            existingToken.hidden = token.hidden;
            existingToken.rotation = token.rotation;
            existingToken.size = token.size;
        }
    } else {
        await addToken(token);
    }
}
