import 'https://cdn.jsdelivr.net/npm/konva@10.2.0/konva.min.js';

import {
    brushLayer,
    stage,
} from './canvas_helper.js';


let isPaint = false;
let mode = 'brush';
let lastLine;

export function drawMouseDown(position) {
    isPaint = true;
    const pos = stage.getPointerPosition();
    lastLine = new Konva.Line({
        stroke: '#df4b26',
        strokeWidth: 5,
        globalCompositeOperation:
            mode === 'brush' ? 'source-over' : 'destination-out',
        // round cap for smoother lines
        lineCap: 'round',
        lineJoin: 'round',
        // add point twice, so we have some drawings even on a simple click
        points: [pos.x, pos.y, pos.x, pos.y],
    });
    brushLayer.add(lastLine);
}

export function drawMouseMove(position) {
    if (!isPaint) {
        return;
    }

    const pos = stage.getPointerPosition();
    const newPoints = lastLine.points().concat([pos.x, pos.y]);
    lastLine.points(newPoints);
}

export function drawMouseUp(position) {
    isPaint = false;
}