import type { ClientTransport, ConnectionStatus } from "@praxis/client";
import { createWebSocketTransport } from "@praxis/client";
import "./remote.css";

/** Short gaps (screen unlock, Wi-Fi to cellular) reconnect without a notice. */
const NOTICE_DELAY_MS = 1_500;

/** Transport for a browser on another device, plus the glue Electron provides natively. */
export function createRemoteTransport(): ClientTransport {
  trackVisibleHeight();
  const scheme = location.protocol === "https:" ? "wss" : "ws";
  return createWebSocketTransport(`${scheme}://${location.host}/ws`, {
    onStatus: createConnectionNotice(),
    localHandlers: {
      "praxis.ingest.pickFile": async () => (await pickAndUpload(false))[0] ?? null,
      "praxis.ingest.pickPaths": () => pickAndUpload(true),
      "praxis.shell.openExternal": async (url) => {
        window.open(url as string, "_blank", "noopener");
      },
    },
  });
}

/**
 * iOS overlays its keyboard on the page instead of resizing it, which would
 * hide the composer. Publish the visible height so the shell can fit above it.
 */
function trackVisibleHeight(): void {
  const viewport = window.visualViewport;
  if (!viewport) return;
  const update = (): void => {
    // Pinch-zoom also shrinks the visual viewport; only the keyboard matters.
    if (viewport.scale > 1.01) return;
    const root = document.documentElement;
    root.style.setProperty("--app-height", `${viewport.height}px`);
    root.toggleAttribute("data-keyboard", window.innerHeight - viewport.height > 150);
    window.scrollTo(0, 0);
  };
  viewport.addEventListener("resize", update);
  update();
}

function createConnectionNotice(): (status: ConnectionStatus) => void {
  const notice = document.createElement("div");
  notice.className = "praxis-connection";
  notice.setAttribute("role", "status");
  notice.textContent = "Reconnecting to your computer…";
  notice.hidden = true;
  document.body.append(notice);
  let timer: ReturnType<typeof setTimeout> | undefined;

  return (status) => {
    if (status === "lost") {
      location.reload();
      return;
    }
    if (status === "connected") {
      clearTimeout(timer);
      timer = undefined;
      notice.hidden = true;
      return;
    }
    timer ??= setTimeout(() => {
      notice.hidden = false;
    }, NOTICE_DELAY_MS);
  };
}

async function pickAndUpload(multiple: boolean): Promise<string[]> {
  const files = await pickFiles(multiple);
  return Promise.all(files.map(upload));
}

function pickFiles(multiple: boolean): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = multiple;
    input.addEventListener("change", () => resolve([...(input.files ?? [])]));
    input.addEventListener("cancel", () => resolve([]));
    input.click();
  });
}

async function upload(file: File): Promise<string> {
  const response = await fetch("/upload", {
    method: "POST",
    headers: { "X-Praxis-Filename": encodeURIComponent(file.name) },
    body: file,
  });
  if (!response.ok) {
    throw new Error((await response.text()) || `Could not upload ${file.name}`);
  }
  const { filePath } = (await response.json()) as { filePath: string };
  return filePath;
}
