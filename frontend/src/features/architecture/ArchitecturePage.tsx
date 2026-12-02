import { Network } from "lucide-react";

export function ArchitecturePage() {
  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-100">
          Architecture Designer
        </h1>
        <p className="text-sm text-zinc-400">
          Visual topology editor and simulation canvas.
        </p>
      </div>

      <div className="rounded-lg border border-dashed border-zinc-800 bg-zinc-900/30 p-12 text-center">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full border border-zinc-800 bg-zinc-900 text-zinc-400">
          <Network className="h-6 w-6" aria-hidden="true" />
        </div>
        <h2 className="mt-4 text-base font-medium text-zinc-200">
          Canvas &amp; Simulation Wiring Pending
        </h2>
        <p className="mx-auto mt-2 max-w-md text-sm text-zinc-400">
          No architecture graph is loaded yet. The interactive React Flow designer and SimPy
          simulation integration are scheduled for upcoming milestones.
        </p>
      </div>
    </div>
  );
}
