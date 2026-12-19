import { gm_mode } from './user_elements.js';
import { tokens } from './images.js';

export let initiativeOrder = [];

const widget = document.getElementById('initiative-widget');
const dragHandle = document.getElementById('initiative-widget-drag-handle');
const toggleButton = document.getElementById('initiative-widget-toggle');
const content = document.getElementById('initiative-widget-content');
const columnControls = document.getElementById('initiative-column-controls');
const tableBody = document.getElementById('initiative-table-body');
const imageButton = document.getElementById('initiative-image-button');
const imageDialog = document.getElementById('initiative-image-dialog');
const imageCloseButton = document.getElementById('initiative-image-close');
const imageStatus = document.getElementById('initiative-image-status');
const imagePreview = document.getElementById('initiative-image-preview');
const positionStorageKey = 'initiative-widget-position';
const columnStorageKey = 'initiative-widget-collapsed-columns';
const U32_MAX = 4_294_967_295;
const healthIcons = [
    { icon: '👑', label: 'Full health' },
    { icon: '🛡️', label: 'High health' },
    { icon: '⚔️', label: 'Wounded' },
    { icon: '🩸', label: 'Low health' },
    { icon: '☠️', label: 'Dead' },
];
const initiativeColumns = {
    initiative: { label: 'Initiative', compactLabel: '' },
    'max-hp': { label: 'Max HP', compactLabel: '' },
    hp: { label: 'HP', compactLabel: '' },
};
const collapsedColumns = loadCollapsedColumns();

let initiativeVersion = 0;
let activeDrag = null;
let suppressToggleClick = false;
let selectedTokenId = null;
let initiativeImageUrl = null;
let initiativeImageRequest = 0;

function loadCollapsedColumns() {
    try {
        const saved = JSON.parse(localStorage.getItem(columnStorageKey) || '{}');
        return Object.fromEntries(Object.keys(initiativeColumns).map(column => [column, saved[column] === true]));
    } catch (_) {
        return Object.fromEntries(Object.keys(initiativeColumns).map(column => [column, false]));
    }
}

function renderColumnVisibility() {
    const allCollapsed = Object.values(collapsedColumns).every(Boolean);
    widget.classList.toggle('all-columns-collapsed', gm_mode && allCollapsed);

    for (const [column, { label, compactLabel }] of Object.entries(initiativeColumns)) {
        const collapsed = collapsedColumns[column];
        tableBody.closest('table').classList.toggle(`is-column-collapsed-${column}`, collapsed);

        const button = columnControls.querySelector(`[data-column-toggle="${column}"]`);
        button.classList.toggle('is-collapsed', collapsed);
        button.textContent = collapsed ? compactLabel : label;
        button.setAttribute('aria-expanded', String(!collapsed));
        button.setAttribute('aria-label', `${collapsed ? 'Expand' : 'Collapse'} ${label} column`);
        button.title = `${collapsed ? 'Expand' : 'Collapse'} ${label} column`;
    }
}

for (const button of columnControls.querySelectorAll('[data-column-toggle]')) {
    button.addEventListener('click', () => {
        const column = button.dataset.columnToggle;
        collapsedColumns[column] = !collapsedColumns[column];
        renderColumnVisibility();
        try {
            localStorage.setItem(columnStorageKey, JSON.stringify(collapsedColumns));
        } catch (error) {
            console.warn('Could not save collapsed initiative columns:', error);
        }
    });
}
renderColumnVisibility();

function normalizedOrder(order) {
    if (!Array.isArray(order)) return [];

    return order
        .filter(item => item && typeof item.token_id === 'string')
        .map(item => ({
            token_id: item.token_id,
            initiative: Math.min(255, Math.max(0, Math.trunc(Number(item.initiative) || 0))),
            max_hp: Math.min(U32_MAX, Math.max(0, Math.trunc(Number(item.max_hp) || 0))),
            hp: Math.min(U32_MAX, Math.max(0, Math.trunc(Number(item.hp) || 0))),
        }))
        .sort((a, b) => b.initiative - a.initiative);
}

