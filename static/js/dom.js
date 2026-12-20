export function requireElement(id, elementType) {
    const element = document.getElementById(id);
    if (!(element instanceof elementType)) {
        throw new Error(`Required page element #${id} is missing or has the wrong type`);
    }
    return element;
}
export function isInputElement(target) {
    return target instanceof HTMLInputElement;
}
