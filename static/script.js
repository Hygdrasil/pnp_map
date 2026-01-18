const canvas = document.getElementById('canvas');
const ctx = canvas.getContext('2d');
const tokenSizeSlider = document.getElementById('tokenSize');
tokenSizeSlider.value = Promise.resolve(loadTokenSize());

// Load background image
const background = new Image();
// get path to background image from server API with /api/active_map
console.log('Fetching active map from server.', Promise.resolve(fetchActiveMap()));
//background.src = Promise.resolve(fetch('/images/active_map'))
let fog = new Image();
fog.src = 'api/fog_of_war';
fog.onload = () => {
    draw();
};

async function fetchActiveMap() {
    try {
        const response = await fetch('/images/active_map');
        if (!response.ok) {
            throw new Error('Network response was not ok');
        }
        const data = await response.text();
        console.log('Active map data:', data);
        updateBackground(data);
        return data;
    } catch (error) {
        console.error('There was a problem with the fetch operation:', error);
        return null;
    }
}

const gm_mode = window.location.pathname.includes('/gm');
if (!gm_mode){
    const elements = document.getElementsByClassName('gm-only');
    for (element of elements) {
        element.style.display = 'none';
    }
}

const titleHeight = document.querySelector('h1').offsetHeight;

// Set the canvas width and height
canvas.width = window.innerWidth - 20; // Adjust for borders
canvas.height = window.innerHeight - titleHeight * 2;

// Array to hold multiple tokens
let tokens = new Map();
let currentToken = null;
const gridToggler = document.getElementById('gridToggle');
let isGridView = Promise.resolve(loadGridState());
const fogToggler = document.getElementById('fogger');
let fogEnabled = true;
async function updateFogToggler() {
    try {
        const response = await fetch('/api/fog_of_war_enabled');
        const data = await response.json();
        
        // Assuming the API returns { enabled: true/false }
        console.log('Fog of war enabled status:', data);
        enableFogOfWar(data);
    } catch (error) {
        console.error('Error fetching fog of war status:', error);
        fogEnabled = true; // or handle error as you see fit
    }
}

// Call the function to update the fog toggler
updateFogToggler();
let defogStartPosition = null;
let lastMovePosition = null;

function addToken(token){
    return new Promise((resolve, reject) => {
        const tokenImage = new Image();
        tokenImage.onload = () => {
            
            tokens.set(token.id, {
                x: token.x,
                y: token.y,
                dead: token.dead,
                hidden: token.hidden,
                id: token.id,
                isDragging: false,
                img: tokenImage
            });
            console.log('Loaded image for token:', token.id);
            resolve(); // Resolve the promise when the image is loaded
        }
        tokenImage.onerror = () => {
            reject(new Error(`Failed to load image at ${token.path}`)); // Reject on image load error
        };
        tokenImage.src = token.path; 
    });
}

let mouseAction = 'drag'; // State variable

function updateMouseAction(selectedValue) {
    currentToken = null;
    mouseAction = selectedValue; // Update the state variable
}


// Load tokens from server
async function loadTokens() {
    const response = await fetch('/api/tokens');
    const tokenData = await response.json();
    
    const loadPromises = tokenData.map(data => addToken(data));

    
    // Wait for all images to load before drawing
    await Promise.all(loadPromises);
    draw(); // Draw the tokens after all images are loaded
    console.log('All token images loaded.');
}

async function updateFog(enabled) {
    if (enabled != fogEnabled){
        enableFogOfWar(enabled);
    }
    if (fogEnabled) {
        await loadFogOfWar();
    }
    draw();
}

function enableFogOfWar(enable){
    if (enable != fogEnabled){
        fogEnabled = enable;
        if (fogEnabled) {
            fogToggler.classList.add('active');
        } else {
            fogToggler.classList.remove('active');
        }
    }
}

async function loadFogOfWar() {
    fog = new Image();
    fog.src = 'api/fog_of_war?' + escape(new Date()); // Prevent caching
    let p = new Promise((resolve, reject) => {
        fog.onload = () => {
            resolve(); // Resolve the promise when the image is loaded
        }
        fog.onerror = () => {
            reject(new Error(`Failed to load fog of war image`)); // Reject on image load error
        };
    });
    await Promise.all([p]);
}

function toRelativeCanvasPosition(absPosition) {
    const canvasRect = canvas.getBoundingClientRect();
    return {
        x: absPosition.x / canvasRect.width,
        y: absPosition.y / canvasRect.height
    };
}

function toAbsoluteCanvasPosition(relativePosition) {
    const canvasRect = canvas.getBoundingClientRect();
    return {
        x: relativePosition.x * canvasRect.width,
        y: relativePosition.y * canvasRect.height
    };
}

