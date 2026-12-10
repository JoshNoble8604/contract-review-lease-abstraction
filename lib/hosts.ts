/**
 * Which links the app will download from. Tray hands the app links to its own files (the
 * finished review, word positions, saved OCR); refusing anything else means someone who
 * could tamper with Tray's answer cannot make the app fetch an arbitrary address.
 *
 * Default: Tray's file store (workflow-file-uploads*.amazonaws.com, any region). Set
 * config.trayFileHosts to a comma-separated list of host names, or ".suffix" entries,
 * to change it.
 */
export function allowedHost(url: unknown, config: any): boolean {
  let u: URL;
  try { u = new URL(String(url ?? "")); } catch { return false; }
  if (u.protocol !== "https:") return false;
  const host = u.hostname.toLowerCase();
  const list = String(config?.trayFileHosts ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (!list.length) return host.startsWith("workflow-file-uploads") && host.endsWith(".amazonaws.com");
  return list.some((h) => (h.startsWith(".") ? host.endsWith(h) : host === h));
}
