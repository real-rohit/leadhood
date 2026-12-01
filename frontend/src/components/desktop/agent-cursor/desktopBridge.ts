/**
 * Link to the desktop shell (branch claude/desktop-os). The shell owns `desktopBus`
 * (components/desktop/types.ts: openApp(id) / openAgent(prompt?)); until it is merged this module
 * keeps the cursor independent of it. The shell calls `connectDesktop(desktopBus)` once on mount.
 */
export type DesktopBridge = {
  openApp: (id: string) => void | Promise<void>;
  openAgent?: (prompt?: string) => void;
};

let bridge: DesktopBridge | null = null;

export function connectDesktop(bus: DesktopBridge): () => void {
  bridge = bus;
  return () => {
    if (bridge === bus) bridge = null;
  };
}

export function getDesktopBridge(): DesktopBridge | null {
  return bridge;
}
