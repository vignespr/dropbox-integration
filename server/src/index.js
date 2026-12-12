const config = require("./config");
const { createApp } = require("./app");

const server = createApp().listen(config.port, () => {
  console.log(`Dropbox Link Generator API listening on http://localhost:${config.port}`);
});

const shutdown = () => server.close(() => process.exit(0));
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
