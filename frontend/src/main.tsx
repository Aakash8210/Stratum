import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { domAnimation, LazyMotion, MotionConfig } from "motion/react";
import { App } from "./App";
import { StratumAuthProvider } from "./features/auth/AuthScreens";
import "./styles/index.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <LazyMotion features={domAnimation} strict>
      <MotionConfig reducedMotion="user">
        <StratumAuthProvider>
          <App />
        </StratumAuthProvider>
      </MotionConfig>
    </LazyMotion>
  </StrictMode>
);