function healthStatus(entry) {
    if (entry.max_hp === 0) return { ...healthIcons[0], label: 'No maximum HP' };
    if (entry.hp >= entry.max_hp) return healthIcons[0];
    if (entry.hp === 0) return healthIcons[4];

    const healthRatio = entry.hp / entry.max_hp;
    if (healthRatio > 2 / 3) return healthIcons[1];
    if (healthRatio > 1 / 3) return healthIcons[2];
    return healthIcons[3];
}

function renderInitiative() {
    tableBody.replaceChildren();
    columnControls.hidden = !gm_mode;
    const showHealthIcons = !gm_mode && initiativeOrder.some(entry => entry.max_hp > 0);
    const initiativeDigits = Math.max(1, ...initiativeOrder.map(entry => String(entry.initiative).length));
    const maxHpDigits = Math.max(1, ...initiativeOrder.map(entry => String(entry.max_hp).length));
    const hpDigits = Math.max(1, ...initiativeOrder.map(entry => String(entry.hp).length));

    for (const entry of initiativeOrder) {
        const token = tokens.get(entry.token_id);
        if (!token) continue;

        const row = document.createElement('tr');
        row.dataset.tokenId = entry.token_id;
        row.classList.toggle('is-selected', entry.token_id === selectedTokenId);
        const imageCell = document.createElement('td');
        imageCell.className = 'initiative-image-cell';
        const imageContent = document.createElement('div');
        imageContent.className = 'initiative-image-content';

        const image = document.createElement('img');
        image.className = 'initiative-image';
        image.alt = 'Initiative participant';
        image.src = token.img.src;
        imageContent.append(image);

        if (showHealthIcons) {
            const status = healthStatus(entry);
            const healthIcon = document.createElement('span');
            healthIcon.className = 'initiative-health-icon';
            healthIcon.textContent = status.icon;
            healthIcon.setAttribute('role', 'img');
            healthIcon.setAttribute('aria-label', status.label);
            healthIcon.title = status.label;
            imageContent.append(healthIcon);
        }

        imageCell.append(imageContent);
        row.append(imageCell);

        if (gm_mode) {
            const valueCell = document.createElement('td');
            valueCell.className = 'initiative-value-cell';
            valueCell.dataset.column = 'initiative';

            const value = document.createElement('input');
            value.className = 'initiative-value';
            value.style.width = `calc(${initiativeDigits + 1}ch + 1em)`;
            value.type = 'number';
            value.min = '0';
            value.max = '255';
            value.step = '1';
            value.value = String(entry.initiative);
            value.setAttribute('aria-label', 'Initiative value');
            value.title = 'Initiative';
            value.addEventListener('change', () => updateInitiativeEntry(entry.token_id, value, 'initiative'));

            valueCell.append(value);
            row.append(valueCell);

            const maxHpCell = document.createElement('td');
            maxHpCell.className = 'initiative-value-cell';
            maxHpCell.dataset.column = 'max-hp';

            const maxHp = document.createElement('input');
            maxHp.className = 'initiative-value initiative-hp-value';
            maxHp.style.width = `calc(${maxHpDigits + 1}ch + 1em)`;
            maxHp.type = 'number';
            maxHp.min = '0';
            maxHp.max = String(U32_MAX);
            maxHp.step = '1';
            maxHp.value = String(entry.max_hp);
            maxHp.setAttribute('aria-label', 'Maximum hit points');
            maxHp.title = 'Max HP';
            maxHp.addEventListener('change', () => updateInitiativeEntry(entry.token_id, maxHp, 'max_hp'));

            maxHpCell.append(maxHp);
            row.append(maxHpCell);

            const hpCell = document.createElement('td');
            hpCell.className = 'initiative-value-cell';
            hpCell.dataset.column = 'hp';

            const hp = document.createElement('input');
            hp.className = 'initiative-value initiative-hp-value';
            hp.style.width = `calc(${hpDigits + 1}ch + 1em)`;
            hp.type = 'number';
            hp.min = '0';
            hp.max = String(U32_MAX);
            hp.step = '1';
            hp.value = String(entry.hp);
            hp.setAttribute('aria-label', 'Hit points');
            hp.title = 'Hit points';
            hp.addEventListener('change', () => updateInitiativeEntry(entry.token_id, hp, 'hp'));

            hpCell.append(hp);
            row.append(hpCell);
        }

        tableBody.append(row);
    }
}

