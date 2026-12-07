import 'https://cdn.jsdelivr.net/npm/konva@10.2.0/konva.min.js';

import {
    brushLayer,
    overlayLayer,
    toAbsoluteCanvasPosition,
} from './canvas_helper.js';

let lastLine;
let drawColor = '#df4b26';
let strokeWidth = 5;
let mode_setting = 'Brush';
let currentDrawing = [];
let alreadyDrawn = [];
const modeSettingMap = {
    'Brush': 'source-over',
    'Erase': 'destination-out',
}

export function drawMouseDown(position) {
    const absolute = toAbsoluteCanvasPosition(position);
    drawColor = document.getElementById('drawColor').value;
    strokeWidth = parseInt(document.getElementById('drawWidth').value, 10);
    mode_setting = modeSettingMap[document.querySelector('input[name="drawMode"]:checked').value] || 'source-over';
    lastLine = new Konva.Line({
        stroke: drawColor,
        strokeWidth: strokeWidth,
        globalCompositeOperation: mode_setting,
        // round cap for smoother lines
        lineCap: 'round',
        lineJoin: 'round',
        // add point twice, so we have some drawings even on a simple click
        points: [absolute.x, absolute.y, absolute.x, absolute.y],
    });
    currentDrawing = [];
    currentDrawing.push([position.x, position.y]);
    brushLayer.add(lastLine);
}

function drawOverlay(position) {
    overlayLayer.destroyChildren();
    strokeWidth = parseInt(document.getElementById('drawWidth').value, 10);
    const absolutePosition = toAbsoluteCanvasPosition(position);
    const rect = new Konva.Circle({
        x: absolutePosition.x,
        y: absolutePosition.y,
        radius: strokeWidth / 2,
        stroke: "white",
        strokeWidth: 2,
        dash: [5, 5],
    });
    overlayLayer.add(rect);
    overlayLayer.draw();

}

export function clearDrawIndicator() {
    overlayLayer.destroyChildren();
    overlayLayer.draw();
}

export function drawMouseMove(position) {
    drawOverlay(position);
    if (!lastLine) return;

    const absolute = toAbsoluteCanvasPosition(position);
    currentDrawing.push([position.x, position.y]);
    const newPoints = lastLine.points().concat([absolute.x, absolute.y]);
    lastLine.points(newPoints);
}

function hexToRgbArray(hex) {
    hex = hex.replace(/^#/, '');
    if (hex.length !== 6) throw new Error('Expected 6-digit hex');
    const int = parseInt(hex, 16);
    return [(int >> 16) & 255, (int >> 8) & 255, int & 255];
}

export function drawMouseUp(position) {
    if (!lastLine) {
        clearDrawIndicator();
        return;
    }
    lastLine = null;
    const serverSideModeSetting = Object.entries(modeSettingMap).find(([key, value]) => value === mode_setting)?.[0] || 'Brush';
    const drawing = {
        points: currentDrawing,
        color: hexToRgbArray(drawColor),
        width: strokeWidth,
        mode: serverSideModeSetting,
    };
    alreadyDrawn.push(drawing);

    fetch('/api/drawing', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
        },
        body: JSON.stringify(drawing),
    }).then(response => {
        if (!response.ok) {
            console.error('Failed to save drawing:', response.statusText);
        }
    })
    clearDrawIndicator();
}

export async function loadDrawing() {
    // This function can be used to load existing drawings from the server if needed
    const response = await fetch('/api/drawing');
    if (!response.ok) {
        console.error('Failed to load drawing:', response.statusText);
    }
    alreadyDrawn = await response.json();
}

function drawDrawing(drawing) {
    if (drawing.points.length < 2) {
        console.warn('Invalid point format:', drawing.points);
        return;
    }

    const colorHex = `#${drawing.color.map(c => c.toString(16).padStart(2, '0')).join('')}`;
    const modeSetting = modeSettingMap[drawing.mode] || 'source-over';
    let lastPoint = drawing.points[0];
    lastPoint = toAbsoluteCanvasPosition({ x: lastPoint[0], y: lastPoint[1] });
    for (let i = 1; i < drawing.points.length; i++) {
        const newPoint = toAbsoluteCanvasPosition({ x: drawing.points[i][0], y: drawing.points[i][1] });
        const line = new Konva.Line({
            stroke: colorHex,
            strokeWidth: drawing.width,
            globalCompositeOperation: modeSetting,
            lineCap: 'round',
            lineJoin: 'round',
            points: [
                lastPoint.x, lastPoint.y,
                newPoint.x, newPoint.y
            ],
        });
        lastPoint = newPoint;
        brushLayer.add(line);
    }
}

export function addDraw(drawing) {
    drawDrawing(drawing);
    brushLayer.draw();
    alreadyDrawn.push(drawing);
}

export function drawAllDrawings() {
    brushLayer.destroyChildren();
    alreadyDrawn.forEach(drawing => {
        drawDrawing(drawing);
    });
    brushLayer.draw();
}
