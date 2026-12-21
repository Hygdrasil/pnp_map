import { isBooleanValue, isNumberValue, getJson, postJson, appPath } from './api.js';
import { requireElement } from './dom.js';
import { drawAll, drawBackground, mapBounds } from './canvas_helper.js';

export let fogEnabled = false;
export let isGridView = false;

const tokenSizeSlider = requireElement('tokenSize', HTMLInputElement);
const gridToggle = requireElement('gridToggle', HTMLButtonElement);
const fogToggler = requireElement('fogger', HTMLButtonElement);
const refogger = requireElement('refogger', HTMLButtonElement);

export const gm_mode = window.location.pathname.includes('/gm');

if (!gm_mode) {
    for (const element of document.getElementsByClassName('gm-only')) {
        if (element instanceof HTMLElement) element.style.display = 'none';
    }
}

export function getTokenSize(): number {
    const subdivisions = Number.parseInt(tokenSizeSlider.max, 10) - Number.parseInt(tokenSizeSlider.value, 10);
    return subdivisions > 0 ? mapBounds.width / subdivisions : mapBounds.width;
}

export function setTokenSize(size: number): void {
    tokenSizeSlider.value = String(size);
}

export async function loadTokenSize(): Promise<void> {
    const size = await getJson(appPath('/api/token_size'), isNumberValue);
    setTokenSize(size);
}

tokenSizeSlider.addEventListener('input', event => {
    if (!(event.currentTarget instanceof HTMLInputElement)) return;
    const size = Number.parseInt(event.currentTarget.value, 10);
    if (!Number.isInteger(size)) return;
    void postJson(appPath('/api/token_size'), size).catch(error => {
        console.error('Failed to set token size:', error);
    });
    drawAll();
});

export function setGridView(enabled: boolean): void {
    isGridView = enabled;
    gridToggle.classList.toggle('active', enabled);
}

export async function loadGridState(): Promise<void> {
    setGridView(await getJson(appPath('/api/grid_state'), isBooleanValue));
}

gridToggle.addEventListener('click', () => {
    const enabled = !isGridView;
    setGridView(enabled);
    void postJson(appPath('/api/grid_state'), enabled).catch(error => {
        console.error('Failed to save grid state:', error);
    });
    void drawBackground();
});

export async function loadFogToggler(): Promise<void> {
    try {
        updateFog(await getJson(appPath('/api/fog_of_war_enabled'), isBooleanValue));
    } catch (error) {
        console.error('Failed to load fog of war state:', error);
        updateFog(true);
    }
}

fogToggler.addEventListener('click', () => {
    const enabled = !fogEnabled;
    updateFog(enabled);
    void postJson(appPath('/api/enable_fog'), enabled).catch(error => {
        console.error('Failed to update fog of war state:', error);
    });
});

export function updateFog(enabled: boolean): void {
    fogEnabled = enabled;
    fogToggler.classList.toggle('active', enabled);
}

refogger.addEventListener('click', async () => {
    try {
        const response = await fetch(appPath('/api/refog'));
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
    } catch (error) {
        console.error('Failed to refog:', error);
    }
});
