import "https://cdn.jsdelivr.net/npm/js-draw@1.0.0/dist/bundle.js";

const editor = new jsdraw.Editor(document.getElementById('jsdraw-overlay'));
editor.addToolbar();
const addToHistory = false;
//editor.dispatch(editor.image.setAutoresizeEnabled(true), addToHistory);
//editor.dispatch(
//    editor.setBackgroundStyle({
//        color: "rgba(0, 0, 0, 0)",
//    }),
//);
export function resizeDrawOverlay(height, width) {
    console.log("Resizing draw overlay to ", height, width);
    editor.getRootElement().style.height = height;
    editor.getRootElement().style.width = width;
}
