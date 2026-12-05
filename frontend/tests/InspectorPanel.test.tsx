import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { InspectorPanel } from "../src/features/designer/InspectorPanel";
import type { InfraNode } from "../src/features/designer/catalog";

function makeTrafficNode(rate = 10): InfraNode {
  return {
    id: "src-1",
    type: "infraNode",
    position: { x: 0, y: 0 },
    data: {
      label: "Traffic Source",
      componentType: "traffic_source",
      config: {
        rate_rps: rate,
        distribution: "poisson",
      },
    },
  };
}

describe("InspectorPanel numeric editing & contextual help", () => {
  it("allows clearing a numeric field without inserting 0 and commits exact value", () => {
    const onUpdateNode = vi.fn();
    render(
      <InspectorPanel
        selectedNode={makeTrafficNode(10)}
        selectedEdge={null}
        onUpdateNode={onUpdateNode}
        onDuplicateNode={vi.fn()}
        onDeleteNode={vi.fn()}
        onUpdateEdgeKind={vi.fn()}
        onDeleteEdge={vi.fn()}
        onClose={vi.fn()}
      />
    );

    const input = screen.getByLabelText(/Arrival Rate \(req\/s\)/i) as HTMLInputElement;
    expect(input.value).toBe("10");

    // Clearing to empty string must NOT coerce to 0 in the input
    fireEvent.change(input, { target: { value: "" } });
    expect(input.value).toBe("");
    expect(screen.getByRole("alert")).toHaveTextContent(/Value is required/i);

    // Typing "50" must remain "50", never "500"
    fireEvent.change(input, { target: { value: "50" } });
    expect(input.value).toBe("50");
    expect(onUpdateNode).toHaveBeenLastCalledWith(
      "src-1",
      expect.objectContaining({
        config: expect.objectContaining({ rate_rps: 50 }),
      })
    );
  });

  it("shows bounds error on invalid value without silently mutating to 0", () => {
    const onUpdateNode = vi.fn();
    render(
      <InspectorPanel
        selectedNode={makeTrafficNode(10)}
        selectedEdge={null}
        onUpdateNode={onUpdateNode}
        onDuplicateNode={vi.fn()}
        onDeleteNode={vi.fn()}
        onUpdateEdgeKind={vi.fn()}
        onDeleteEdge={vi.fn()}
        onClose={vi.fn()}
      />
    );

    const input = screen.getByLabelText(/Arrival Rate \(req\/s\)/i) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "0" } });
    expect(input.value).toBe("0");
    expect(screen.getByRole("alert")).toHaveTextContent(/Must be > 0/i);
    expect(onUpdateNode).toHaveBeenLastCalledWith(
      "src-1",
      expect.objectContaining({
        config: expect.objectContaining({ __invalidFields: { rate_rps: "Must be > 0." } }),
      })
    );
  });

  it("opens and closes InfoPopover via click and Escape", () => {
    render(
      <InspectorPanel
        selectedNode={makeTrafficNode(10)}
        selectedEdge={null}
        onUpdateNode={vi.fn()}
        onDuplicateNode={vi.fn()}
        onDeleteNode={vi.fn()}
        onUpdateEdgeKind={vi.fn()}
        onDeleteEdge={vi.fn()}
        onClose={vi.fn()}
      />
    );

    const helpBtn = screen.getByRole("button", { name: /Arrival Rate/i });
    fireEvent.click(helpBtn);
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent(/requests \/ second/i);

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
