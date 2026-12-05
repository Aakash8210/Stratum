import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";

/** Native modal supplies focus containment, Escape and focus restoration. */
export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    const previous = document.activeElement as HTMLElement | null;
    if (dialog.showModal) dialog.showModal();
    else dialog.setAttribute("open", "");
    return () => { dialog.close?.(); previous?.focus(); };
  }, []);
  return createPortal(
    <dialog ref={ref} aria-label={title} onCancel={event => { event.preventDefault(); onClose(); }}
      className="fixed inset-0 m-auto w-[min(56rem,calc(100vw-2rem))] max-h-[calc(100dvh-2rem)] overflow-y-auto overscroll-contain rounded-lg border border-[#2A3240] bg-[#141923] p-5 text-[#F1F5F9] shadow-2xl backdrop:bg-black/60">
      <div className="mb-4 flex items-center justify-between gap-3"><h2>{title}</h2><button type="button" onClick={onClose} aria-label="Close dialog">Close</button></div>
      {children}
    </dialog>, document.body);
}
