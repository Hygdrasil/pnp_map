import {
    drawAll,
    drawBackground,
    updateFogDraw,
    drawOverlay,
    drawToken,
    drawTokens,
    drawTokenMoves,
    setInitiativeTokenSelection,
} from './canvas_helper.js';

import {
    updateFog,
    loadFogToggler,
    setTokenSize,
    loadGridState,
    loadTokenSize,
    setGridView
} from './user_elements.js';

import {
    loadBackground,
    loadTokens,
    removeToken,
    loadFogOfWar,
    tokens
} from './images.js';

import {
    loadDrawing,
    addDraw
} from './draw_helper.js';

import {
    updateToken,
} from './mouse_handler.js';

import {
    applyTokenMoveUpdate,
    pruneExpiredTokenMoves,
} from './token_moves.js';

import {
    setInitiative,
    refreshInitiative,
    selectInitiativeToken,
    initializeInitiativeOverlay,
} from './initiative.js';

import {
    startMovement,
    cancelMovement,
    synchronizeClock,
    isTokenAnimating,
} from './token_animation.js';

Promise.resolve(loadTokenSize());
Promise.resolve(loadGridState());

const connectionStatus = document.getElementById('connection-status');

function setConnected(connected) {
    connectionStatus.hidden = connected;
}

async function handleMessage(event) {
    const update = JSON.parse(event.data);
    if (update.TokenMove === undefined) console.log("Message from server ", event.data);
    if (update.Fog !== undefined) {
        await updateFog(update.Fog);
        await updateFogDraw();
        drawOverlay();
    } else if (update.Background !== undefined) {
        init();
    } else if (update.Token !== undefined) {
        const isNewToken = await updateToken(update.Token);
        if (isNewToken) refreshInitiative();
        const token = tokens.get(update.Token.id);
        if (!isTokenAnimating(token.id)) drawToken(token);
        drawTokenMoves();
    } else if (update.MovementStarted !== undefined) {
        startMovement(update.MovementStarted);
    } else if (update.MovementCancelled !== undefined) {
        cancelMovement(update.MovementCancelled);
    } else if (update.MovementCompleted !== undefined) {
        console.log('Movement completed:', update.MovementCompleted);
    } else if (update.TokenMove !== undefined) {
        if (applyTokenMoveUpdate(update.TokenMove)) drawTokenMoves();
    } else if (update.Removed !== undefined) {
        removeToken(update.Removed);
        await drawTokens();
    } else if (update.TokenSize !== undefined) {
        setTokenSize(update.TokenSize);
        drawAll();
    } else if (update.GridState !== undefined) {
        setGridView(update.GridState);
        await drawBackground();
    } else if (update.Draw !== undefined) {
        await addDraw(update.Draw);
    } else if (update.Shutdown !== undefined) {
        console.log("Server is shutting down...");
        exit(0);
    } else if (update.Initiative !== undefined) {
        // Handle initiative update here
        console.log("Initiative update received: ", update.Initiative);
        setInitiative(update.Initiative);
    } else if (update.InitiativeTokenSelected !== undefined) {
        setInitiativeTokenSelection(update.InitiativeTokenSelected);
        selectInitiativeToken(update.InitiativeTokenSelected);
    } else if (update.Stats !== undefined) {
        const token = tokens.get(update.Stats.token_id);
        if (token) {
            token.stats = update.Stats.stats;
            if (!isTokenAnimating(token.id)) drawToken(token);
            refreshInitiative();
        }
    } else {
        console.warn("Unknown update type: ", update);
    }
}

const connectWebSocket = () => {
    const protocol = window.location.protocol === "http:" ? "ws:" : "wss:";
    const host = window.location.host;
    const socketUrl = `${protocol}//${host}/api/ws`;

    console.log("Connecting to WebSocket server at:", socketUrl);
    const socket = new WebSocket(socketUrl);
    let messageQueue = Promise.resolve();
    let clockSynchronization = Promise.resolve();

    socket.onopen = async function () {
        console.log("Connected to the WebSocket server.");
        setConnected(true);
        clockSynchronization = synchronizeClock().catch(error => {
            console.error('Clock synchronization failed:', error);
        });
        await clockSynchronization;
        socket.send("Hello, server!");
    };

    socket.onmessage = function (event) {
        messageQueue = messageQueue
            .then(async () => {
                await clockSynchronization;
                await handleMessage(event);
            })
            .catch(error => console.error('Failed to handle server update:', error));
    };

    socket.onclose = function () {
        console.log("Disconnected from WebSocket server.");
        setConnected(false);
        window.setTimeout(connectWebSocket, 1000);
    };

    socket.onerror = function () {
        setConnected(false);
    };
};

async function init_interface() {
    await Promise.all([
        loadFogToggler(),
        loadGridState(),
        loadTokenSize(),
    ]);
}

async function init_canvas() {
    await Promise.all([
        loadBackground(),
        loadTokens(),
        loadFogOfWar(),
        loadDrawing(),
    ]);
}

async function init() {
    await init_interface();
    await init_canvas();
    drawAll();
};
Promise.resolve(init()).then(() => {
    initializeInitiativeOverlay();
    connectWebSocket();
});

window.setInterval(() => {
    if (pruneExpiredTokenMoves()) drawTokenMoves();
}, 500);

window.addEventListener('resize', () => {
    console.log("Window resized, redrawing canvas...");
    drawAll();
});
