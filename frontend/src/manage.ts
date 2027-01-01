import { appPath, getJson, isRecord, isStringArray } from './api.js';
import { requireElement } from './dom.js';

interface MapSummary {
    name: string;
    has_image: boolean;
    has_state: boolean;
    active: boolean;
    tokens: number;
    draws: number;
}

interface Overview {
    maps: MapSummary[];
    players: string[];
}

const status = requireElement('manage-status', HTMLElement);
const playerList = requireElement('player-list', HTMLElement);
const mapList = requireElement('map-list', HTMLElement);
const playerFile = requireElement('player-file', HTMLInputElement);
const restoreFile = requireElement('restore-file', HTMLInputElement);
const restoreButton = requireElement('restore-button', HTMLButtonElement);
const clearAll = requireElement('clear-all', HTMLButtonElement);
const backupDownload = requireElement('backup-download', HTMLAnchorElement);

function isMapSummary(value: unknown): value is MapSummary {
    return isRecord(value)
        && typeof value.name === 'string'
        && typeof value.has_image === 'boolean'
        && typeof value.has_state === 'boolean'
        && typeof value.active === 'boolean'
        && typeof value.tokens === 'number'
        && typeof value.draws === 'number';
}

function isOverview(value: unknown): value is Overview {
    return isRecord(value)
        && Array.isArray(value.maps)
        && value.maps.every(isMapSummary)
        && isStringArray(value.players);
}

function showStatus(message: string, failed = false): void {
    status.textContent = message;
    status.classList.toggle('alert-danger', failed);
    status.classList.toggle('alert-info', !failed);
    status.hidden = false;
}

class RequestError extends Error {
    constructor(message: string, readonly status: number) {
        super(message);
    }
}

async function send(path: string, method: 'POST' | 'DELETE', body: Blob | null = null): Promise<void> {
    const response = await fetch(appPath(path), { method, body });
    if (response.ok) return;
    // The server explains failures in plain text, but its default error pages are HTML.
    const isText = response.headers.get('Content-Type')?.startsWith('text/plain') ?? false;
    throw new RequestError(isText ? await response.text() : `HTTP ${response.status}`, response.status);
}

/** Restore a backup, offering to keep only its images if its map state cannot be used. */
async function restoreBackup(file: File): Promise<void> {
    try {
        await send('/api/manage/restore', 'POST', file);
    } catch (error) {
        if (!(error instanceof RequestError) || error.status !== 409) throw error;
        const question = `${error.message}.\n\nRestore only the maps and tokens, with cleared map state?`;
        if (!window.confirm(question)) throw error;
        await send('/api/manage/restore?images_only=true', 'POST', file);
    }
}

/** Run a change, report how it went and show the resulting state. */
async function run(progress: string, success: string, change: () => Promise<void>): Promise<void> {
    const controls = document.querySelectorAll<HTMLInputElement | HTMLButtonElement>('input, button');
    controls.forEach(control => { control.disabled = true; });
    showStatus(progress);
    try {
        await change();
        showStatus(success);
    } catch (error) {
        console.error(progress, error);
        showStatus(error instanceof Error ? error.message : String(error), true);
    }
    controls.forEach(control => { control.disabled = false; });
    await refresh();
}

function listEntry(label: string, buttonText: string, action: (() => void) | null, imagePath?: string): HTMLLIElement {
    const entry = document.createElement('li');
    if (imagePath !== undefined) {
        const image = document.createElement('img');
        image.src = imagePath;
        image.alt = '';
        entry.append(image);
    }
    const text = document.createElement('span');
    text.className = 'manage-label';
    text.textContent = label;
    entry.append(text);
    if (action) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'medbutton';
        button.textContent = buttonText;
        button.addEventListener('click', action);
        entry.append(button);
    }
    return entry;
}

function playerEntry(name: string): HTMLLIElement {
    return listEntry(name, 'Remove', () => {
        if (!window.confirm(`Remove ${name} and take it off all maps?`)) return;
        void run('Removing token…', `Removed ${name}.`,
            () => send(`/api/manage/players/${encodeURIComponent(name)}`, 'DELETE'));
    }, `../images/token/players/${encodeURIComponent(name)}`);
}

function mapEntry(map: MapSummary): HTMLLIElement {
    const details = map.has_state ? `${map.tokens} tokens, ${map.draws} drawings` : 'no state';
    const notes = `${map.active ? ' (active)' : ''}${map.has_image ? '' : ' (image missing)'}`;
    const clear = map.has_state
        ? () => {
            if (!window.confirm(`Clear the state of ${map.name}?`)) return;
            void run('Clearing map…', `Cleared ${map.name}.`,
                () => send(`/api/manage/clear?map=${encodeURIComponent(map.name)}`, 'POST'));
        }
        : null;
    const entry = listEntry(`${map.name}${notes}: ${details}`, 'Clear', clear,
        map.has_image ? `../images/maps_token/${encodeURIComponent(map.name)}` : undefined);
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'medbutton';
    remove.textContent = 'Delete';
    remove.addEventListener('click', () => {
        if (!window.confirm(`Delete the map ${map.name} with its tokens, drawings and fog? This cannot be undone.`)) return;
        void run('Deleting map…', `Deleted ${map.name}.`,
            () => send(`/api/manage/maps/${encodeURIComponent(map.name)}`, 'DELETE'));
    });
    entry.append(remove);
    return entry;
}

async function refresh(): Promise<void> {
    try {
        const overview = await getJson(appPath('/api/manage/state'), isOverview);
        playerList.replaceChildren(...overview.players.map(playerEntry));
        mapList.replaceChildren(...overview.maps.map(mapEntry));
    } catch (error) {
        console.error('Failed to load the state:', error);
        showStatus('Failed to load the state.', true);
    }
}

backupDownload.href = appPath('/api/manage/backup');

restoreButton.addEventListener('click', () => {
    const file = restoreFile.files?.[0];
    if (!file) {
        showStatus('Choose a backup file first.', true);
        return;
    }
    if (!window.confirm(`Replace all maps, tokens and map states with ${file.name}?`)) return;
    void run('Restoring backup…', 'Backup restored.', async () => {
        await restoreBackup(file);
        restoreFile.value = '';
    });
});

playerFile.addEventListener('change', () => {
    const files = [...playerFile.files ?? []];
    if (files.length === 0) return;
    void run('Adding tokens…', 'Tokens added.', async () => {
        playerFile.value = '';
        for (const file of files) {
            await send(`/api/manage/players?name=${encodeURIComponent(file.name)}`, 'POST', file);
        }
    });
});

clearAll.addEventListener('click', () => {
    if (!window.confirm('Clear the state of ALL maps? Create a backup first if you want to keep it.')) return;
    void run('Clearing all maps…', 'All maps cleared.', () => send('/api/manage/clear', 'POST'));
});

void refresh();
