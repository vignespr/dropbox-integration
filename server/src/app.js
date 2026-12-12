const fs = require("fs");
const path = require("path");
const express = require("express");
const helmet = require("helmet");
const config = require("./config");
const { sessionMiddleware } = require("./sessions");
const { router } = require("./routes");

const CLIENT_DIST = path.join(__dirname, "../../client/dist");

function createApp() {
  const app = express();
  app.disable("x-powered-by");
  if (config.trustProxy) app.set("trust proxy", config.trustProxy);

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          "default-src": ["'self'"],
          "style-src": ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
          "font-src": ["'self'", "https://fonts.gstatic.com"],
          "img-src": ["'self'", "data:", "blob:"],
          "connect-src": ["'self'"],
          "upgrade-insecure-requests": null,
        },
      },
    }),
  );

  // The frontend is served from the same origin (Vite proxy in dev, express.static in production),
  // so no CORS is needed and the sameSite=strict session cookie blocks cross-site requests.
  app.use("/api", express.json({ limit: "1mb" }), sessionMiddleware, router);

  if (fs.existsSync(path.join(CLIENT_DIST, "index.html"))) {
    app.use(express.static(CLIENT_DIST, { index: false, maxAge: "1h" }));
    app.use((req, res, next) => {
      if (req.method !== "GET") return next();
      res.sendFile(path.join(CLIENT_DIST, "index.html"));
    });
  }

  return app;
}

module.exports = { createApp };
