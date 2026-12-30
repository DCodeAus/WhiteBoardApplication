import vinext from "vinext";
import { defineConfig } from "vite";

// Local Worker settings used by `npm run dev` and `npm run build`.
// The app has no database or storage bindings: everything runs in the browser.
const localWorkerConfig = {
  main: "./worker/index.ts",
  compatibility_flags: ["nodejs_compat"],
};

export default defineConfig(async () => {
  // Keep Wrangler and Miniflare state inside the project folder.
  process.env.WRANGLER_WRITE_LOGS ??= "false";
  process.env.WRANGLER_LOG_PATH ??= ".wrangler/logs";
  process.env.MINIFLARE_REGISTRY_PATH ??= ".wrangler/registry";

  // Wrangler reads its log path when the Cloudflare plugin is imported,
  // so the import happens after the settings above.
  const { cloudflare } = await import("@cloudflare/vite-plugin");

  return {
    plugins: [
      vinext(),
      cloudflare({
        viteEnvironment: { name: "rsc", childEnvironments: ["ssr"] },
        config: localWorkerConfig,
      }),
    ],
  };
});
