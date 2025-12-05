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
let defogStartPosition = null;
let lastMovePosition = null;

function addToken(token){
    return new Promise((resolve, reject) => {
        const tokenImage = new Image();
        tokenImage.onload = () => {
            tokens.set(token.id, {
                x: token.x,
                y: token.y,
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
    if (enabled != fogOfWarEnabled){
        enableFogOfWar(enabled);
    }
    if (fogOfWarEnabled) {
        await loadFogOfWar();
    }
    draw();

}

function enableFogOfWar(enable){
    if (enable != fogOfWarEnabled){
        fogOfWarEnabled = enable;
        let fogger = document.getElementById('fogger');
        if (fogOfWarEnabled) {
            fogger.classList.add('active');
        } else {
            fogger.classList.remove('active');
        }
        let defogger = document.getElementById('defogger');
        if (defogMode) {
            defogger.classList.remove('active');
            defogMode = false;
        }  1
    }
}

async function loadFogOfWarSettings(){
    const response = await fetch('/api/fog_of_war_enabled');
    fogOfWarEnabled = await response.json();
    return fogOfWarEnabled;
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
    } else {
        selectTokenAtPosition(position);
    }
}

async function updateFogOfWare(area) {
    if (!fogOfWarEnabled || !defogStartPosition || !defogMode) {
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
        lastMovePosition = position;
        draw();
    } else {
        moveSelectedToken(position);
    }
}

async function onTouchEnd(position) {
    if (defogMode) {
        area = {start: defogStartPosition, end: position};
        await updateFogOfWare(area);
        defogStartPosition = null;

    } else {
        await releaseSelectedToken();
    }
}

function moveSelectedToken(position) {
    tokenSize = parseInt(tokenSizeSlider.value);
    if (currentToken && currentToken.isDragging) {
        currentToken.x = position.x - tokenSize / 2;
        currentToken.y = position.y - tokenSize / 2;
        draw();
    }
}

async function releaseSelectedToken() {
    if (currentToken) {
        currentToken.isDragging = false;
        await postToken(currentToken);
    }
    currentToken = null; // Reset currentToken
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
    {   const touchPos = getTouchPos(e);
        await onTouchEnd(touchPos);
        e.preventDefault(); // Prevent scrolling
    }
});


async function postToken(token) {
    // Check if the token is valid and has changed position
    if (token) {

        const updatedToken = {
            x : token.x,
            y : token.y,
            id : token.id,
            path : token.img.src
        }
        console.log('Updating token position to: {}', updatedToken);
        const response = await fetch('/api/update_token', {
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

async function updateToken(token) {
    const existingToken = tokens.get(token.id);
    if (existingToken) {
        if (currentToken !== existingToken) {
            existingToken.x = token.x;
            existingToken.y = token.y;
        }
    } else {
        await addToken(token);
    }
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
    const tokenSize = parseInt(tokenSizeSlider.value);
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

    if (fogOfWarEnabled && !fog.complete){
        console.log('Fog of war image not loaded yet.');
        return;
    }
    canvas.width = background.width;
    canvas.height = background.height;
    ctx.clearRect(0, 0, canvas.width, canvas.height); // Clear canvas
    ctx.drawImage(background, 0, 0, canvas.width, canvas.height); // Draw background
    if (fogOfWarEnabled){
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

    if (defogMode && defogStartPosition && lastMovePosition) {
        console.log('Drawing defog rectangle from', defogStartPosition, 'to', lastMovePosition);
        ctx.strokeStyle = "white";  // Border color
        ctx.lineWidth = 2;          // Border width
        ctx.setLineDash([5, 5]);    // Dashed pattern: 5px dash, 5px gap

        // Draw a rectangle
        ctx.strokeRect(defogStartPosition.x, defogStartPosition.y, lastMovePosition.x - defogStartPosition.x, lastMovePosition.y - defogStartPosition.y); // x, y, width, height
    }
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
    draw();
});

document.getElementById('fogger').addEventListener('click', function() {
    fogOfWarEnabled = !fogOfWarEnabled;
    if (fogOfWarEnabled) {
        this.classList.add('active');
    } else {
        this.classList.remove('active');
    }
    fetch ('/api/enable_fog', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
        },
        body: JSON.stringify(fogOfWarEnabled)
    });
});

document.getElementById('defogger').addEventListener('click', function() {
    defogMode = !defogMode;
    if (defogMode) {
        this.classList.add('active');
    } else {
        this.classList.remove('active');
    }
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


let client_id = null;

const connectWebSocket = () => {
    const protocol = window.location.protocol === "ws:" ? "ws:" : "wss:";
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
            handleBackground(update.Background);
        }
        if (update.Token !== undefined) {
            updateToken(update.Token);
        }
        if (update.TokenSize !== undefined) {
            tokenSizeSlider.value = update.TokenSize;
            draw();
        }
    };

    socket.onclose = function() {
        console.log("Disconnected from WebSocket server.");
    };
};
fetch('/api/client_id')
    .then((response) => {
        if (!response.ok) {
            throw new Error('Network response was not ok');
        }
        return response.json(); // Return the result of response.json() directly
    })
    .then(async (data) => {
        console.log('Client ID fetched', data);
        client_id = data; // Assign the fetched client_id
        connectWebSocket();
        await loadTokens();
    })
    .catch((error) => {
        console.error('There has been a problem with your fetch operation:', error);
    });


