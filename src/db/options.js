// Connection settings for the main database, shared by the bot and the scripts.

// The database name in the URI is ignored. Unset MIKADATABASENAME uses "mika",
// not MongoDB's default "test".
function databaseName() {
    return process.env.MIKADATABASENAME || 'mika';
}

function mainConnectOptions(overrides = {}) {
    return {
        dbName: databaseName(),
        appName: 'mika',
        // Indexes are built by npm run db:migrate (and checked at startup), never
        // implicitly by mongoose on first model use.
        autoIndex: false,
        serverSelectionTimeoutMS: 10_000,
        ...overrides,
    };
}

module.exports = { databaseName, mainConnectOptions };
