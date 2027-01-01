import type { Draw, DrawMode, Point } from './types.js';
import { getJson, isDrawArray, postJson, appPath } from './api.js';
import { requireElement } from './dom.js';
import { brushLayer, overlayLayer, toAbsoluteCanvasPosition } from './canvas_helper.js';
import type KonvaNamespace from 'konva';

let lastLine: KonvaNamespace.Line | null = null;
let drawColor = '#df4b26';
let strokeWidth = 5;
let modeSetting: GlobalCompositeOperation = 'source-over';
let currentDrawing: Array<[number, number]> = [];
let alreadyDrawn: Draw[] = [];

const modeSettingMap: Record<DrawMode, GlobalCompositeOperation> = {
    Brush: 'source-over',
    Erase: 'destination-out',
};

export function drawMouseDown(position: Point): void {
    if (!brushLayer) return;
    const colorInput = requireElement('drawColor', HTMLInputElement);
    const widthInput = requireElement('drawWidth', HTMLInputElement);
    const modeInput = document.querySelector<HTMLInputElement>('input[name="drawMode"]:checked');
    if (modeInput?.value !== 'Brush' && modeInput?.value !== 'Erase') return;

    const absolute = toAbsoluteCanvasPosition(position);
    drawColor = colorInput.value;
    strokeWidth = Number.parseInt(widthInput.value, 10);
    modeSetting = modeSettingMap[modeInput.value];
    lastLine = new Konva.Line({
        stroke: drawColor,
        strokeWidth,
        globalCompositeOperation: modeSetting,
        lineCap: 'round',
        lineJoin: 'round',
        points: [absolute.x, absolute.y, absolute.x, absolute.y],
    });
    currentDrawing = [[position.x, position.y]];
    brushLayer.add(lastLine);
}

function drawOverlay(position: Point): void {
    if (!overlayLayer) return;
    overlayLayer.destroyChildren();
    const widthInput = requireElement('drawWidth', HTMLInputElement);
    strokeWidth = Number.parseInt(widthInput.value, 10);
    const absolutePosition = toAbsoluteCanvasPosition(position);
    overlayLayer.add(new Konva.Circle({
        x: absolutePosition.x,
        y: absolutePosition.y,
        radius: strokeWidth / 2,
        stroke: 'white',
        strokeWidth: 2,
        dash: [5, 5],
    }));
    overlayLayer.draw();
}

export function clearDrawIndicator(): void {
    if (!overlayLayer) return;
    overlayLayer.destroyChildren();
    overlayLayer.draw();
}

export function drawMouseMove(position: Point): void {
    drawOverlay(position);
    if (!lastLine) return;

    const absolute = toAbsoluteCanvasPosition(position);
    currentDrawing.push([position.x, position.y]);
    lastLine.points([...lastLine.points(), absolute.x, absolute.y]);
}

function hexToRgbArray(hex: string): [number, number, number] {
    const normalized = hex.replace(/^#/, '');
    if (!/^[\da-fA-F]{6}$/.test(normalized)) throw new Error('Expected a six digit hex color');
    const value = Number.parseInt(normalized, 16);
    return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

export function cancelDraw(): void {
    lastLine?.destroy();
    lastLine = null;
    brushLayer?.draw();
    clearDrawIndicator();
}

export function drawMouseUp(_position: Point): void {
    if (!lastLine) {
        clearDrawIndicator();
        return;
    }
    lastLine = null;
    const serverMode: DrawMode = modeSetting === 'destination-out' ? 'Erase' : 'Brush';
    const drawing: Draw = {
        points: currentDrawing,
        color: hexToRgbArray(drawColor),
        width: strokeWidth,
        mode: serverMode,
    };
    alreadyDrawn.push(drawing);
    void postJson(appPath('/api/drawing'), drawing).catch(error => console.error('Failed to save drawing:', error));
    clearDrawIndicator();
}

export async function loadDrawing(): Promise<void> {
    try {
        alreadyDrawn = await getJson(appPath('/api/drawing'), isDrawArray);
    } catch (error) {
        console.error('Failed to load drawings:', error);
        alreadyDrawn = [];
    }
}

function drawDrawing(drawing: Draw): void {
    if (!brushLayer) return;
    if (drawing.points.length < 2) {
        console.warn('Skipping drawing with fewer than two points:', drawing.points);
        return;
    }

    const colorHex = `#${drawing.color.map(component => component.toString(16).padStart(2, '0')).join('')}`;
    const composite = modeSettingMap[drawing.mode];
    let previous = drawing.points[0];
    if (!previous) return;
    let lastPoint = toAbsoluteCanvasPosition({ x: previous[0], y: previous[1] });

    for (let index = 1; index < drawing.points.length; index += 1) {
        const point = drawing.points[index];
        if (!point) continue;
        const nextPoint = toAbsoluteCanvasPosition({ x: point[0], y: point[1] });
        brushLayer.add(new Konva.Line({
            stroke: colorHex,
            strokeWidth: drawing.width,
            globalCompositeOperation: composite,
            lineCap: 'round',
            lineJoin: 'round',
            points: [lastPoint.x, lastPoint.y, nextPoint.x, nextPoint.y],
        }));
        lastPoint = nextPoint;
    }
}

export function addDraw(drawing: Draw): void {
    alreadyDrawn.push(drawing);
    drawDrawing(drawing);
    brushLayer?.draw();
}

export function drawAllDrawings(): void {
    if (!brushLayer) return;
    brushLayer.destroyChildren();
    for (const drawing of alreadyDrawn) drawDrawing(drawing);
    brushLayer.draw();
}