function getTouchPos(e) {
    return toRelativeCanvasPosition({
        x: e.touches[0].clientX - canvas.getBoundingClientRect().left,
        y: e.touches[0].clientY - canvas.getBoundingClientRect().top
    });
}

function getRevativeTokenPosition(mousePosition) {
    const tokenSize = getTokenSize();
    const relativeTokenWidth = tokenSize / canvas.width;
    const relativeTokenHeight = tokenSize / canvas.height;
    let tokenX = mousePosition.x - relativeTokenWidth / 2;
    tokenX = Math.max(0, Math.min(tokenX, 1 - relativeTokenWidth));
    let tokenY = mousePosition.y - relativeTokenHeight / 2;
    tokenY = Math.max(0, Math.min(tokenY, 1 - relativeTokenHeight));
    return {x: tokenX, y: tokenY};
}

// Move events 

function selectTokenAtPosition(position) {
    currentToken = [...tokens.values()].reverse().find(token => isHoveringToken(token, position));
    if (currentToken) {
        currentToken.isDragging = true;
    }
    else {
        console.log('No token selected for moving.', position, tokens, tokenSizeSlider.value);
    }
    return currentToken;
}

function onTouchStart(position) {
    switch (mouseAction) {
        case 'drag':
            return selectTokenAtPosition(position);
        case 'defog':
            defogStartPosition = position;
            return true;
        case 'removeToken':
            return selectTokenAtPosition(position);
        case 'hideToken':
            return selectTokenAtPosition(position);
        case 'markDead':
            return selectTokenAtPosition(position);
        default: return false
    }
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
        body: JSON.stringify(area) // Send updated token position in an array
    });

    if (!response.ok) {
        console.error('Failed to update fog of war:', response.statusText);
    } else {
        await loadFogOfWar();
        draw();
    }
    return true;
}


async function onTouchMove(position) {
    switch (mouseAction) {
        case 'drag':
            return moveSelectedToken(position);
        case 'defog':
            lastMovePosition = position;
            draw();
            return true;
        default:
            return true;
    }
}

async function handleTokenModification(token) {
    if (!token) {
        return false;
    }
    currentToken = null;
    const response = await fetch(`/api/modify_token/${token.id}`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
        },
        body: JSON.stringify(mouseAction)
    });

    if (!response.ok) {
        console.error('Failed to modify token:', response.statusText);
        return false;
    }
    return true;
}

async function onTouchEnd(position) {
    switch (mouseAction) {
        case 'drag':
            return await releaseSelectedToken();
        case 'defog':
            if (defogStartPosition) {
                area = {start: defogStartPosition, end: position};
                await updateFogOfWar(area);
                defogStartPosition = null;
                draw();
                return true;
            }
        default:
            let clickedToken = currentToken;
            if (clickedToken === selectTokenAtPosition(position) && clickedToken) {
                return await handleTokenModification(clickedToken);
            }
    }
    return false;
}

function moveSelectedToken(mousePosition) {
    if (currentToken && currentToken.isDragging) {
        const newPosition = getRevativeTokenPosition(mousePosition);
        currentToken.x = newPosition.x;
        currentToken.y = newPosition.y;
        draw();
        return true;
    }
    return false;
}

async function releaseSelectedToken() {
    if (currentToken) {
        currentToken.isDragging = false;
        await postToken(currentToken);
        currentToken = null; // Reset currentToken
        return true;
    }

    return false;
}
canvas.addEventListener('mousedown', (e) => {
    const mousePos = getMousePos(e);
    e.preventDefault();
    onTouchStart(mousePos);
});

canvas.addEventListener('mousemove', async (e) => {
    const mousePos = getMousePos(e);
    await onTouchMove(mousePos);
});

canvas.addEventListener('mouseup', async (e) => {
    const mousePos = getMousePos(e);
    await onTouchEnd(mousePos);
});

canvas.addEventListener('touchstart', (e) => {
    console.log('Touch start event detected.');
    const touchPos = getTouchPos(e);
    if (onTouchStart(touchPos))
    {
        e.preventDefault(); // Prevent scrolling
    }
});

canvas.addEventListener('touchmove', async (e) => {
    const position = getTouchPos(e);
    if (await onTouchMove(position)) {
        e.preventDefault();
    }
});

