import { homedir, tmpdir } from "node:os";
import path from "node:path";

const pngSignature = "89504e470d0a1a0a";

export const isPngBuffer = (buffer) =>
  Buffer.isBuffer(buffer) && buffer.subarray(0, 8).toString("hex") === pngSignature;

export const sanitizeFileSegment = (value, fallback = "item") => {
  const normalized = String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/https?:\/\//g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  return normalized || fallback;
};

export const buildCharavaultSlug = ({ url = "", title = "", index = 0 } = {}) => {
  const pathname = (() => {
    try {
      return new URL(String(url)).pathname.split("/").filter(Boolean).at(-1) ?? "";
    } catch {
      return "";
    }
  })();

  const seed = title || pathname || `card-${index + 1}`;
  return sanitizeFileSegment(seed, `card-${index + 1}`);
};

export const detectBrowserUserDataDir = () => {
  const home = homedir();
  const candidates =
    process.platform === "darwin"
      ? [
          path.join(home, "Library", "Application Support", "Google", "Chrome"),
          path.join(home, "Library", "Application Support", "Chromium"),
          path.join(home, "Library", "Application Support", "Microsoft Edge")
        ]
      : process.platform === "win32"
        ? [
            path.join(process.env.LOCALAPPDATA || "", "Google", "Chrome", "User Data"),
            path.join(process.env.LOCALAPPDATA || "", "Chromium", "User Data"),
            path.join(process.env.LOCALAPPDATA || "", "Microsoft", "Edge", "User Data")
          ]
        : [
            path.join(home, ".config", "google-chrome"),
            path.join(home, ".config", "chromium"),
            path.join(home, ".config", "microsoft-edge")
          ];

  return candidates.find((candidate) => candidate && candidate.trim()) ?? "";
};

export const defaultCharavaultOutputDir = () =>
  path.join(tmpdir(), "lumentale-charavault-test");

export const normalizeImportedCharacterSource = (value = {}) => {
  const name = String(value.name ?? "").trim();
  const url = String(value.url ?? "").trim();
  const license = String(value.license ?? "").trim();

  if (!name && !url && !license) return null;

  return {
    ...(name ? { name } : {}),
    ...(url ? { url } : {}),
    ...(license ? { license } : {})
  };
};
