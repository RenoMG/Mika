require('../src/env').loadEnv();
const mongoose = require('mongoose');
const { mainConnectOptions } = require('../src/db/options');
const { redact } = require('../src/utils/redact');
async function main() {
    if (!process.env.MIKADATABASE) throw new Error('MIKADATABASE is required.');
    await mongoose.connect(process.env.MIKADATABASE, mainConnectOptions({ appName: 'mika-migrate' }));
    const migrations = require('../src/db/migrations');
    try {
        if (process.argv.includes('--apply')) { await migrations.migrate(); console.log('Migration and indexes complete.'); }
        else console.log(JSON.stringify({ problems: await migrations.inspect(), applied: false }, null, 2));
    } finally { await mongoose.disconnect(); }
}
main().catch((error) => { console.error(redact(error)); process.exitCode = 1; });