canvas.addEventListener('touchend', async (e) => {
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


async function postToken(token) {
    if (token) {
        const updatedToken = {
            x : token.x,
            y : token.y
        }
        const response = await fetch('/api/token_position/' + token.id, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(updatedToken)
        });

        if (!response.ok) {
            console.error('Failed to update token position:', response.statusText);
        }
    }
}

async function updateToken(token) {
    let existingToken = tokens.get(token.id);
    if (existingToken) {
        if (currentToken !== existingToken || mouseAction !== 'drag') {
            existingToken.x = token.x;
            existingToken.y = token.y;
            existingToken.dead = token.dead;
            existingToken.hidden = token.hidden;
        }
    } else {
        await addToken(token);
    }
    draw();
}

// Helper functions
function getMousePos(e) {
    const rect = canvas.getBoundingClientRect();
    const mousePosition = {
        x: e.clientX - rect.left,
        y: e.clientY - rect.top
    };
    return toRelativeCanvasPosition(mousePosition);
}

function getTokenSize(){
    const sliderValue = parseInt(tokenSizeSlider.max) - parseInt(tokenSizeSlider.value)
    return canvas.width / sliderValue
}

function isHoveringToken(token, mousePos) {
    const tokenSize = getTokenSize()
    const relativeTokenWidth = tokenSize / canvas.width;
    const relativeTokenHeight = tokenSize / canvas.height;
    return (
        mousePos.x > token.x &&
        mousePos.x < token.x + relativeTokenWidth &&
        mousePos.y > token.y &&
        mousePos.y < token.y + relativeTokenHeight
    );
}

function drawToken(token, ctx) {
    const tokenSize = getTokenSize();
    if (token.img.complete) { // Ensure image is loaded
        const {x, y} = toAbsoluteCanvasPosition({x: token.x, y: token.y});
        ctx.drawImage(token.img, x, y, tokenSize, tokenSize);
        if (token.dead) {
            ctx.strokeStyle = '#8B4513'; // Red overlay
            ctx.lineWidth = tokenSize / 10;
            ctx.beginPath();
            ctx.moveTo(x, y);
            ctx.lineTo(x + tokenSize, y + tokenSize);
            ctx.moveTo(x + tokenSize, y);
            ctx.lineTo(x, y + tokenSize);
            ctx.stroke();
        }
    } else {
        console.log('Image not loaded yet:', token.img.src);
    }
}

function draw() {
    if (!background.complete){
        console.log('Background image not loaded yet.');
        return;
    }

    if (fogEnabled && !fog.complete){
        console.log('Fog of war image not loaded yet.');
        return;
    }

    canvas.width = window.innerWidth - 20; // Adjust for borders
    canvas.height = canvas.width / background.width * background.height;
    const tokenSize = getTokenSize();

    ctx.clearRect(0, 0, canvas.width, canvas.height); // Clear canvas
    ctx.drawImage(background, 0, 0, canvas.width, canvas.height); // Draw background
    console.log("fogToggler value:", fogEnabled);

    tokens.values().forEach(token => {
        if (token.hidden) {
            drawToken(token, ctx);
        }
    });

    if (fogEnabled && fog.complete) {
        if (gm_mode) {
            ctx.globalAlpha = 0.5; // Set transparency for GM mode
        }
        ctx.drawImage(fog, 0, 0, canvas.width, canvas.height); // Draw fog of war
        ctx.globalAlpha = 1.0; // Reset transparency
    }
    if (isGridView) {
        drawGrid(ctx);
    }
    
    tokens.values().forEach(token => {
        if (!token.hidden) {
            drawToken(token, ctx);
        }
    });

    if ((mouseAction === 'defog') && defogStartPosition && lastMovePosition) {
        console.log('Drawing defog rectangle from', defogStartPosition, 'to', lastMovePosition);
        ctx.strokeStyle = "white";  // Border color
        ctx.lineWidth = 2;          // Border width
        ctx.setLineDash([5, 5]);    // Dashed pattern: 5px dash, 5px gap
        const absoluteDefogStartPosition = toAbsoluteCanvasPosition(defogStartPosition);
        const absoluteLastMovePosition = toAbsoluteCanvasPosition(lastMovePosition);

        // Draw a rectangle
        ctx.strokeRect(absoluteDefogStartPosition.x, absoluteDefogStartPosition.y, absoluteLastMovePosition.x - absoluteDefogStartPosition.x, absoluteLastMovePosition.y - absoluteDefogStartPosition.y); // x, y, width, height
    }
}

function drawGrid(ctx) {
    ctx.strokeStyle = '#8B4513'; // Dark brown color
    ctx.lineWidth = 1; // Line width for grid

    ctx.beginPath(); // Begin a new path to draw the grid

    const increment = getTokenSize();
    // Draw vertical lines
    for (let x = 0; x <= canvas.width; x += increment) {
        ctx.moveTo(x, 0);
        ctx.lineTo(x, canvas.height);
    }

    // Draw horizontal lines
    for (let y = 0; y <= canvas.height; y += increment) {
        ctx.moveTo(0, y);
        ctx.lineTo(canvas.width, y);
    }

    ctx.stroke(); // Render the grid
}

canvas.addEventListener('dragover', (event) => {
    event.preventDefault(); // Prevent default behavior to allow drop
});

canvas.addEventListener('drop', async (event) => {
    event.preventDefault();
    const mousePos = getMousePos(event);
    const files = event.dataTransfer.files;

    for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const formData = new FormData();
        formData.append('file', file);

        const response = await fetch('/api/upload_token', {
            method: 'POST',
            body: file
        });

        if (response.ok) {
            const token = await response.json();
            const tokenSize = parseInt(tokenSizeSlider.value);
            const tokenPosition = getRevativeTokenPosition(mousePos);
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

tokenSizeSlider.addEventListener('input', async (event) => {
    const newSize = event.target.value;
    const response = await fetch('/api/token_size', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
        },
        body: JSON.stringify(parseInt(newSize))
    });

    if (!response.ok) {
        console.error('Failed to set token size:', response.statusText);
    }
    draw(); // Redraw the token with the new size
});

async function loadTokenSize() {
    const response = await fetch('/api/token_size');
    const size = await response.json();
    tokenSizeSlider.value = size;
}

async function loadGridState() {
    const response = await fetch('/api/grid_state');
    const state = await response.json();
    isGridView = state;
    if (isGridView) {
        gridToggle.classList.add('active'); // Add active class when selected
    } else {
        gridToggle.classList.remove('active'); // Remove active class when not selected
    }
}

const gridToggle = document.getElementById('gridToggle');
gridToggle.addEventListener('click', function() {
    gridToggle.value = !gridToggle.value;
    isGridView = !isGridView ; // Toggle the state
    const tokenContainer = document.getElementById('tokenContainer');

    // Change classes or styles based on the toggle state
    if (isGridView) {
        this.classList.add('active'); // Add active class when selected
    } else {
        this.classList.remove('active'); // Remove active class when not selected
    }
    fetch ('/api/grid_state', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
        },
        body: JSON.stringify(isGridView)
    });
    draw();
});

