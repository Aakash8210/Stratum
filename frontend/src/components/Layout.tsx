import { useCallback, useEffect, useMemo, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { Command, Cpu, FolderKanban, Network } from "lucide-react";
import { m } from "motion/react";
import { api } from "../api/client";
import { AccountBadge } from "../features/auth/AuthScreens";
import { STRATUM_TRANSITIONS } from "../styles/motion";
import { CommandContext } from "./CommandContext";
import { CommandPalette, type CommandAction } from "./CommandPalette";

function StratumMark() {
  return (
    <svg
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <rect x="1.5" y="1.5" width="21" height="21" rx="4" fill="#141923" stroke="#2A3240" />
      <path d="M5.5 8.5L12 5.2L18.5 8.5L12 11.8L5.5 8.5Z" fill="#66E3C4" />
      <path
        d="M5.5 12.2L12 15.5L18.5 12.2"
        stroke="#818CF8"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M5.5 15.8L12 19.1L18.5 15.8"
        stroke="#8B95A7"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function Layout() {
  const [dbStatus, setDbStatus] = useState<"checking" | "connected" | "unavailable">("checking");
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [pageActions, setPageActions] = useState<CommandAction[]>([]);
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    let active = true;
    api
      .getReadiness()
      .then(() => {
        if (active) setDbStatus("connected");
      })
      .catch(() => {
        if (active) setDbStatus("unavailable");
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const registerActions = useCallback((actions: CommandAction[]) => {
    setPageActions(actions);
  }, []);

  const openPalette = useCallback(() => setPaletteOpen(true), []);

  const globalActions = useMemo<CommandAction[]>(
    () => [
      {
        id: "nav-projects",
        label: "Go to Projects",
        group: "Navigation",
        shortcut: "G P",
        onSelect: () => navigate("/"),
      },
      {
        id: "nav-designer",
        label: "Open Standalone Architecture Designer",
        group: "Navigation",
        shortcut: "G A",
        onSelect: () => navigate("/architecture"),
      },
      {
        id: "nav-ml",
        label: "Go to ML Predictions",
        group: "Navigation",
        shortcut: "G M",
        onSelect: () => navigate("/ml"),
      },
      {
        id: "nav-overview",
        label: "Go to Platform Overview",
        group: "Navigation",
        shortcut: "G O",
        onSelect: () => navigate("/overview"),
      },
      ...pageActions,
    ],
    [navigate, pageActions]
  );

  const isCanvasRoute =
    location.pathname === "/architecture" || location.pathname.endsWith("/designer");

  return (
    <CommandContext.Provider value={{ registerActions, openPalette }}>
      <div className="min-h-screen bg-[#090B10] text-[#F1F5F9] flex flex-col">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded focus:bg-[#66E3C4] focus:px-3 focus:py-1.5 focus:text-xs focus:font-semibold focus:text-[#090B10]"
        >
          Skip to content
        </a>
        <header className="min-h-12 shrink-0 border-b border-[#2A3240] bg-[#090B10]">
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 sm:h-12 sm:flex-nowrap sm:px-4 sm:py-0">
            <div className="flex items-center gap-2 sm:gap-4 min-w-0">
              <NavLink
                to="/"
                className="flex items-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#66E3C4] rounded shrink-0"
              >
                <StratumMark />
                <span className="hidden sm:inline text-sm font-semibold tracking-wide text-[#F1F5F9]">
                  STRATUM
                </span>
              </NavLink>
              <div className="hidden sm:block h-4 w-px bg-[#2A3240]" aria-hidden="true" />
              <nav aria-label="Primary navigation" className="flex items-center gap-0.5 sm:gap-1">
                {[
                  { to: "/", end: true, label: "Projects", shortLabel: "Projects", Icon: FolderKanban },
                  { to: "/architecture", end: false, label: "Designer", shortLabel: "Designer", Icon: Network },
                  { to: "/ml", end: false, label: "ML Predictions", shortLabel: "ML", Icon: Cpu },
                ].map(({ to, end, label, shortLabel, Icon }) => (
                  <NavLink
                    key={to}
                    to={to}
                    end={end}
                    className={({ isActive }) =>
                      `relative inline-flex items-center gap-1.5 rounded px-2 sm:px-2.5 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#66E3C4] ${
                        isActive ? "text-[#F1F5F9]" : "text-[#8B95A7] hover:text-[#F1F5F9]"
                      }`
                    }
                  >
                    {({ isActive }) => (
                      <>
                        {isActive && (
                          <m.span
                            layoutId="stratum-nav-pill"
                            transition={STRATUM_TRANSITIONS.spring}
                            className="absolute inset-0 rounded border border-[#2A3240] bg-[#1B2230]"
                            aria-hidden="true"
                          />
                        )}
                        <Icon className="relative z-10 h-3.5 w-3.5 shrink-0" strokeWidth={1.5} aria-hidden="true" />
                        <span className="relative z-10 hidden sm:inline">{label}</span>
                        <span className="relative z-10 sm:hidden">{shortLabel}</span>
                      </>
                    )}
                  </NavLink>
                ))}
              </nav>
            </div>

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setPaletteOpen(true)}
                aria-label="Open command palette"
                className="hidden sm:inline-flex items-center gap-2 rounded border border-[#2A3240] bg-[#141923] px-2.5 py-1 text-xs text-[#8B95A7] hover:border-[#3B4659] hover:text-[#F1F5F9] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#66E3C4]"
              >
                <Command className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
                <span>Commands</span>
                <kbd className="rounded border border-[#2A3240] bg-[#090B10] px-1 py-0.2 font-mono text-[10px]">
                  ⌘K
                </kbd>
              </button>

              <div
                className="flex items-center gap-1.5 sm:gap-2 rounded border border-[#2A3240] bg-[#141923] px-2 sm:px-2.5 py-1 text-[11px] font-mono tabular-nums"
                aria-label="Backend database status"
              >
                <span
                  className={`h-2 w-2 rounded-full ${
                    dbStatus === "connected"
                      ? "bg-[#34D399]"
                      : dbStatus === "unavailable"
                      ? "bg-[#F87171]"
                      : "bg-[#8B95A7]"
                  }`}
                  aria-hidden="true"
                />
                <span className="hidden sm:inline text-[#8B95A7]">
                  {dbStatus === "connected"
                    ? "MongoDB Ready"
                    : dbStatus === "unavailable"
                    ? "DB Offline"
                    : "Connecting"}
                </span>
                <span className="sm:hidden text-[#8B95A7]">
                  {dbStatus === "connected" ? "DB" : dbStatus === "unavailable" ? "Off" : "..."}
                </span>
              </div>
              <AccountBadge />
            </div>
          </div>
        </header>

        <main
          id="main-content"
          tabIndex={-1}
          className={isCanvasRoute ? "flex-1 flex flex-col min-h-0 outline-none" : "mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 outline-none"}
        >
          <m.div
            key={location.pathname}
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={STRATUM_TRANSITIONS.page}
            className={isCanvasRoute ? "flex-1 flex flex-col min-h-0" : undefined}
          >
            <Outlet />
          </m.div>
        </main>

        <CommandPalette
          open={paletteOpen}
          onClose={() => setPaletteOpen(false)}
          actions={globalActions}
        />
      </div>
    </CommandContext.Provider>
  );
}
