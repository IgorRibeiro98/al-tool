import { createRoot } from "react-dom/client";
// Fonte Archivo (peso e largura variáveis) empacotada localmente, funciona offline no Electron
import "@fontsource-variable/archivo/wdth.css";
import "./lib/zod-ptbr";
import { marcarMouse } from "./lib/mouse";
import App from "./App.tsx";
import "./index.css";

marcarMouse();
createRoot(document.getElementById("root")!).render(<App />);
