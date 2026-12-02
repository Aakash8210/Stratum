import { useCallback, useEffect, useMemo, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { Command, FolderKanban, Network } from "lucide-react";
import { api } from "../api/client";
import { CommandContext } from "./CommandContext";
import { CommandPalette, type CommandAction } from "./CommandPalette";

function InfraSimMark() {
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
      <circle cx="7.5" cy="12" r="2" fill="#66E3C4" />
      <circle cx="16.5" cy="7.5" r="2" fill="#818CF8" />
      <circle cx="16.5" cy="16.5" r="2" fill="#F1F5F9" />
      <path d="M9.5 11.2L14.5 8.3M9.5 12.8L14.5 15.7" stroke="#8B95A7" strokeWidth="1.4" />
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
      ...pageActions,
    ],
    [navigate, pageActions]
  );

  const isCanvasRoute =
    location.pathname === "/architecture" || location.pathname.endsWith("/designer");

  const navLinkClass = ({ isActive }: { isActive: boolean }) =>
    `inline-flex items-center gap-2 rounded px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#66E3C4] ${
      isActive
        ? "bg-[#1B2230] text-[#F1F5F9] border border-[#2A3240]"
        : "text-[#8B95A7] hover:bg-[#141923] hover:text-[#F1F5F9] border border-transparent"
    }`;

  return (
    <CommandContext.Provider value={{ registerActions, openPalette }}>
      <div className="min-h-screen bg-[#090B10] text-[#F1F5F9] flex flex-col">
        <header className="h-12 shrink-0 border-b border-[#2A3240] bg-[#090B10]">
          <div className="flex h-full items-center justify-between px-4">
            <div className="flex items-center gap-4">
              <NavLink
                to="/"
                className="flex items-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#66E3C4] rounded"
              >
                <InfraSimMark />
                <span className="text-sm font-semibold tracking-tight text-[#F1F5F9]">
                  InfraSim
                </span>
              </NavLink>
              <div className="h-4 w-px bg-[#2A3240]" aria-hidden="true" />
              <nav aria-label="Primary navigation" className="flex items-center gap-1">
                <NavLink to="/" end className={navLinkClass}>
                  <FolderKanban className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                  Projects
                </NavLink>
                <NavLink to="/architecture" className={navLinkClass}>
                  <Network className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                  Designer
                </NavLink>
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
                className="flex items-center gap-2 rounded border border-[#2A3240] bg-[#141923] px-2.5 py-1 text-[11px] font-mono tabular-nums"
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
                <span className="text-[#8B95A7]">
                  {dbStatus === "connected"
                    ? "MongoDB Ready"
                    : dbStatus === "unavailable"
                    ? "DB Offline"
                    : "Connecting"}
                </span>
              </div>
            </div>
          </div>
        </header>

        <main className={isCanvasRoute ? "flex-1 flex flex-col min-h-0" : "mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6"}>
          <Outlet />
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
