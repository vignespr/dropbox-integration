// Vercel entry point: every /api/* request is rewritten here (see vercel.json)
// and handled by the same Express app used for local development.
const { createApp } = require("../server/src/app");

module.exports = createApp();
