const mongoose = require('mongoose');
const fs = require('fs');
const path = require('path');
const { redact } = require('../utils/redact');
const { startCacheConnection } = require('../db/cacheConnection');
const { mainConnectOptions } = require('../db/options');

const mongoEventFiles = fs.readdirSync(path.join(__dirname, '..', 'mongoEvents')).filter((file) => file.endsWith('.js'));

module.exports = (client) => {
    client.dbLogin = async () => {
        for (const file of mongoEventFiles) {
            const event = require(`../mongoEvents/${file}`);
            mongoose.connection[event.once ? 'once' : 'on'](event.name, (...args) => event.execute(...args));
        }
        // The cache cluster connects in the background. A missing URI, a refused
        // host, or a slow Atlas cluster must not delay or fail this login.
        startCacheConnection();
        try {
            await mongoose.connect(process.env.MIKADATABASE, mainConnectOptions({
                // One bot process. A small warm pool avoids a cold handshake on the
                // first message after a quiet spell without holding 100 sockets open.
                maxPoolSize: 20,
                minPoolSize: 2,
                maxIdleTimeMS: 5 * 60 * 1000,
            }));
            const migrations = require('../db/migrations');
            const missing = await migrations.verifyIndexes();
            // Built in the background, so a large collection never holds up the login.
            if (missing.length) {
                migrations.buildIndexes(missing)
                    .then((names) => console.log(`Built missing indexes on ${names.join(', ')}.`))
                    .catch((error) => console.error('Index build failed. Run npm run db:migrate.', redact(error)));
            }
        } catch (error) {
            console.error('Database connection failed.', redact(error));
            throw error;
        }
    };
};
