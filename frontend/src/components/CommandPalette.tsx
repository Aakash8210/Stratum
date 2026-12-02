import { useEffect, useMemo, useState } from "react";
import { Command, Search } from "lucide-react";

export interface CommandAction {
  id: string;
  label: string;
  group: string;
  shortcut?: string;
  onSelect: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  actions: CommandAction[];
}

export function CommandPalette({ open, onClose, actions }: CommandPaletteProps) {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return actions;
    return actions.filter(
      (a) => a.label.toLowerCase().includes(q) || a.group.toLowerCase().includes(q)
    );
  }, [actions, query]);

  useEffect(() => {
    if (open) {
      setQuery("");
      setActiveIndex(0);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        setActiveIndex((i) => (filtered.length ? (i + 1) % filtered.length : 0));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setActiveIndex((i) => (filtered.length ? (i - 1 + filtered.length) % filtered.length : 0));
      } else if (e.key === "Enter" && filtered[activeIndex]) {
        e.preventDefault();
        filtered[activeIndex].onSelect();
        onClose();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, filtered, activeIndex, onClose]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/70 pt-24 px-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-lg border border-[#2A3240] bg-[#141923] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 border-b border-[#2A3240] px-3.5 py-2.5">
          <Search className="h-4 w-4 text-[#8B95A7]" strokeWidth={1.5} aria-hidden="true" />
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            placeholder="Type a command or search..."
            aria-label="Search commands"
            className="w-full bg-transparent text-sm text-[#F1F5F9] placeholder:text-[#8B95A7] focus:outline-none"
          />
          <kbd className="rounded border border-[#2A3240] bg-[#090B10] px-1.5 py-0.5 font-mono text-[10px] text-[#8B95A7]">
            ESC
          </kbd>
        </div>
        <div className="max-h-72 overflow-y-auto p-1.5">
          {filtered.length === 0 ? (
            <div className="px-3 py-6 text-center text-xs text-[#8B95A7]">
              No matching commands.
            </div>
          ) : (
            filtered.map((action, idx) => (
              <button
                key={action.id}
                type="button"
                onClick={() => {
                  action.onSelect();
                  onClose();
                }}
                onMouseEnter={() => setActiveIndex(idx)}
                className={`flex w-full items-center justify-between rounded px-3 py-2 text-left text-sm transition-colors ${
                  idx === activeIndex
                    ? "bg-[#1B2230] text-[#F1F5F9]"
                    : "text-[#8B95A7] hover:text-[#F1F5F9]"
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <Command className="h-3.5 w-3.5 text-[#66E3C4]" strokeWidth={1.5} aria-hidden="true" />
                  <span>{action.label}</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[10px] uppercase tracking-wider text-[#8B95A7]">
                    {action.group}
                  </span>
                  {action.shortcut && (
                    <kbd className="rounded border border-[#2A3240] bg-[#090B10] px-1.5 py-0.5 font-mono text-[10px] text-[#8B95A7]">
                      {action.shortcut}
                    </kbd>
                  )}
                </div>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
