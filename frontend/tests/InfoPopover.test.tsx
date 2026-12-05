import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { InfoPopover } from "../src/components/InfoPopover";
it("escapes clipping ancestors and stays within a narrow viewport", () => {
  const {container} = render(<div style={{overflow:'hidden',width:40}}><InfoPopover label="Help" title="Meaning"><button>Inside</button></InfoPopover></div>);
  fireEvent.click(screen.getByRole('button',{name:'Help'}));
  const dialog=screen.getByRole('dialog');
  expect(container.contains(dialog)).toBe(false);
  expect(parseFloat(dialog.style.left)).toBeGreaterThanOrEqual(8);
  fireEvent.pointerDown(screen.getByRole('button',{name:'Inside'}));
  expect(screen.getByRole('dialog')).toBeInTheDocument();
  fireEvent.keyDown(window,{key:'Escape'});
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});
