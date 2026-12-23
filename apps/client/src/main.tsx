import { createRoot } from "react-dom/client";
// Fonte Inter empacotada localmente (funciona offline no Electron)
import "@fontsource/inter/400.css";
import "@fontsource/inter/500.css";
import "@fontsource/inter/600.css";
import "@fontsource/inter/700.css";
import "./lib/zod-ptbr";
import App from "./App.tsx";
import "./index.css";

createRoot(document.getElementById("root")!).render(<App />);
