import { getJson, isStringArray, appPath } from './api.js';
import { requireElement } from './dom.js';
const gallery = requireElement('map-gallery', HTMLElement);
async function loadMapGallery() {
    try {
        const maps = await getJson(appPath('/api/map_selection'), isStringArray);
        gallery.replaceChildren();
        for (const mapName of maps) {
            const image = document.createElement('img');
            image.className = 'map-thumbnail';
            image.src = `../images/maps_token/${encodeURIComponent(mapName)}`;
            image.alt = mapName;
            image.addEventListener('click', () => void selectMap(mapName));
            gallery.append(image);
        }
    }
    catch (error) {
        console.error('Failed to load available maps:', error);
    }
}
async function selectMap(mapName) {
    try {
        const response = await fetch(appPath(`/api/select_map/${encodeURIComponent(mapName)}`), { method: 'POST' });
        if (!response.ok)
            throw new Error(`HTTP ${response.status}`);
        window.location.href = appPath('/gm');
    }
    catch (error) {
        console.error('Failed to select map:', error);
    }
}
document.addEventListener('dragover', event => {
    event.preventDefault();
    if (event.dataTransfer)
        event.dataTransfer.dropEffect = 'copy';
});
document.addEventListener('drop', async (event) => {
    event.preventDefault();
    event.stopPropagation();
    const files = event.dataTransfer?.files;
    if (!files || files.length === 0)
        return;
    for (const file of files) {
        try {
            const response = await fetch(appPath('/api/upload_map'), { method: 'POST', body: file });
            if (!response.ok)
                throw new Error(`HTTP ${response.status}`);
            console.info('Map uploaded successfully:', file.name);
            window.location.reload();
            return;
        }
        catch (error) {
            console.error(`Failed to upload map ${file.name}:`, error);
        }
    }
});
void loadMapGallery();
