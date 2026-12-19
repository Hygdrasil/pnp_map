const canvas = document.getElementById('canvas');
const ctx = canvas.getContext('2d');

// Load background image
const background = new Image();
background.src = 'images/active_map';

// Array to hold multiple tokens
let tokens = new Map();
let currentToken = null;

function addToken(token){
    const tokenImage = new Image();
    tokenImage.src = token.path; // Set each token's image path
    tokens.set(token.id, {
        x: token.x, // Random starting position
        y: token.y,
        id: token.id,
        width: 50,
        height: 50,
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
    return currentToken;
}

function moveSelectedToken(position) {
    if (currentToken && currentToken.isDragging) {
        currentToken.x = position.x - currentToken.width / 2;
        currentToken.y = position.y - currentToken.height / 2;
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
    selectTokenAtPosition(mousePos);
});

canvas.addEventListener('mousemove', (e) => {
    const mousePos = getMousePos(e);
    moveSelectedToken(mousePos);
});

canvas.addEventListener('mouseup', async () => {
    await releaseSelectedToken();
});

canvas.addEventListener('touchstart', (e) => {
    const touchPos = getTouchPos(e);
    if (selectTokenAtPosition(touchPos))
    {
        e.preventDefault(); // Prevent scrolling
    }
});

canvas.addEventListener('touchmove', (e) => {
    const touchPos = getTouchPos(e);
    if (currentToken){
        moveSelectedToken(touchPos);
        e.preventDefault(); // Prevent scrolling
    }
});

canvas.addEventListener('touchend', async (e) => {
    if (currentToken)
    {
        await releaseSelectedToken();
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
    return (
        mousePos.x > token.x &&
        mousePos.x < token.x + token.width &&
        mousePos.y > token.y &&
        mousePos.y < token.y + token.height
    );
}

function draw() {
    ctx.clearRect(0, 0, canvas.width, canvas.height); // Clear canvas
    ctx.drawImage(background, 0, 0, canvas.width, canvas.height); // Draw background
    
    // Draw all tokens
    tokens.values().forEach(token => {
        if (token.img.complete) { // Ensure image is loaded
            ctx.drawImage(token.img, token.x, token.y, token.width, token.height);
        } else {
            console.log('Image not loaded yet:', token.img.src);
        }
    });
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

// Load tokens when the page is ready
background.onload = loadTokens;
setInterval(async () => {
    await updateTokenPositions();
}, 1000); // Call every 5 seconds
