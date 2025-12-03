const canvas = document.getElementById('canvas');
const ctx = canvas.getContext('2d');
const tokenSizeSlider = document.getElementById('tokenSize');
tokenSizeSlider.value = loadTokenSize();

// Load background image
const background = new Image();
background.src = 'images/active_map';
let fog = new Image();
fog.src = 'api/fog_of_war';

// Array to hold multiple tokens
let tokens = new Map();
let currentToken = null;
let isGridView = false;
let fogOfWarEnabled = true;
let defogMode = false;
let defogStartPosition = {x: 0, y: 0};
let defogStart = false;

function addToken(token){
    const tokenImage = new Image();
    tokenImage.src = token.path; // Set each token's image path
    tokens.set(token.id, {
        x: token.x, // Random starting position
        y: token.y,
        id: token.id,
        isDragging: false,
        img: tokenImage
    });
    return new Promise((resolve, reject) => {
        tokenImage.onload = () => {
            resolve(); // Resolve the promise when the image is loaded
            console.log('Loaded image for token:', token.id);
        }
        tokenImage.onerror = () => {
            reject(new Error(`Failed to load image at ${token.path}`)); // Reject on image load error
        };
    });
}

// Load tokens from server
async function loadTokens() {
    const response = await fetch('/api/tokens');
    const tokenData = await response.json();
    
    const loadPromises = tokenData.map(data => {addToken(data);});

    
    // Wait for all images to load before drawing
    await Promise.all(loadPromises);
    draw(); // Draw the tokens after all images are loaded
}

async function loadFogOfWar() {
    fog = new Image();
    const timestamp = new Date().getTime(); // Get the current timestamp
    fog.src = 'api/fog_of_war?' + escape(new Date());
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

function getTouchPos(e) {
    return {
        x: e.touches[0].clientX - canvas.getBoundingClientRect().left,
        y: e.touches[0].clientY - canvas.getBoundingClientRect().top
    };
}

// Move events 

function selectTokenAtPosition(position) {
    currentToken = [...tokens.values()].find(token => isHoveringToken(token, position));
    if (currentToken) {
        currentToken.isDragging = true;
    }
    else {
        console.log('No token selected for moving.', position, tokens, tokenSizeSlider.value);
    }
    return currentToken;
}

function onTouchStart(position) {
    if (defogMode) {
        defogStartPosition = position;
        defogStart = true;
    } else {
        selectTokenAtPosition(position);
    }
}

async function updateFogOfWare(area) {
    if (!fogOfWarEnabled || !defogStart || !defogMode) {
        return;
    }

    const response = await fetch('/api/defog', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({start: {x: parseInt(area.start.x), y: parseInt(area.start.y)}, end: {x: parseInt(area.end.x), y: parseInt(area.end.y)}}) // Send updated token position in an array
    });

    if (!response.ok) {
        console.error('Failed to update fog of war:', response.statusText);
    } else {
        await loadFogOfWar();
        draw();
    }
}


async function onTouchMove(position) {
    if (defogMode) {
    } else {
        moveSelectedToken(position);
    }
}

async function onTouchEnd(position) {
    if (defogMode) {
        area = {start: defogStartPosition, end: position};
        await updateFogOfWare(area);
        defogStart = false;
    } else {
        await releaseSelectedToken();
    }
}

function moveSelectedToken(position) {
    tokenSize = parseFloat(tokenSizeSlider.value);
    if (currentToken && currentToken.isDragging) {
        currentToken.x = position.x - tokenSize / 2;
        currentToken.y = position.y - tokenSize / 2;
        draw();
    }
}

async function releaseSelectedToken() {
    if (currentToken) {
        currentToken.isDragging = false;
        await updateToken(currentToken);
    }
    currentToken = null; // Reset currentToken
}
canvas.addEventListener('mousedown', (e) => {
    const mousePos = getMousePos(e);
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
    const touchPos = getTouchPos(e);
    if (onTouchStart(touchPos))
    {
        e.preventDefault(); // Prevent scrolling
    }
});

canvas.addEventListener('touchmove', async (e) => {
    const touchPos = getTouchPos(e);
    if (currentToken){
        await onTouchMove(touchPos);
        e.preventDefault(); // Prevent scrolling
    }
});

canvas.addEventListener('touchend', async (e) => {
    if (currentToken)
    {
        const touchPos = getTouchPos(e);
        await onTouchEnd(touchPos);
        e.preventDefault(); // Prevent scrolling
    }
});