export function setInitiative(initiative) {
    initiativeVersion += 1;
    initiativeOrder = normalizedOrder(initiative);
    renderInitiative();
}

export function refreshInitiative() {
    renderInitiative();
}

export function selectInitiativeToken(tokenId, expand = false) {
    selectedTokenId = tokenId;

    for (const row of tableBody.rows) {
        row.classList.toggle('is-selected', row.dataset.tokenId === tokenId);
    }

    if (expand && initiativeOrder.some(entry => entry.token_id === tokenId)) {
        setExpanded(true);
    }
}

async function updateInitiativeEntry(tokenId, input, field) {
    const maxValue = field === 'initiative' ? 255 : U32_MAX;
    const parsedValue = Number(input.value);
    if (!Number.isInteger(parsedValue) || parsedValue < 0 || parsedValue > maxValue) {
        const current = initiativeOrder.find(entry => entry.token_id === tokenId);
        input.value = String(current?.[field] ?? 0);
        return;
    }

    const previousOrder = initiativeOrder;
    const nextOrder = initiativeOrder.map(entry => entry.token_id === tokenId
        ? (field === 'max_hp'
            ? { ...entry, max_hp: parsedValue, hp: parsedValue }
            : { ...entry, [field]: parsedValue })
        : entry);
    setInitiative(nextOrder);

    try {
        const response = await fetch('/api/initiative', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(field === 'max_hp'
                ? { token_id: tokenId, max_hp: parsedValue, hp: parsedValue }
                : { token_id: tokenId, [field]: parsedValue }),
        });
        if (!response.ok) throw new Error(response.statusText || `HTTP ${response.status}`);
    } catch (error) {
        console.error('Failed to update initiative entry:', error);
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
    imageButton.addEventListener('click', async () => {
        imageDialog.showModal();
        imagePreview.hidden = true;
        imageStatus.hidden = false;
        imageStatus.textContent = 'Generating image…';
        const requestId = ++initiativeImageRequest;

        try {
            const params = new URLSearchParams({
                background: getComputedStyle(document.body).backgroundColor,
                _: String(Date.now()),
            });
            const response = await fetch(`/api/initiative/image?${params}`, { cache: 'no-store' });
            if (!response.ok) throw new Error(response.statusText || `HTTP ${response.status}`);

            const imageUrl = URL.createObjectURL(await response.blob());
            if (requestId !== initiativeImageRequest || !imageDialog.open) {
                URL.revokeObjectURL(imageUrl);
                return;
            }

            if (initiativeImageUrl) URL.revokeObjectURL(initiativeImageUrl);
            initiativeImageUrl = imageUrl;
            imagePreview.src = imageUrl;
            await imagePreview.decode();
            if (requestId !== initiativeImageRequest || !imageDialog.open) return;

            imagePreview.hidden = false;
            imageStatus.hidden = true;
        } catch (error) {
            if (requestId !== initiativeImageRequest || !imageDialog.open) return;
            console.error('Failed to load initiative image:', error);
            imageStatus.textContent = 'Could not generate the initiative image.';
        }
    });
    imageCloseButton.addEventListener('click', () => imageDialog.close());
    imageDialog.addEventListener('click', event => {
        if (event.target === imageDialog) imageDialog.close();
    });
    imageDialog.addEventListener('close', () => {
        initiativeImageRequest += 1;
        if (initiativeImageUrl) URL.revokeObjectURL(initiativeImageUrl);
        initiativeImageUrl = null;
        imagePreview.removeAttribute('src');
        imagePreview.hidden = true;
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
