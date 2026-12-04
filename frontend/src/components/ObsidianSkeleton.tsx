export function WorkspaceSkeleton({ label = "Loading workspace..." }: { label?: string }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="mx-auto max-w-6xl px-4 py-8 sm:px-6 space-y-6 animate-pulse"
    >
      <div className="flex items-center justify-between border-b border-[#2A3240] pb-4">
        <div className="space-y-2">
          <div className="h-3 w-28 rounded bg-[#1B2230]" />
          <div className="h-6 w-64 rounded bg-[#141923]" />
        </div>
        <div className="h-8 w-28 rounded border border-[#2A3240] bg-[#141923]" />
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="h-24 rounded border border-[#2A3240] bg-[#141923]" />
        <div className="h-24 rounded border border-[#2A3240] bg-[#141923]" />
        <div className="h-24 rounded border border-[#2A3240] bg-[#141923]" />
      </div>
      <div className="h-56 rounded border border-[#2A3240] bg-[#141923]" />
      <span className="sr-only">{label}</span>
    </div>
  );
}
