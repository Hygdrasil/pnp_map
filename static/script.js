import {
    drawAll,
    drawBackground,
    updateFogDraw,
    drawOverlay,
    drawToken,
    drawTokens,
} from './js/canvas_helper.js';

import {
    updateFog,
    loadFogToggler,
    setTokenSize,
    loadGridState,
    loadTokenSize,
    setGridView
} from './js/user_elements.js';

import {
    loadBackground,
    loadTokens,
    removeToken,
    loadFogOfWar
} from './js/images.js';

import {
    updateToken,
} from './js/mouse_handler.js';

Promise.resolve(loadTokenSize());
Promise.resolve(loadGridState());

async function handleMessage(event) {
    console.log("Message from server ", event.data);
    const update = JSON.parse(event.data);
    if (update.Fog !== undefined) {
        await updateFog(update.Fog);
        await updateFogDraw();
        drawOverlay();
    }
    if (update.Background !== undefined) {
        init();
    }
    if (update.Token !== undefined) {
        await updateToken(update.Token);
        drawToken(update.Token);
    }
    if (update.Removed !== undefined) {
        removeToken(update.Removed);
        await drawTokens();
    }
    if (update.TokenSize !== undefined) {
        setTokenSize(update.TokenSize);
        drawAll();
    }
    if (update.GridState !== undefined) {
        setGridView(update.GridState);
        await drawBackground();
    }
}

const connectWebSocket = () => {
    const protocol = window.location.protocol === "http:" ? "ws:" : "wss:";
    const host = window.location.host;
    const socketUrl = `${protocol}//${host}/api/ws`;

    console.log("Connecting to WebSocket server at:", socketUrl);
    const socket = new WebSocket(socketUrl);

    socket.onopen = function () {
        console.log("Connected to the WebSocket server.");
        socket.send("Hello, server!");
    };

    socket.onmessage = function (event) {
        handleMessage(event);
    };

    socket.onclose = function () {
        console.log("Disconnected from WebSocket server.");
        connectWebSocket(); // Reconnect on close
    };
};

async function init_interface() {
    await Promise.all([
        loadFogToggler(),
        loadGridState(),
        loadTokenSize()
    ]);
}

async function init_canvas() {
    await Promise.all([
        loadBackground(),
        loadTokens(),
        loadFogOfWar(),
    ]);
}

async function init() {
    await init_interface();
    await init_canvas();
    drawAll();
};
Promise.resolve(init());
connectWebSocket();


