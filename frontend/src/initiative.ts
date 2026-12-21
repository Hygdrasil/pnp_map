import { getJson, isRecord, postJson, appPath } from './api.js';
import { requireElement } from './dom.js';
import { gm_mode } from './user_elements.js';
import { tokens } from './images.js';
import type { InitiativeOrder, InitiativeSelectionUpdate, InitiativeUpdate, Stats, TokenImage } from './types.js';

type InitiativeField = 'initiative' | 'max_hp' | 'hp';
type InitiativeColumn = 'initiative' | 'max-hp' | 'hp';

interface DragState {
    readonly pointerId: number;
    readonly startX: number;
    readonly startY: number;
    readonly startLeft: number;
    readonly startTop: number;
    moved: boolean;
}

interface SavedPosition {
    readonly left: number;
    readonly top: number;
}

interface HealthIcon {
    readonly icon: string;
    readonly label: string;
}

export let initiativeOrder: InitiativeOrder = [];

const widget = requireElement('initiative-widget', HTMLElement);
const dragHandle = requireElement('initiative-widget-drag-handle', HTMLElement);
const toggleButton = requireElement('initiative-widget-toggle', HTMLButtonElement);
const content = requireElement('initiative-widget-content', HTMLElement);
const columnControls = requireElement('initiative-column-controls', HTMLElement);
const tableBody = requireElement('initiative-table-body', HTMLTableSectionElement);
const positionStorageKey = 'initiative-widget-position';
const columnStorageKey = 'initiative-widget-collapsed-columns';
const U32_MAX = 4_294_967_295;
const healthIcons: Record<'full' | 'high' | 'wounded' | 'low' | 'dead', HealthIcon> = {
    full: { icon: '👑', label: 'Full health' },
    high: { icon: '🛡️', label: 'High health' },
    wounded: { icon: '⚔️', label: 'Wounded' },
    low: { icon: '🩸', label: 'Low health' },
    dead: { icon: '☠️', label: 'Dead' },
};
const initiativeColumns: Record<InitiativeColumn, { readonly label: string; readonly compactLabel: string }> = {
    initiative: { label: 'Initiative', compactLabel: '' },
    'max-hp': { label: 'Max HP', compactLabel: '' },
    hp: { label: 'HP', compactLabel: '' },
};
const initiativeColumnKeys: readonly InitiativeColumn[] = ['initiative', 'max-hp', 'hp'];
const collapsedColumns: Record<InitiativeColumn, boolean> = loadCollapsedColumns();

let initiativeVersion = 0;
let activeDrag: DragState | null = null;
let suppressToggleClick = false;
let selectedTokenId: string | null = null;

function loadCollapsedColumns(): Record<InitiativeColumn, boolean> {
    try {
        const raw = localStorage.getItem(columnStorageKey);
        if (raw === null) return { initiative: false, 'max-hp': false, hp: false };
        const value: unknown = JSON.parse(raw);
        return {
            initiative: isRecord(value) && value.initiative === true,
            'max-hp': isRecord(value) && value['max-hp'] === true,
            hp: isRecord(value) && value.hp === true,
        };
    } catch (error) {
        console.warn('Could not read collapsed initiative columns:', error);
        return { initiative: false, 'max-hp': false, hp: false };
    }
}

function renderColumnVisibility(): void {
    const allCollapsed = Object.values(collapsedColumns).every(Boolean);
    widget.classList.toggle('all-columns-collapsed', gm_mode && allCollapsed);
    const table = tableBody.closest('table');
    if (!table) throw new Error('Initiative table is missing');

    for (const column of initiativeColumnKeys) {
        const config = initiativeColumns[column];
        const collapsed = collapsedColumns[column];
        table.classList.toggle(`is-column-collapsed-${column}`, collapsed);
        const button = columnControls.querySelector<HTMLButtonElement>(`[data-column-toggle="${column}"]`);
        if (!button) continue;
        button.classList.toggle('is-collapsed', collapsed);
        button.textContent = collapsed ? config.compactLabel : config.label;
        button.setAttribute('aria-expanded', String(!collapsed));
        button.setAttribute('aria-label', `${collapsed ? 'Expand' : 'Collapse'} ${config.label} column`);
        button.title = `${collapsed ? 'Expand' : 'Collapse'} ${config.label} column`;
    }
}

