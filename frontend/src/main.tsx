import "./services/zoom";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { ZoomControl } from "./components/ZoomControl";
import { CrashScreen } from "./components/CrashScreen";
import "./index.css";

createRoot(document.getElementById("root")!).render(<StrictMode><CrashScreen><App /><ZoomControl /></CrashScreen></StrictMode>);
