export {};

declare global {
  interface Window {
    lumentaleDesktop?: {
      revealSourceFile: (filePath: string) => Promise<{ ok: boolean; mode: "reveal" | "open-directory" }>;
    };
  }
}
