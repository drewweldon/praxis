import { type Dispatch, type SetStateAction, useEffect, useState } from "react";

function readDraft(key: string): string {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return ""; // storage unavailable
  }
}

/**
 * Composer text that survives a page reload, kept per session on this device.
 * Key: `praxis.session.<id>.draft`.
 */
export function useComposerDraft(sessionId: string): [string, Dispatch<SetStateAction<string>>] {
  const key = `praxis.session.${sessionId}.draft`;
  const [value, setValue] = useState(() => readDraft(key));

  useEffect(() => {
    try {
      if (value === "") localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    } catch {
      // Storage unavailable or full: the text still lives in this page.
    }
  }, [key, value]);

  return [value, setValue];
}
