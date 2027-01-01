import { requireElement } from './dom.js';
import { isConvexQuad, outputSize, squareToQuad, type Quad } from './scan_math.js';
import type { Point } from './types.js';

/** Larger photos are scaled down, as phones limit the size of a canvas. */
const MAX_PHOTO_SIDE = 4000;
const MAX_MAP_SIDE = 3000;

const dialog = requireElement('scan-dialog', HTMLDialogElement);
const view = requireElement('scan-view', HTMLCanvasElement);
const useButton = requireElement('scan-use', HTMLButtonElement);
const cancelButton = requireElement('scan-cancel', HTMLButtonElement);
const hint = requireElement('scan-hint', HTMLElement);

function context(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
    const result = canvas.getContext('2d');
    if (!result) throw new Error('This browser cannot draw on a canvas');
    return result;
}

async function loadPhoto(file: File): Promise<HTMLCanvasElement> {
    const url = URL.createObjectURL(file);
    try {
        // An image element applies the EXIF rotation of phone photos.
        const image = new Image();
        image.src = url;
        await image.decode();
        const scale = Math.min(1, MAX_PHOTO_SIDE / Math.max(image.naturalWidth, image.naturalHeight));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(image.naturalWidth * scale);
        canvas.height = Math.round(image.naturalHeight * scale);
        context(canvas).drawImage(image, 0, 0, canvas.width, canvas.height);
        return canvas;
    } finally {
        URL.revokeObjectURL(url);
    }
}

function draw(photo: HTMLCanvasElement, corners: Quad, active: number | null): void {
    const ctx = context(view);
    ctx.drawImage(photo, 0, 0, view.width, view.height);
    const onView = corners.map(p => ({ x: p.x * view.width / photo.width, y: p.y * view.height / photo.height }));
    // Sizes are given in screen pixels.
    const pixel = view.width / (view.getBoundingClientRect().width || view.width);
    const color = isConvexQuad(corners) ? '#ffbe28' : '#ff3030';

    ctx.strokeStyle = color;
    ctx.lineWidth = 2 * pixel;
    ctx.beginPath();
    for (const point of onView) ctx.lineTo(point.x, point.y);
    ctx.closePath();
    ctx.stroke();
    for (const point of onView) {
        ctx.beginPath();
        ctx.arc(point.x, point.y, 11 * pixel, 0, 2 * Math.PI);
        ctx.fillStyle = 'rgba(255, 190, 40, 0.35)';
        ctx.fill();
        ctx.stroke();
    }

    // A finger hides the dot it drags, so show it enlarged in a free corner.
    const corner = active === null ? undefined : corners[active];
    const point = active === null ? undefined : onView[active];
    if (!corner || !point) return;
    const size = Math.min(130 * pixel, view.width / 2);
    const x = point.x < view.width / 2 ? view.width - size : 0;
    const source = size * photo.width / view.width / 3;
    ctx.fillStyle = '#000';
    ctx.fillRect(x, 0, size, size);
    ctx.drawImage(photo, corner.x - source / 2, corner.y - source / 2, source, source, x, 0, size, size);
    ctx.strokeRect(x, 0, size, size);
    ctx.beginPath();
    ctx.moveTo(x + size / 2, size * 0.3);
    ctx.lineTo(x + size / 2, size * 0.7);
    ctx.moveTo(x + size * 0.3, size / 2);
    ctx.lineTo(x + size * 0.7, size / 2);
    ctx.stroke();
}