fogToggler.addEventListener('click', function() {
    fogEnabled = !fogEnabled;
    if (fogEnabled) {
        this.classList.add('active');
    } else {
        this.classList.remove('active');
    }

    fetch ('/api/enable_fog', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
        },
        body: JSON.stringify(fogEnabled)
    });
    draw();
});

document.getElementById('refogger').addEventListener('click', async function() {
    const response = await fetch('/api/refog');

    if (!response.ok) {
        console.error('Failed to refog:', response.statusText);
    } else {
        await loadFogOfWar();
        draw();
    }
});

function collapseNavbar() {
    console.log('Collapsing navbar if open.');
    const navbarToggle = document.querySelector('.navbar-toggler');
    const navbarCollapse = document.querySelector('#navbarNav');

    // Check if the navbar is open, then close it
    if (navbarCollapse.classList.contains('show')) {
        navbarToggle.click(); // Simulate a click on the toggler button
    }
}


function updateBackground(src) {
    tokens.clear();
    background.src = "images/maps_resized/" + src; // Prevent caching
    let p = [new Promise((resolve, reject) => {
            background.onload = () => {
                resolve(); // Resolve the promise when the image is loaded
            }
            background.onerror = () => {
                reject(new Error(`Failed to load background image`)); // Reject on image load error
            };
        }), 
        loadGridState(),
        loadFogOfWar(),
        loadTokens(),
        updateFogToggler(),
        loadTokenSize(),
    ];
    Promise.all(p).then(() => {
        draw();
    });
}

const connectWebSocket = () => {
    const protocol = window.location.protocol === "http:" ? "ws:" : "wss:";
    const host = window.location.host;
    const socketUrl = `${protocol}//${host}/api/ws`;

    console.log("Connecting to WebSocket server at:", socketUrl);
    const socket = new WebSocket(socketUrl);

    socket.onopen = function() {
        console.log("Connected to the WebSocket server.");
        socket.send("Hello, server!");
    };

    socket.onmessage = function(event) {
        console.log("Message from server ", event.data);
        const update = JSON.parse(event.data);
        if (update.Fog !== undefined) {
            updateFog(update.Fog);
        }
        if (update.Background !== undefined) {
            updateBackground(update.Background);
        }
        if (update.Token !== undefined) {
            updateToken(update.Token);
        }
        if (update.Removed !== undefined) {
            tokens.delete(update.Removed);
            draw();
        }
        if (update.TokenSize !== undefined) {
            tokenSizeSlider.value = update.TokenSize;
            draw();
        }
        if (update.GridState !== undefined) {
            isGridView = update.GridState;
            if (isGridView) {
                gridToggle.classList.add('active'); // Add active class when selected
            } else {
                gridToggle.classList.remove('active'); // Remove active class when not selected
            }
            draw();
        }
    };

    socket.onclose = function() {
        console.log("Disconnected from WebSocket server.");
        connectWebSocket(); // Reconnect on close
    };
};


connectWebSocket();
Promise.resolve(loadTokens()).then(() => {
    console.log('All tokens loaded and drawn.');
    draw();
});
