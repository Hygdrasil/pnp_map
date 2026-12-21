import { appPath, parseClientUpdate } from './api.js';
import {
    drawAll,
    drawBackground,
    drawOverlay,
    drawToken,
    drawTokenMoves,
    drawTokens,
    setInitiativeTokenSelection,
    updateFogDraw,
} from './canvas_helper.js';
import { addDraw, loadDrawing } from './draw_helper.js';
import { loadBackground, loadFogOfWar, loadTokens, removeToken, tokens } from './images.js';
import { initializeInitiativeOverlay, refreshInitiative, selectInitiativeToken, setInitiative } from './initiative.js';
import { updateToken } from './mouse_handler.js';
import { applyTokenMoveUpdate, pruneExpiredTokenMoves } from './token_moves.js';
import { cancelMovement, isTokenAnimating, startMovement, synchronizeClock } from './token_animation.js';
import { loadFogToggler, loadGridState, loadTokenSize, setGridView, setTokenSize, updateFog } from './user_elements.js';
import { requireElement } from './dom.js';

const connectionStatus = requireElement('connection-status', HTMLElement);
let shouldReconnect = true;

function setConnected(connected: boolean): void {
    connectionStatus.hidden = connected;
}

async function handleMessage(event: MessageEvent): Promise<void> {
    if (typeof event.data !== 'string') {
        console.warn('Ignoring non-text WebSocket data.');
        return;
    }
    let payload: unknown;
    try {
        payload = JSON.parse(event.data);
    } catch (error) {
        console.error('Ignoring malformed WebSocket JSON:', error);
        return;
    }
    const update = parseClientUpdate(payload);
    if (update === null) {
        console.warn('Ignoring an invalid server update:', payload);
        return;
    }
    if (update === 'Shutdown') {
        console.info('Server is shutting down.');
        shouldReconnect = false;
        return;
    }

    if ('Fog' in update) {
        updateFog(update.Fog);
        updateFogDraw();
        drawOverlay();
    } else if ('Background' in update) {
        await init();
    } else if ('Token' in update) {
        const isNewToken = await updateToken(update.Token);
        if (isNewToken) refreshInitiative();
        const token = tokens.get(update.Token.id);
        if (token) {
            if (!isTokenAnimating(token.id)) drawToken(token);
            drawTokenMoves();
        }
    } else if ('MovementStarted' in update) {
        startMovement(update.MovementStarted);
    } else if ('MovementCancelled' in update) {
        cancelMovement(update.MovementCancelled);
    } else if ('MovementCompleted' in update) {
        console.info('Movement completed:', update.MovementCompleted);
    } else if ('TokenMove' in update) {
        if (applyTokenMoveUpdate(update.TokenMove)) drawTokenMoves();
    } else if ('Removed' in update) {
        removeToken(update.Removed);
        await drawTokens();
        refreshInitiative();
    } else if ('TokenSize' in update) {
        setTokenSize(update.TokenSize);
        drawAll();
    } else if ('GridState' in update) {
        setGridView(update.GridState);
        await drawBackground();
    } else if ('Draw' in update) {
        addDraw(update.Draw);
    } else if ('Initiative' in update) {
        setInitiative(update.Initiative);
    } else if ('InitiativeTokenSelected' in update) {
        setInitiativeTokenSelection(update.InitiativeTokenSelected);
        selectInitiativeToken(update.InitiativeTokenSelected);
    } else if ('Stats' in update) {
        const token = tokens.get(update.Stats.token_id);
        if (token) {
            token.stats = update.Stats.stats;
            if (!isTokenAnimating(token.id)) drawToken(token);
            refreshInitiative();
        }
    }
}

function connectWebSocket(): void {
    if (!shouldReconnect) return;
    const protocol = window.location.protocol === 'http:' ? 'ws:' : 'wss:';
    const socketUrl = `${protocol}//${window.location.host}${appPath('/api/ws')}`;
    console.info('Connecting to WebSocket server at:', socketUrl);
    const socket = new WebSocket(socketUrl);
    let messageQueue: Promise<void> = Promise.resolve();
    let clockSynchronization: Promise<void> = Promise.resolve();

    socket.addEventListener('open', async () => {
        console.info('Connected to the WebSocket server.');
        setConnected(true);
        clockSynchronization = synchronizeClock().catch(error => {
            console.error('Clock synchronization failed:', error);
        });
        await clockSynchronization;
        if (socket.readyState === WebSocket.OPEN) socket.send('Hello, server!');
    });
    socket.addEventListener('message', event => {
        messageQueue = messageQueue
            .then(async () => {
                await clockSynchronization;
                await handleMessage(event);
                if (!shouldReconnect && socket.readyState === WebSocket.OPEN) {
                    socket.close(1000, 'Server shutdown');
                }
            })
            .catch(error => console.error('Failed to handle server update:', error));
    });
    socket.addEventListener('close', () => {
        console.info('Disconnected from WebSocket server.');
        setConnected(false);
        if (shouldReconnect) window.setTimeout(connectWebSocket, 1000);
    });
    socket.addEventListener('error', () => setConnected(false));
}

async function initInterface(): Promise<void> {
    await Promise.all([loadFogToggler(), loadGridState(), loadTokenSize()]);
}

async function initCanvas(): Promise<void> {
    await Promise.all([loadBackground(), loadTokens(), loadFogOfWar(), loadDrawing()]);
}

async function init(): Promise<void> {
    await initInterface();
    await initCanvas();
    drawAll();
}

void init().then(async () => {
    await initializeInitiativeOverlay();
    connectWebSocket();
}).catch(error => {
    console.error('Frontend initialization failed:', error);
});

window.setInterval(() => {
    if (pruneExpiredTokenMoves()) drawTokenMoves();
}, 500);

window.addEventListener('resize', () => {
    drawAll();
});
