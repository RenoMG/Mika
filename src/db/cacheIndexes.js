const { ready } = require('./cacheConnection');

async function ensureCacheIndexes() {
    if (!ready()) return;
    const models = [require('../Models/AnimeCache'), require('../Models/GuessAnime'), require('../Models/GuessCharacter')]
        .map((module) => module.get())
        .filter(Boolean);
    await Promise.all(models.map((Model) => Model.createIndexes()));
}

module.exports = { ensureCacheIndexes };
