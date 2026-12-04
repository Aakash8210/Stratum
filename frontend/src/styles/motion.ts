import type { Transition } from "motion/react";

export const STRATUM_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

export const STRATUM_SPRING: Transition = {
  type: "spring",
  stiffness: 420,
  damping: 36,
  mass: 0.8,
};

export const STRATUM_TRANSITIONS = {
  micro: { duration: 0.14, ease: STRATUM_EASE } satisfies Transition,
  panel: { duration: 0.22, ease: STRATUM_EASE } satisfies Transition,
  page: { duration: 0.2, ease: STRATUM_EASE } satisfies Transition,
  story: { duration: 0.45, ease: STRATUM_EASE } satisfies Transition,
  spring: STRATUM_SPRING,
};

export const fadeUpProps = {
  initial: { opacity: 0, y: 8 },
  whileInView: { opacity: 1, y: 0 },
  viewport: { once: true, amount: 0.02 as const },
  transition: STRATUM_TRANSITIONS.story,
};
