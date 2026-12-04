import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Command, Search } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { STRATUM_TRANSITIONS } from "../styles/motion";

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
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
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
    const dialog = dialogRef.current;
    if (!open || !dialog) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setQuery("");
    setActiveIndex(0);
    dialog.showModal();
    inputRef.current?.focus();
    return () => {
      dialog.close();
      if (previous?.isConnected) previous.focus();
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    dialogRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" });
  }, [open, activeIndex, query]);

  return (
    <dialog
      ref={dialogRef}
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      aria-label="Command palette"
      className="workspace-command-dialog"
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <AnimatePresence>
        {open && (
          <m.div
            key="cmd-panel"
            initial={{ opacity: 0, scale: 0.98, y: -6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.98, y: -4 }}
            transition={STRATUM_TRANSITIONS.micro}
            className="w-full max-w-lg rounded-lg border border-[#2A3240] bg-[#141923] shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
        <div className="flex items-center gap-2.5 border-b border-[#2A3240] px-3.5 py-2.5">
          <Search className="h-4 w-4 text-[#8B95A7]" strokeWidth={1.5} aria-hidden="true" />
          <input
            type="text"
            ref={inputRef}
            role="combobox"
            aria-expanded={open}
            aria-autocomplete="list"
            aria-controls={listId}
            aria-activedescendant={filtered[activeIndex] ? `${listId}-${activeIndex}` : undefined}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                const direction = event.key === "ArrowDown" ? 1 : -1;
                setActiveIndex(index => filtered.length ? (index + direction + filtered.length) % filtered.length : 0);
              } else if (event.key === "Enter" && filtered[activeIndex]) {
                event.preventDefault();
                onClose();
                filtered[activeIndex].onSelect();
              }
            }}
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
        <div id={listId} role="listbox" aria-label="Commands" className="max-h-72 overflow-y-auto p-1.5">
          {filtered.length === 0 ? (
            <div className="px-3 py-6 text-center text-xs text-[#8B95A7]">
              No matching commands.
            </div>
          ) : (
            filtered.map((action, idx) => (
              <div
                key={action.id}
                id={`${listId}-${idx}`}
                role="option"
                aria-selected={idx === activeIndex}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  action.onSelect();
                  onClose();
                }}
                onMouseEnter={() => setActiveIndex(idx)}
                className={`relative flex w-full items-center justify-between rounded px-3 py-2 text-left text-sm transition-colors ${
                  idx === activeIndex
                    ? "text-[#F1F5F9]"
                    : "text-[#8B95A7] hover:text-[#F1F5F9]"
                }`}
              >
                {idx === activeIndex && (
                  <m.span
                    layoutId="cmd-active-row"
                    transition={STRATUM_TRANSITIONS.spring}
                    className="absolute inset-0 rounded bg-[#1B2230] border border-[#2A3240]"
                    aria-hidden="true"
                  />
                )}
                <div className="relative z-10 flex items-center gap-2.5">
                  <Command className="h-3.5 w-3.5 text-[#66E3C4]" strokeWidth={1.5} aria-hidden="true" />
                  <span>{action.label}</span>
                </div>
                <div className="relative z-10 flex items-center gap-2">
                  <span className="font-mono text-[10px] uppercase tracking-wider text-[#8B95A7]">
                    {action.group}
                  </span>
                  {action.shortcut && (
                    <kbd className="shrink-0 whitespace-nowrap rounded border border-[#2A3240] bg-[#090B10] px-1.5 py-0.5 font-mono text-[10px] text-[#8B95A7]">
                      {action.shortcut}
                    </kbd>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
        <div className="flex justify-between border-t border-[#2A3240] px-3.5 py-2.5 text-[11px] text-[#8B95A7]">
          <span>↑ ↓ Navigate · Enter Select</span><span>Esc Close</span>
        </div>
          </m.div>
        )}
      </AnimatePresence>
    </dialog>
  );
}