for (const button of columnControls.querySelectorAll<HTMLButtonElement>('[data-column-toggle]')) {
    button.addEventListener('click', () => {
        const column = button.dataset.columnToggle;
        if (column !== 'initiative' && column !== 'max-hp' && column !== 'hp') return;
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

function isInitiativeOrder(value: unknown): value is InitiativeOrder {
    if (!Array.isArray(value)) return false;
    return value.every(item => isRecord(item)
        && typeof item.token_id === 'string'
        && typeof item.initiative === 'number'
        && Number.isInteger(item.initiative)
        && item.initiative >= 0
        && item.initiative <= 255);
}

function normalizedOrder(order: InitiativeOrder): InitiativeOrder {
    return order
        .map(item => ({
            token_id: item.token_id,
            initiative: Math.min(255, Math.max(0, Math.trunc(item.initiative))),
        }))
        .sort((left, right) => right.initiative - left.initiative);
}

function healthStatus(stats: Stats): HealthIcon {
    if (stats.max_hp === 0) return { ...healthIcons.full, label: 'No maximum HP' };
    if (stats.hp >= stats.max_hp) return healthIcons.full;
    if (stats.hp === 0) return healthIcons.dead;
    const ratio = stats.hp / stats.max_hp;
    if (ratio > 2 / 3) return healthIcons.high;
    if (ratio > 1 / 3) return healthIcons.wounded;
    return healthIcons.low;
}

function renderInitiative(): void {
    tableBody.replaceChildren();
    columnControls.hidden = !gm_mode;
    const initiativeTokens: TokenImage[] = [];
    for (const entry of initiativeOrder) {
        const token = tokens.get(entry.token_id);
        if (token) initiativeTokens.push(token);
    }
    const showHealthIcons = !gm_mode && initiativeTokens.some(token => token.stats.max_hp > 0);
    const initiativeDigits = Math.max(1, ...initiativeOrder.map(entry => String(entry.initiative).length));
    const maxHpDigits = Math.max(1, ...initiativeTokens.map(token => String(token.stats.max_hp).length));
    const hpDigits = Math.max(1, ...initiativeTokens.map(token => String(token.stats.hp).length));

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
        image.src = token.path;
        imageContent.append(image);

        if (showHealthIcons) {
            const status = healthStatus(token.stats);
            const icon = document.createElement('span');
            icon.className = 'initiative-health-icon';
            icon.textContent = status.icon;
            icon.setAttribute('role', 'img');
            icon.setAttribute('aria-label', status.label);
            icon.title = status.label;
            imageContent.append(icon);
        }
        imageCell.append(imageContent);
        row.append(imageCell);

        if (gm_mode) {
            appendNumberInput(row, 'initiative', 'Initiative value', 'Initiative', entry.initiative, initiativeDigits, entry.token_id, 255);
            appendNumberInput(row, 'max-hp', 'Maximum hit points', 'Max HP', token.stats.max_hp, maxHpDigits, entry.token_id, U32_MAX);
            appendNumberInput(row, 'hp', 'Hit points', 'Hit points', token.stats.hp, hpDigits, entry.token_id, U32_MAX);
        }
        tableBody.append(row);
    }
}

function appendNumberInput(
    row: HTMLTableRowElement,
    column: InitiativeColumn,
    ariaLabel: string,
    title: string,
    currentValue: number,
    digits: number,
    tokenId: string,
    max: number,
): void {
    const cell = document.createElement('td');
    cell.className = 'initiative-value-cell';
    cell.dataset.column = column;
    const input = document.createElement('input');
    input.className = column === 'initiative' ? 'initiative-value' : 'initiative-value initiative-hp-value';
    input.style.width = `calc(${digits + 1}ch + 1em)`;
    input.type = 'number';
    input.min = '0';
    input.max = String(max);
    input.step = '1';
    input.value = String(currentValue);
    input.setAttribute('aria-label', ariaLabel);
    input.title = title;
    const field: InitiativeField = column === 'max-hp' ? 'max_hp' : column;
    input.addEventListener('change', () => void updateInitiativeEntry(tokenId, input, field));
    cell.append(input);
    row.append(cell);
}

tableBody.addEventListener('click', event => {
    if (!(event.target instanceof Element)) return;
    const row = event.target.closest<HTMLTableRowElement>('tr[data-token-id]');
    const tokenId = row?.dataset.tokenId;
    if (!tokenId) return;
    selectInitiativeToken(tokenId);
    if (gm_mode) void broadcastInitiativeSelection(tokenId);
});

async function broadcastInitiativeSelection(tokenId: string): Promise<void> {
    try {
        const selection: InitiativeSelectionUpdate = { token_id: tokenId };
        await postJson(appPath('/api/initiative/selection'), selection);
    } catch (error) {
        console.error('Failed to broadcast initiative selection:', error);
    }
}

export function setInitiative(order: InitiativeOrder): void {
    initiativeVersion += 1;
    initiativeOrder = normalizedOrder(order);
    renderInitiative();
}

export function refreshInitiative(): void {
    renderInitiative();
}

export function selectInitiativeToken(tokenId: string | null, expand = false): void {
    selectedTokenId = tokenId;
    let selectedRow: HTMLTableRowElement | null = null;
    for (const row of tableBody.rows) {
        const isSelected = row.dataset.tokenId === tokenId;
        row.classList.toggle('is-selected', isSelected);
        if (isSelected) selectedRow = row;
    }
    if (expand && tokenId !== null && initiativeOrder.some(entry => entry.token_id === tokenId)) setExpanded(true);
    if (selectedRow && !widget.classList.contains('is-collapsed')) {
        selectedRow.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
}

async function updateInitiativeEntry(tokenId: string, input: HTMLInputElement, field: InitiativeField): Promise<void> {
    const maximum = field === 'initiative' ? 255 : U32_MAX;
    const parsedValue = Number(input.value);
    const token = tokens.get(tokenId);
    const orderEntry = initiativeOrder.find(entry => entry.token_id === tokenId);
    const currentValue = field === 'initiative' ? orderEntry?.initiative ?? 0 : token?.stats[field] ?? 0;
    if (!Number.isInteger(parsedValue) || parsedValue < 0 || parsedValue > maximum) {
        input.value = String(currentValue);
        return;
    }

    const previousOrder = initiativeOrder;
    const previousStats = token ? { ...token.stats } : null;
    if (field === 'initiative') {
        setInitiative(initiativeOrder.map(entry => entry.token_id === tokenId
            ? { ...entry, initiative: parsedValue }
            : entry));
    } else if (token) {
        token.stats = field === 'max_hp'
            ? { ...token.stats, max_hp: parsedValue, hp: parsedValue }
            : { ...token.stats, hp: parsedValue };
        refreshInitiative();
    }

    const update: InitiativeUpdate = field === 'initiative'
        ? { token_id: tokenId, initiative: parsedValue, max_hp: null, hp: null }
        : field === 'max_hp'
            ? { token_id: tokenId, initiative: null, max_hp: parsedValue, hp: parsedValue }
            : { token_id: tokenId, initiative: null, max_hp: null, hp: parsedValue };
    try {
        await postJson(appPath('/api/initiative'), update);
    } catch (error) {
        console.error('Failed to update initiative or token stats:', error);
        if (field === 'initiative') {
            setInitiative(previousOrder);
        } else if (token && previousStats) {
            token.stats = previousStats;
            refreshInitiative();
        }
    }
}

function setExpanded(expanded: boolean): void {
    widget.classList.toggle('is-collapsed', !expanded);
    content.hidden = !expanded;
    toggleButton.setAttribute('aria-expanded', String(expanded));
    toggleButton.setAttribute('aria-label', expanded ? 'Close initiative order' : 'Open initiative order');
    toggleButton.title = expanded ? 'Close initiative order' : 'Open initiative order';
    clampWidgetToViewport(true);
}

function clampWidgetToViewport(save = false): void {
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

function savePosition(left: number, top: number): void {
    try {
        localStorage.setItem(positionStorageKey, JSON.stringify({ left, top }));
    } catch (error) {
        console.warn('Could not save initiative panel position:', error);
    }
}

function restorePosition(): void {
    try {
        const raw = localStorage.getItem(positionStorageKey);
        if (!raw) return;
        const value: unknown = JSON.parse(raw);
        if (isRecord(value) && typeof value.left === 'number' && Number.isFinite(value.left)
            && typeof value.top === 'number' && Number.isFinite(value.top)) {
            const position: SavedPosition = { left: value.left, top: value.top };
            widget.style.left = `${position.left}px`;
            widget.style.top = `${position.top}px`;
        }
    } catch (error) {
        console.warn('Could not restore initiative panel position:', error);
    }
}

function beginDrag(event: PointerEvent): void {
    if (event.button !== 0) return;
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
        ? event.target.closest('button') ?? dragHandle
        : dragHandle;
    try {
        captureTarget.setPointerCapture(event.pointerId);
    } catch (error) {
        console.debug('Pointer capture was unavailable for initiative panel:', error);
    }
}

function moveWidget(event: PointerEvent): void {
    const drag = activeDrag;
    if (!drag || event.pointerId !== drag.pointerId) return;
    const deltaX = event.clientX - drag.startX;
    const deltaY = event.clientY - drag.startY;
    if (!drag.moved && Math.hypot(deltaX, deltaY) < 5) return;
    drag.moved = true;
    const bounds = widget.getBoundingClientRect();
    const maxLeft = Math.max(0, window.innerWidth - bounds.width);
    const maxTop = Math.max(0, window.innerHeight - bounds.height);
    const left = Math.min(maxLeft, Math.max(0, drag.startLeft + deltaX));
    const top = Math.min(maxTop, Math.max(0, drag.startTop + deltaY));
    widget.style.left = `${left}px`;
    widget.style.top = `${top}px`;
    widget.style.right = 'auto';
    widget.style.bottom = 'auto';
    event.preventDefault();
}

function endDrag(event: PointerEvent): void {
    const drag = activeDrag;
    if (!drag || event.pointerId !== drag.pointerId) return;
    if (drag.moved) {
        const bounds = widget.getBoundingClientRect();
        savePosition(bounds.left, bounds.top);
        suppressToggleClick = true;
        window.setTimeout(() => { suppressToggleClick = false; }, 0);
    }
    activeDrag = null;
}

export async function initializeInitiativeOverlay(): Promise<void> {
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
        const initiative = await getJson(appPath('/api/initiative'), isInitiativeOrder);
        if (versionWhenFetchStarted === initiativeVersion) setInitiative(initiative);
    } catch (error) {
        console.error('Failed to load initiative order:', error);
    }
}
