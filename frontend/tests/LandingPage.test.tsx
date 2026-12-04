import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LandingPage } from "../src/features/landing/LandingPage";

let reduced = false;
let mediaListeners: Array<() => void> = [];
let intersect: IntersectionObserverCallback;
beforeEach(() => {
  reduced = false;
  mediaListeners = [];
  vi.stubGlobal("matchMedia", vi.fn(() => ({
    get matches() { return reduced; },
    addEventListener: (_: string, fn: () => void) => mediaListeners.push(fn),
    removeEventListener: vi.fn(),
  })));
  vi.stubGlobal("IntersectionObserver", class {
    constructor(callback: IntersectionObserverCallback) { intersect = callback; }
    observe() { intersect([{ isIntersecting: true } as IntersectionObserverEntry], this as unknown as IntersectionObserver); }
    disconnect() {}
  });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("landing infrastructure story", () => {
  it("switches narrative stages without changing the existing snapshot values", () => {
    render(<LandingPage />);
    fireEvent.click(screen.getByRole("button", { name: /01 Load/ }));
    expect(screen.getByText("676.2 ms")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /02 Failure/ }));
    expect(screen.getByText("72.10%")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /03 Recovery/ }));
    expect(screen.getByText("140.2 ms")).toBeInTheDocument();
    expect(screen.getByText("100.00%")).toBeInTheDocument();
    fireEvent.click(screen.getByText("All scenarios & snapshot details"));
    fireEvent.click(screen.getByRole("button", { name: "Chaos: Link Degradation" }));
    expect(screen.getByText("418.0 ms")).toBeInTheDocument();
  });
  it("allows keyboard node inspection and exposes selection", () => {
    render(<LandingPage />);
    const node = screen.getByRole("button", { name: /Inspect Database/ });
    fireEvent.keyDown(node, { key: "Enter" });
    expect(node).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("status")).toHaveTextContent("Database");
    const cache = screen.getByRole("button", { name: /Inspect Cache/ });
    fireEvent.keyDown(cache, { key: " " });
    expect(cache).toHaveAttribute("aria-pressed", "true");
  });
  it("removes SVG motion under reduced motion, offscreen, or manual pause", () => {
    const { container } = render(<LandingPage />);
    expect(container.querySelector("animateMotion")).not.toBeNull();
    act(() => { reduced = true; mediaListeners.forEach(fn => fn()); });
    expect(container.querySelector("animateMotion")).toBeNull();
    act(() => { reduced = false; mediaListeners.forEach(fn => fn()); });
    expect(container.querySelector("animateMotion")).not.toBeNull();
    act(() => intersect([{ isIntersecting: false } as IntersectionObserverEntry], {} as IntersectionObserver));
    expect(container.querySelector("animateMotion")).toBeNull();
    act(() => intersect([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver));
    fireEvent.click(screen.getByRole("button", { name: /Traffic Flow On/ }));
    expect(container.querySelector("animateMotion")).toBeNull();
  });
  it("keeps authentication callbacks and X-Ray controls working", () => {
    const onSignIn = vi.fn(); const onSignUp = vi.fn();
    render(<LandingPage onSignIn={onSignIn} onSignUp={onSignUp} />);
    fireEvent.click(screen.getByRole("button", { name: "Sign in to Workspace" }));
    fireEvent.click(screen.getByRole("button", { name: "Create Account" }));
    expect(onSignIn).toHaveBeenCalledOnce(); expect(onSignUp).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Queue" }));
    expect(screen.getByRole("button", { name: "Queue" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("Seeded SimPy snapshots · illustrative flow")).toBeInTheDocument();
  });
});
