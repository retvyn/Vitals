import fs from "node:fs";
import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Connect, type Plugin } from "vite";

const devBackend = process.env.VITALS_DEV_BACKEND || "http://127.0.0.1:25012";

const proxyConfig = {
  "/api": {
    target: devBackend,
    changeOrigin: false,
  },
  "/ws": {
    target: devBackend,
    ws: true,
    changeOrigin: false,
  },
};

function createAdminRedirectMiddleware(rewriteAdminAssets: boolean): Connect.NextHandleFunction {
  return (req, res, next) => {
    const rawUrl = req.url || "";
    const queryIdx = rawUrl.indexOf("?");
    const pathname = queryIdx >= 0 ? rawUrl.slice(0, queryIdx) : rawUrl;
    const search = queryIdx >= 0 ? rawUrl.slice(queryIdx) : "";
    if (pathname === "/admin") {
      res.statusCode = 302;
      res.setHeader("Location", `/admin/${search}`);
      res.end();
      return;
    }
    if (rewriteAdminAssets && pathname.startsWith("/admin/assets/")) {
      req.url = `/assets/${pathname.slice("/admin/assets/".length)}${search}`;
    }
    next();
  };
}

function adminTrailingSlashPlugin(): Plugin {
  return {
    name: "vitals-admin-trailing-slash-redirect",
    configureServer(server) {
      server.middlewares.use(createAdminRedirectMiddleware(false));
    },
    configurePreviewServer(server) {
      server.middlewares.use(createAdminRedirectMiddleware(true));
    },
  };
}

function vitalsEmbeddedDistPlugin(): Plugin {
  return {
    name: "vitals-embedded-dist",
    generateBundle(_options, bundle) {
      for (const [fileName, output] of Object.entries(bundle)) {
        if (output.type !== "asset" || !fileName.endsWith(".css")) {
          continue;
        }
        const css =
          typeof output.source === "string"
            ? output.source
            : Buffer.from(output.source).toString("utf8");
        output.source = css.replaceAll("../assets/", "./");
      }
    },
    writeBundle(options) {
      const outDir = options.dir || path.resolve(import.meta.dirname, "dist");
      const adminIndexPath = path.join(outDir, "admin", "index.html");
      if (!fs.existsSync(adminIndexPath)) {
        return;
      }
      const raw = fs.readFileSync(adminIndexPath, "utf8");
      const rewritten = raw
        .replaceAll('"../assets/', '"./assets/')
        .replaceAll("'../assets/", "'./assets/");
      if (rewritten !== raw) {
        fs.writeFileSync(adminIndexPath, rewritten, "utf8");
      }
    },
  };
}

export default defineConfig({
  base: "./",
  plugins: [react(), tailwindcss(), adminTrailingSlashPlugin(), vitalsEmbeddedDistPlugin()],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },
  server: {
    port: 4321,
    proxy: proxyConfig,
  },
  preview: {
    port: 4321,
    proxy: proxyConfig,
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    rollupOptions: {
      input: {
        public: path.resolve(import.meta.dirname, "index.html"),
        admin: path.resolve(import.meta.dirname, "admin/index.html"),
      },
    },
  },
});
