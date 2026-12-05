import { createPortal } from "react-dom";
import { useEffect, useLayoutEffect, useId, useRef, useState } from "react";
import { Info, X } from "lucide-react";

interface InfoPopoverProps {
  label: string;
  title: string;
  children: React.ReactNode;
  align?: "left" | "right";
}

export function InfoPopover({ label, title, children, align = "right" }: InfoPopoverProps) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const containerRef = useRef<HTMLDivElement>(null);

  const panelRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({left: 8, top: 8, maxHeight: 300});
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const anchor = containerRef.current!.getBoundingClientRect();
      const width = Math.min(288, window.innerWidth - 16);
      const below = window.innerHeight - anchor.bottom - 16;
      const above = anchor.top - 16;
      const useAbove = below < 200 && above > below;
      const maxHeight = Math.max(40, (useAbove ? above : below));
      const height = Math.min(panelRef.current?.scrollHeight ?? 200, maxHeight);
      setPosition({left: Math.max(8, Math.min(align === "left" ? anchor.left : anchor.right - width, window.innerWidth - width - 8)), top: Math.max(8, useAbove ? anchor.top - height - 8 : anchor.bottom + 8), maxHeight});
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => { window.removeEventListener("resize", place); window.removeEventListener("scroll", place, true); };
  }, [open, align]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    const onDown = (e: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node) && !panelRef.current?.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onDown);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="relative inline-flex items-center">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-label={label}
        aria-expanded={open}
        aria-controls={panelId}
        className="inline-flex h-4 w-4 items-center justify-center rounded-full text-[#8B95A7] hover:text-[#66E3C4] focus:outline-none focus:ring-1 focus:ring-[#66E3C4]"
      >
        <Info className="h-3.5 w-3.5" strokeWidth={1.75} />
      </button>
      {open && createPortal(
        <div
          ref={panelRef}
          style={position}
          id={panelId}
          role="dialog"
          aria-label={title}
          className="fixed z-[100] w-72 max-w-[calc(100vw-16px)] overflow-y-auto overscroll-contain rounded border border-[#2A3240] bg-[#141923] p-3 text-left shadow-xl"
        >
          <div className="mb-1.5 flex items-center justify-between gap-2 border-b border-[#2A3240] pb-1">
            <span className="text-xs font-semibold text-[#F1F5F9]">{title}</span>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close help"
              className="rounded p-0.5 text-[#8B95A7] hover:text-[#F1F5F9]"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
          <div className="space-y-1.5 text-[11px] leading-relaxed text-[#CBD5E1]">{children}</div>
        </div>, document.body
      )}
    </div>
  );
}
