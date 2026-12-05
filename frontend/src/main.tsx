import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import App from "./App";
import "./styles.css";
import "./workspace.css";
import "./learnflow-design.css";
import "./learning-design.css";
import "./library-design.css";
import "./study-motion.css";
import "./workspace-motion.css";
import "./auth-design.css";
import "./theme.css";
import "./library-light.css";
import "./learning-light.css";
import "./navigation-design.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
