import { draw, canvas_container, drawBackground, drawFog } from './canvas_helper.js';

import {
    loadFogOfWar,
} from './images.js';

export let fogEnabled = false;
export let isGridView = false;
const tokenSizeSlider = document.getElementById('tokenSize');

export const gm_mode = window.location.pathname.includes('/gm');
if (!gm_mode) {
    const elements = document.getElementsByClassName('gm-only');
    for (let element of elements) {
        element.style.display = 'none';
    }
}

export function getTokenSize() {
    const sliderValue = parseInt(tokenSizeSlider.max) - parseInt(tokenSizeSlider.value)
    return canvas_container.width / sliderValue
}

export function setTokenSize(size) {
    tokenSizeSlider.value = size;
}

export async function loadTokenSize() {
    const response = await fetch('/api/token_size');
    const size = await response.json();
    tokenSizeSlider.value = size;
}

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

export function setGridView(val) {
    isGridView = val;
    if (isGridView) {
        gridToggle.classList.add('active');
    } else {
        gridToggle.classList.remove('active');
    }
}

export async function loadGridState() {
    const response = await fetch('/api/grid_state');
    const state = await response.json();
    setGridView(state);
}

const gridToggle = document.getElementById('gridToggle');
gridToggle.addEventListener('click', function () {
    setGridView(!isGridView);
    fetch('/api/grid_state', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
        },
        body: JSON.stringify(isGridView)
    });
    drawBackground();
});

const fogToggler = document.getElementById('fogger');
export async function loadFogToggler() {
    try {
        const response = await fetch('/api/fog_of_war_enabled');
        const enabled = await response.json();

        console.log('Fog of war enabled status:', enabled);
        await updateFog(enabled);
    } catch (error) {
        console.error('Error fetching fog of war status:', error);
        await updateFog(true);
    }
}

fogToggler.addEventListener('click', function () {
    Promise.resolve(updateFog(!fogEnabled))
        .then(() => {
            fetch('/api/enable_fog', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify(fogEnabled)
            });
            drawFog();
        });
});

export async function updateFog(enable) {
    if (enable != fogEnabled) {
        fogEnabled = enable;
        if (fogEnabled) {
            fogToggler.classList.add('active');
        } else {
            fogToggler.classList.remove('active');
        }
    }
    if (fogEnabled) {
        await loadFogOfWar();
    }
}

document.getElementById('refogger').addEventListener('click', async function () {
    const response = await fetch('/api/refog');

    if (!response.ok) {
        console.error('Failed to refog:', response.statusText);
    } else {
        await loadFogOfWar();
        drawFog();
    }
});