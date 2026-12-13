import React from "react";
import { createRoot } from "react-dom/client";
import { FeedbackProvider } from "@/components/FeedbackProvider";
import { App } from "@/App";
import "./index.css";

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <FeedbackProvider>
      <App />
    </FeedbackProvider>
  </React.StrictMode>,
);
