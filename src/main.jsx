import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import "./styles.css";

async function start() {
  if (import.meta.env.VITE_MOCK) (await import("./mockApi.js")).installMock();
  createRoot(document.getElementById("root")).render(<App />);
}
start();
