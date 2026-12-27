import { build as esbuild, type BuildOptions } from "esbuild";
import { build as viteBuild } from "vite";
import { rm, readFile } from "fs/promises";
import path from "node:path";
import { ConfigError } from "../server/platform/errors/config-error";
import { scanClientEnvFiles, scanEnvironmentForViteSecrets } from "../server/platform/config/env";

// server deps to bundle to reduce openat(2) syscalls
// which helps cold start times
const allowlist = [
  "@google/generative-ai",
  "axios",
  "bcryptjs",
  "cors",
  "date-fns",
  "drizzle-orm",
  "drizzle-zod",
  "express",
  "express-rate-limit",
  "jose",
  "jsonwebtoken",
  "multer",
  "nanoid",
  "nodemailer",
  "openai",
  "pg",
  "stripe",
  "uuid",
  "ws",
  "xlsx",
  "zod",
  "zod-validation-error",
];

/**
 * The password thread is its own file beside the bundles, with bcryptjs inside (Phase 0 §4.11.3).
 * Exported so that the platform's test bundles it with these options.
 */
export const passwordWorkerBuild: BuildOptions = {
  entryPoints: ["server/platform/auth/password-worker.cjs"],
  platform: "node",
  bundle: true,
  format: "cjs",
  outfile: "dist/password-worker.cjs",
  minify: true,
  logLevel: "info",
};

async function buildAll() {
  // Vite inlines client/.env.production into the bundle at build time, so no
  // backend variable or secret-looking VITE_ name may be defined in client/.env*, and the
  // build's own environment is inlined too, so none may be set there (Phase 0 spec section 4.6,
  // R3-17). Names only are read.
  const clientEnvIssues = [...scanClientEnvFiles(), ...scanEnvironmentForViteSecrets()];
  if (clientEnvIssues.length > 0) throw new ConfigError(clientEnvIssues);

  await rm("dist", { recursive: true, force: true });

  console.log("building client...");
  await viteBuild();

  console.log("building server...");
  const pkg = JSON.parse(await readFile("package.json", "utf-8"));
  const allDeps = [
    ...Object.keys(pkg.dependencies || {}),
    ...Object.keys(pkg.devDependencies || {}),
  ];
  const externals = allDeps.filter((dep) => !allowlist.includes(dep));

  // Two bundles: the API and the worker. Both always run as production (the define below
  // replaces the literal process.env.NODE_ENV expression in the config module, spec 4.6).
  for (const entry of ["index", "worker"]) {
    await esbuild({
      entryPoints: [`server/${entry}.ts`],
      platform: "node",
      bundle: true,
      format: "cjs",
      outfile: `dist/${entry}.cjs`,
      define: {
        "process.env.NODE_ENV": '"production"',
      },
      minify: true,
      external: externals,
      logLevel: "info",
      // password-threads.ts reads import.meta.url only where there is no __dirname, which this
      // CommonJS bundle has.
      logOverride: { "empty-import-meta": "silent" },
    });
  }

  await esbuild(passwordWorkerBuild);
}

// Only when this file is what runs: importing it builds nothing.
if (path.basename(process.argv[1] ?? "") === "build.ts") {
  buildAll().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
