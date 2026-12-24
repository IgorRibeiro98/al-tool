import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

afterEach(cleanup);

// O Radix usa estas APIs e o jsdom não as tem.
globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
};
window.matchMedia = (query: string): MediaQueryList => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => false,
});
// No Chromium de hoje ele devolve uma promessa, que um efeito escrito em uma linha entregaria ao React.
Element.prototype.scrollIntoView = () => Promise.resolve();
Element.prototype.hasPointerCapture = () => false;
// O roteador cria um pedido a cada navegação, e o Request do Node recusa o AbortSignal do jsdom. No navegador os dois são dele.
const RequestDoNode = globalThis.Request;
globalThis.Request = class extends RequestDoNode {
    constructor(endereco: RequestInfo | URL, { signal: _, ...opcoes }: RequestInit = {}) {
        super(endereco, opcoes);
    }
};
