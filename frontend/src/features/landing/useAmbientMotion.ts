import { useEffect, useRef, useState } from "react";

/** Decorative motion runs only while visible and permitted by the OS. */
export function useAmbientMotion() {
  const ref = useRef<HTMLDivElement>(null);
  const [reducedMotion, setReducedMotion] = useState(true);
  const [inView, setInView] = useState(false);
  const [pageVisible, setPageVisible] = useState(true);
  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const updateMotion = () => setReducedMotion(media.matches);
    const updateVisibility = () => setPageVisible(document.visibilityState !== "hidden");
    updateMotion(); updateVisibility();
    media.addEventListener("change", updateMotion);
    document.addEventListener("visibilitychange", updateVisibility);
    const observer = typeof IntersectionObserver !== "undefined"
      ? new IntersectionObserver(entries => setInView(entries.some(entry => entry.isIntersecting)))
      : null;
    if (observer && ref.current) observer.observe(ref.current);
    // When visibility observation is unavailable, use the static diagram.
    return () => {
      media.removeEventListener("change", updateMotion);
      document.removeEventListener("visibilitychange", updateVisibility);
      observer?.disconnect();
    };
  }, []);
  return { ref, reducedMotion, motionAllowed: !reducedMotion && inView && pageVisible };
}