/** Cut the marked area out of the photo and stretch it to a rectangle. */
async function straighten(photo: HTMLCanvasElement, corners: Quad): Promise<File> {
    const { width, height } = outputSize(corners, photo.width, photo.height, MAX_MAP_SIDE);
    const source = context(photo).getImageData(0, 0, photo.width, photo.height).data;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = context(canvas);
    const target = ctx.createImageData(width, height);
    const map = squareToQuad(corners);
    let offset = 0;
    for (let row = 0; row < height; row += 1) {
        for (let column = 0; column < width; column += 1) {
            const point = map((column + 0.5) / width, (row + 0.5) / height);
            const x = Math.max(0, Math.min(photo.width - 1.001, point.x - 0.5));
            const y = Math.max(0, Math.min(photo.height - 1.001, point.y - 0.5));
            const left = Math.floor(x);
            const top = Math.floor(y);
            const fx = x - left;
            const fy = y - top;
            const first = (top * photo.width + left) * 4;
            const below = first + photo.width * 4;
            for (let channel = 0; channel < 3; channel += 1) {
                target.data[offset + channel] =
                    (source[first + channel]! * (1 - fx) + source[first + 4 + channel]! * fx) * (1 - fy)
                    + (source[below + channel]! * (1 - fx) + source[below + 4 + channel]! * fx) * fy;
            }
            target.data[offset + 3] = 255;
            offset += 4;
        }
    }
    ctx.putImageData(target, 0, 0);
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.92));
    if (!blob) throw new Error('Could not create the map image');
    return new File([blob], 'scan.jpg', { type: 'image/jpeg' });
}

/** Let the user mark the corners of the map. Resolves to `null` on cancel. */
export async function scanPhoto(file: File): Promise<File | null> {
    const photo = await loadPhoto(file);
    const left = photo.width * 0.1;
    const right = photo.width * 0.9;
    const top = photo.height * 0.1;
    const bottom = photo.height * 0.9;
    const corners: Quad = [
        { x: left, y: top }, { x: right, y: top }, { x: right, y: bottom }, { x: left, y: bottom },
    ];
    let active: number | null = null;
    let grab: Point = { x: 0, y: 0 };
    const listeners = new AbortController();
    const { signal } = listeners;

    view.width = Math.min(photo.width, 1600);
    view.height = Math.round(photo.height * view.width / photo.width);
    hint.textContent = 'Drag each dot onto a corner of the map.';
    useButton.disabled = false;
    dialog.showModal();
    draw(photo, corners, active);

    const toPhoto = (event: PointerEvent): Point => {
        const rect = view.getBoundingClientRect();
        return {
            x: (event.clientX - rect.left) * photo.width / rect.width,
            y: (event.clientY - rect.top) * photo.height / rect.height,
        };
    };
    view.addEventListener('pointerdown', event => {
        const pointer = toPhoto(event);
        const distances = corners.map(p => Math.hypot(p.x - pointer.x, p.y - pointer.y));
        const nearest = distances.indexOf(Math.min(...distances));
        const reach = 40 * photo.width / view.getBoundingClientRect().width;
        if (distances[nearest]! > reach) return;
        active = nearest;
        grab = { x: corners[nearest]!.x - pointer.x, y: corners[nearest]!.y - pointer.y };
        view.setPointerCapture(event.pointerId);
        draw(photo, corners, active);
    }, { signal });
    view.addEventListener('pointermove', event => {
        if (active === null) return;
        const pointer = toPhoto(event);
        corners[active] = {
            x: Math.max(0, Math.min(photo.width, pointer.x + grab.x)),
            y: Math.max(0, Math.min(photo.height, pointer.y + grab.y)),
        };
        useButton.disabled = !isConvexQuad(corners);
        draw(photo, corners, active);
    }, { signal });
    for (const type of ['pointerup', 'pointercancel'] as const) {
        view.addEventListener(type, () => {
            active = null;
            draw(photo, corners, active);
        }, { signal });
    }
    window.addEventListener('resize', () => draw(photo, corners, active), { signal });

    return new Promise((resolve, reject) => {
        cancelButton.addEventListener('click', () => dialog.close(), { signal });
        // Also reached with the Escape key.
        dialog.addEventListener('close', () => {
            listeners.abort();
            resolve(null);
        }, { signal });
        useButton.addEventListener('click', () => {
            useButton.disabled = true;
            hint.textContent = 'Straightening the map…';
            // Give the browser a chance to show the hint first.
            setTimeout(() => {
                straighten(photo, corners).then(resolve, reject).finally(() => {
                    listeners.abort();
                    dialog.close();
                });
            }, 50);
        }, { signal });
    });
}
