import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useComposerDraft } from "../use-composer-draft.js";

const setDraft = (session: string, text: string) => {
  const { result, unmount } = renderHook(() => useComposerDraft(session));
  act(() => result.current[1](text));
  unmount();
};
const reopened = (session: string) => renderHook(() => useComposerDraft(session)).result.current[0];

describe("useComposerDraft", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.restoreAllMocks());

  it("restores unsent text for its own session only", () => {
    setDraft("a", "half a question");
    expect(reopened("a")).toBe("half a question");
    expect(reopened("b")).toBe("");
  });

  it("forgets the draft once the composer is emptied", () => {
    setDraft("a", "sent");
    setDraft("a", "");
    expect(reopened("a")).toBe("");
    expect(localStorage).toHaveLength(0);
  });

  it("still works in the page when storage is blocked", () => {
    for (const method of ["getItem", "setItem", "removeItem"] as const) {
      vi.spyOn(Storage.prototype, method).mockImplementation(() => {
        throw new Error("blocked");
      });
    }
    const { result } = renderHook(() => useComposerDraft("a"));
    act(() => result.current[1]("typed"));
    expect(result.current[0]).toBe("typed");
  });
});
