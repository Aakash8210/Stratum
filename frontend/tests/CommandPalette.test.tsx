import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CommandPalette } from "../src/components/CommandPalette";
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
});
afterEach(cleanup);
it("focuses search, selects keyboard results, and restores the opener", () => {
  const run = vi.fn(); const close = vi.fn();
  const trigger = document.createElement("button"); document.body.append(trigger); trigger.focus();
  const actions = [{id:"a",label:"Projects",group:"Navigation",onSelect:vi.fn()}, {id:"b",label:"Fit Canvas",group:"Designer",onSelect:run}];
  const { rerender } = render(<CommandPalette open onClose={close} actions={actions} />);
  const search = screen.getByRole("combobox"); expect(search).toHaveFocus();
  fireEvent.keyDown(search, {key:"ArrowDown"});
  expect(screen.getByRole("option", {name:/Fit Canvas/})).toHaveAttribute("aria-selected","true");
  fireEvent.keyDown(search, {key:"Enter"}); expect(run).toHaveBeenCalledOnce(); expect(close).toHaveBeenCalledOnce();
  rerender(<CommandPalette open={false} onClose={close} actions={actions} />);
  expect(trigger).toHaveFocus(); trigger.remove();
});
it("handles empty searches and native escape cancellation", () => {
  const run=vi.fn(); const close=vi.fn();
  render(<CommandPalette open onClose={close} actions={[{id:"a",label:"Projects",group:"Navigation",onSelect:run}]} />);
  const search=screen.getByRole("combobox"); fireEvent.change(search,{target:{value:"nomatch"}});
  fireEvent.keyDown(search,{key:"Enter"}); expect(run).not.toHaveBeenCalled();
  expect(search).not.toHaveAttribute("aria-activedescendant");
  fireEvent(screen.getByRole("dialog"),new Event("cancel",{cancelable:true})); expect(close).toHaveBeenCalledOnce();
});
