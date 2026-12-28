import { createServer } from "node:http";
import path from "node:path";
import express from "express";
import type { InlineConfig } from "vite";
import { describe, expect, it, vi } from "vitest";

// The development server must not serve uploaded files (Phase 4 spec §6.5): `.data/` is read
// through signed URLs only. No server is started: the configuration setupVite passes is resolved.

const passed = vi.hoisted(() => [] as InlineConfig[]);
vi.mock("vite", async (importActual) => ({
  ...(await importActual<typeof import("vite")>()),
  createServer: async (config: InlineConfig) => {
    passed.push(config);
    return { middlewares: (_req: unknown, _res: unknown, next: () => void) => next() };
  },
}));

describe("the development server's file access", () => {
  it("denies everything under .data, and the files it denied before", async () => {
    const { setupVite } = await import("./vite");
    await setupVite(createServer(), express());
    const { resolveConfig, isFileLoadingAllowed } = await vi.importActual<typeof import("vite")>("vite");
    const config = await resolveConfig(passed[0]!, "serve");
    const app = path.resolve(import.meta.dirname, "..").replaceAll("\\", "/");
    const allowed = (file: string) => isFileLoadingAllowed(config, `${app}/${file}`);

    const stored = `.data/files/${"0".repeat(8)}/incoming/${"1".repeat(8)}`;
    for (const file of [stored, ".data/files", stored.toUpperCase(), ".env", ".env.local", "key.pem", ".git/config"]) {
      expect(allowed(file), file).toBe(false);
    }
    expect(allowed("client/src/main.tsx")).toBe(true);
    expect(allowed("node_modules/.vite/deps/react.js")).toBe(true);
  }, 60_000);
});
