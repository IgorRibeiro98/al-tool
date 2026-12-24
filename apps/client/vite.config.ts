import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react-swc";
import path from "path";

// https://vitejs.dev/config/
export default defineConfig({
    server: {
        host: "::",
        port: 8080,
        // A API não aceita pedido de outra origem: a tela pede à dela, como no app instalado.
        proxy: { "/api": "http://127.0.0.1:3000" },
    },
    plugins: [react()],
    resolve: {
        alias: {
            "@": path.resolve(__dirname, "./src"),
        },
    },
    test: {
        environment: "jsdom",
        setupFiles: "./src/test/setup.ts",
        // Sem cache de resultados: a suíte é pequena, e o teste não depende de poder escrever em node_modules.
        cache: false,
    },
});