async function updateToken(token) {
    // Check if the token is valid and has changed position
    if (token) {

        const updatedToken = {
            x : token.x,
            y : token.y,
            id : token.id,
            path : token.img.src
        }
        console.log('Updating token position to: {}', updatedToken);
        const response = await fetch('/api/update_tokens', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(updatedToken) // Send updated token position in an array
        });

        if (!response.ok) {
            console.error('Failed to update token position:', response.statusText);
        } else {
            const updatedData = await response.json();
            // Optionally handle server response data
        }
    }
}

async function updateTokenPositions() {
    const response = await fetch('/api/tokens');
    const updatedTokens = await response.json();

    // Update the positions of all tokens
    let promises = [];
    updatedTokens.forEach(token => {
        const existingToken = tokens.get(token.id);
        if (existingToken) {
            if (currentToken !== existingToken) {
                existingToken.x = token.x;
                existingToken.y = token.y;
            }
        }
        else {
            let p = addToken(token);
            console.log('Adding new token from server:', token);
            promises.push(p);
        }
    });
    await Promise.all(promises);
    draw();
}

// Helper functions
function getMousePos(e) {
    const rect = canvas.getBoundingClientRect();
    return {
        x: e.clientX - rect.left,
        y: e.clientY - rect.top
    };
}

function isHoveringToken(token, mousePos) {
    const tokenSize = parseFloat(tokenSizeSlider.value);
    return (
        mousePos.x > token.x &&
        mousePos.x < token.x + tokenSize &&
        mousePos.y > token.y &&
        mousePos.y < token.y + tokenSize
    );
}

function draw() {
    if (!background.complete){
        console.log('Background image not loaded yet.');
        return;
    }

    canvas.width = background.width;
    canvas.height = background.height;
    ctx.clearRect(0, 0, canvas.width, canvas.height); // Clear canvas
    ctx.drawImage(background, 0, 0, canvas.width, canvas.height); // Draw background
    if (fogOfWarEnabled) {
        if (!fog.complete){
            console.log('Fog of war image not loaded yet.');
            return;
        }
        ctx.drawImage(fog, 0, 0, canvas.width, canvas.height); // Draw fog of war
    }
    if (isGridView) {
        drawGrid(ctx);
    }
    
    // Draw all tokens
    const tokenSize = parseInt(tokenSizeSlider.value); // Ensure tokenSize is an integer
    tokens.values().forEach(token => {
        if (token.img.complete) { // Ensure image is loaded
            ctx.drawImage(token.img, token.x, token.y, tokenSize, tokenSize);
        } else {
            console.log('Image not loaded yet:', token.img.src);
        }
    });
}

function drawGrid(ctx) {
    const gridSize = parseInt(tokenSizeSlider.value); // Ensure gridSize is an integer
    ctx.strokeStyle = '#8B4513'; // Dark brown color
    ctx.lineWidth = 1; // Line width for grid

    ctx.beginPath(); // Begin a new path to draw the grid

    console.log('Drawing grid with size: ', gridSize, canvas.width);
    
    // Draw vertical lines
    for (let x = 0; x <= canvas.width; x += gridSize) {
        ctx.moveTo(x, 0);
        ctx.lineTo(x, canvas.height);
    }

    // Draw horizontal lines
    for (let y = 0; y <= canvas.height; y += gridSize) {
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
            token.x = mousePos.x - 25; // Adjust positioning as needed
            token.y = mousePos.y - 25;
            // Rename this variable to avoid conflict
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
        body: JSON.stringify(parseFloat(newSize))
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

const gridToggle = document.getElementById('gridToggle');
gridToggle.addEventListener('click', function() {
    isGridView = !isGridView ; // Toggle the state
    const tokenContainer = document.getElementById('tokenContainer');

    // Change classes or styles based on the toggle state
    if (isGridView) {
        this.classList.add('active'); // Add active class when selected
    } else {
        this.classList.remove('active'); // Remove active class when not selected
    }
});


const connectWebSocket = () => {
    const protocol = window.location.protocol === "ws:";
    const host = window.location.host;
    const socketUrl = `${protocol}//${host}`;

    const socket = new WebSocket("ws://192.168.188.3:8080");

    socket.onopen = function() {
        console.log("Connected to the WebSocket server.");
        socket.send("Hello, server!");
    };

    socket.onmessage = function(event) {
        console.log("Message from server ", event.data);
        //const greeting = JSON.parse(event.data);
        //console.log(greeting.message);
    };

    socket.onclose = function() {
        console.log("Disconnected from WebSocket server.");
    };
};

// Call this function for multiple clients
connectWebSocket();

// Load tokens when the page is ready
background.onload = loadTokens;
setInterval(async () => {
    await loadFogOfWar();
    await loadTokenSize();
    await updateTokenPositions();
    draw();
}, 10000); // Call every 5 seconds
