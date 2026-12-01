const path = require('node:path');
const { config } = require('dotenv');
const { applyBrandEnv } = require('./brand');

// Loads the project .env (wherever the process was started from) and applies
// the legacy RODGER* fallbacks. Variables already set in the shell win.
// quiet: dotenv 17+ otherwise logs a line on every load, once per shard.
function loadEnv() {
    config({ path: path.join(__dirname, '..', '.env'), quiet: true });
    applyBrandEnv();
}

module.exports = { loadEnv };
