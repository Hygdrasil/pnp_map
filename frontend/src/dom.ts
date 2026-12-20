export function requireElement<T extends HTMLElement>(
    id: string,
    elementType: { new(): T },
): T {
    const element = document.getElementById(id);
    if (!(element instanceof elementType)) {
        throw new Error(`Required page element #${id} is missing or has the wrong type`);
    }
    return element;
}

export function isInputElement(target: EventTarget | null): target is HTMLInputElement {
    return target instanceof HTMLInputElement;
}
