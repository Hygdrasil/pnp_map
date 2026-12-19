import { gm_mode } from './user_elements.js';

export let initiativeOrder = [];

const widget = document.getElementById('initiative-widget');
const dragHandle = document.getElementById('initiative-widget-drag-handle');
const toggleButton = document.getElementById('initiative-widget-toggle');
const content = document.getElementById('initiative-widget-content');
const tableBody = document.getElementById('initiative-table-body');
const positionStorageKey = 'initiative-widget-position';

let initiativeVersion = 0;
let activeDrag = null;
let suppressToggleClick = false;

function normalizedOrder(order) {
    if (!Array.isArray(order)) return [];

    return order
        .filter(item => item && typeof item.image === 'string')
        .map(item => ({
            image: item.image,
            initiative: Math.min(255, Math.max(0, Math.trunc(Number(item.initiative) || 0))),
        }))
        .sort((a, b) => b.initiative - a.initiative);
}

function renderInitiative() {
    tableBody.replaceChildren();

    for (const entry of initiativeOrder) {
        const row = document.createElement('tr');
        const imageCell = document.createElement('td');
        imageCell.className = 'initiative-image-cell';

        const image = document.createElement('img');
        image.className = 'initiative-image';
        image.alt = 'Initiative participant';
        image.src = `/${entry.image.replace(/^\/+/, '')}`;
        imageCell.append(image);
        row.append(imageCell);

        if (gm_mode) {
            const valueCell = document.createElement('td');
            valueCell.className = 'initiative-value-cell';

            const value = document.createElement('input');
            value.className = 'initiative-value';
            value.type = 'number';
            value.min = '0';
            value.max = '255';
            value.step = '1';
            value.value = String(entry.initiative);
            value.setAttribute('aria-label', 'Initiative value');
            value.addEventListener('change', () => updateInitiativeValue(entry.image, value));

            valueCell.append(value);
            row.append(valueCell);
        }

        tableBody.append(row);
    }
}

export function setInitiative(initiative) {
    initiativeVersion += 1;
    initiativeOrder = normalizedOrder(initiative);
    renderInitiative();
}

async function updateInitiativeValue(image, input) {
    const parsedValue = Number(input.value);
    if (!Number.isInteger(parsedValue) || parsedValue < 0 || parsedValue > 255) {
        const current = initiativeOrder.find(entry => entry.image === image);
        input.value = String(current?.initiative ?? 0);
        return;
    }

    const previousOrder = initiativeOrder;
    const nextOrder = initiativeOrder.map(entry => entry.image === image
        ? { ...entry, initiative: parsedValue }
        : entry);
    setInitiative(nextOrder);

    try {
        const response = await fetch('/api/initiative', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ image, initiative: parsedValue }),
        });
        if (!response.ok) throw new Error(response.statusText || `HTTP ${response.status}`);
    } catch (error) {
        console.error('Failed to update initiative:', error);
        setInitiative(previousOrder);
    }
}

function setExpanded(expanded) {
    widget.classList.toggle('is-collapsed', !expanded);
    content.hidden = !expanded;
    toggleButton.setAttribute('aria-expanded', String(expanded));
    toggleButton.setAttribute('aria-label', expanded ? 'Close initiative order' : 'Open initiative order');
    toggleButton.title = expanded ? 'Close initiative order' : 'Open initiative order';
    clampWidgetToViewport(true);
}

function clampWidgetToViewport(save = false) {
    const bounds = widget.getBoundingClientRect();
    const currentLeft = Number.parseFloat(widget.style.left) || bounds.left;
    const currentTop = Number.parseFloat(widget.style.top) || bounds.top;
    const maxLeft = Math.max(0, window.innerWidth - bounds.width);
    const maxTop = Math.max(0, window.innerHeight - bounds.height);
    const left = Math.min(maxLeft, Math.max(0, currentLeft));
    const top = Math.min(maxTop, Math.max(0, currentTop));

    widget.style.left = `${left}px`;
    widget.style.top = `${top}px`;
    widget.style.right = 'auto';
    widget.style.bottom = 'auto';

    if (save) savePosition(left, top);
}

function savePosition(left, top) {
    try {
        localStorage.setItem(positionStorageKey, JSON.stringify({ left, top }));
    } catch (error) {
        console.warn('Could not save initiative panel position:', error);
    }
}

function restorePosition() {
    try {
        const stored = JSON.parse(localStorage.getItem(positionStorageKey) || 'null');
        if (Number.isFinite(stored?.left) && Number.isFinite(stored?.top)) {
            widget.style.left = `${stored.left}px`;
            widget.style.top = `${stored.top}px`;
        }
    } catch (error) {
        console.warn('Could not restore initiative panel position:', error);
    }
}

function beginDrag(event) {
    if (event.button !== undefined && event.button !== 0) return;

    const bounds = widget.getBoundingClientRect();
    activeDrag = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        startLeft: bounds.left,
        startTop: bounds.top,
        moved: false,
    };

    const captureTarget = event.target instanceof Element
        ? (event.target.closest('button') || dragHandle)
        : dragHandle;
    try {
        captureTarget.setPointerCapture(event.pointerId);
    } catch (_) {
        // Pointer capture is optional; the header still handles normal mouse movement.
    }
}

function moveWidget(event) {
    if (!activeDrag || event.pointerId !== activeDrag.pointerId) return;

    const deltaX = event.clientX - activeDrag.startX;
    const deltaY = event.clientY - activeDrag.startY;
    if (!activeDrag.moved && Math.hypot(deltaX, deltaY) < 5) return;
    activeDrag.moved = true;

    const bounds = widget.getBoundingClientRect();
    const maxLeft = Math.max(0, window.innerWidth - bounds.width);
    const maxTop = Math.max(0, window.innerHeight - bounds.height);
    const left = Math.min(maxLeft, Math.max(0, activeDrag.startLeft + deltaX));
    const top = Math.min(maxTop, Math.max(0, activeDrag.startTop + deltaY));
    widget.style.left = `${left}px`;
    widget.style.top = `${top}px`;
    widget.style.right = 'auto';
    widget.style.bottom = 'auto';
    event.preventDefault();
}

function endDrag(event) {
    if (!activeDrag || event.pointerId !== activeDrag.pointerId) return;
    if (activeDrag.moved) {
        const bounds = widget.getBoundingClientRect();
        savePosition(bounds.left, bounds.top);
        suppressToggleClick = true;
        window.setTimeout(() => { suppressToggleClick = false; }, 0);
    }
    activeDrag = null;
}

export async function initializeInitiativeOverlay() {
    if (!widget) return;

    restorePosition();
    clampWidgetToViewport();
    renderInitiative();

    toggleButton.addEventListener('click', event => {
        if (suppressToggleClick) {
            event.preventDefault();
            return;
        }
        setExpanded(widget.classList.contains('is-collapsed'));
    });
    dragHandle.addEventListener('pointerdown', beginDrag);
    dragHandle.addEventListener('pointermove', moveWidget);
    dragHandle.addEventListener('pointerup', endDrag);
    dragHandle.addEventListener('pointercancel', endDrag);
    window.addEventListener('resize', () => clampWidgetToViewport(true));

    const versionWhenFetchStarted = initiativeVersion;
    try {
        const response = await fetch('/api/initiative');
        if (!response.ok) throw new Error(response.statusText || `HTTP ${response.status}`);
        const initiative = await response.json();
        if (versionWhenFetchStarted === initiativeVersion) setInitiative(initiative);
    } catch (error) {
        console.error('Failed to load initiative order:', error);
    }
}
