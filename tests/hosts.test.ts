import { describe, expect, it } from "vitest";
import { allowedHost } from "../lib/hosts";

describe("download hosts", () => {
  it("accepts Tray's file store by default", () => {
    expect(allowedHost("https://workflow-file-uploads.s3.us-west-2.amazonaws.com/a/b?x=1", {})).toBe(true);
    expect(allowedHost("https://workflow-file-uploads-eu.s3.eu-west-1.amazonaws.com/a", {})).toBe(true);
  });
  it("refuses anything else", () => {
    expect(allowedHost("https://evil.example.com/a", {})).toBe(false);
    expect(allowedHost("http://workflow-file-uploads.s3.us-west-2.amazonaws.com/a", {})).toBe(false);
    expect(allowedHost("https://workflow-file-uploads.s3.amazonaws.com.evil.com/a", {})).toBe(false);
    expect(allowedHost("not a url", {})).toBe(false);
    expect(allowedHost(undefined, {})).toBe(false);
  });
  it("follows trayFileHosts when set", () => {
    const config = { trayFileHosts: "files.example.com, .tray.example" };
    expect(allowedHost("https://files.example.com/a", config)).toBe(true);
    expect(allowedHost("https://x.tray.example/a", config)).toBe(true);
    expect(allowedHost("https://workflow-file-uploads.s3.us-west-2.amazonaws.com/a", config)).toBe(false);
  });
});
