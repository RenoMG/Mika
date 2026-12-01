// Shared plumbing for the per-server background posters (Blog Watcher, Anime
// News, Anime Releases, Weekly Top Chatters): one timer, one pass over the
// enabled servers at a time, and checks of one server that never overlap.
const { PermissionFlagsBits } = require('discord.js');
const { redact } = require('./redact');
const { snowflake } = require('./safeId');

// A channel from the cache, or fetched; null when it is gone or hidden.
async function resolveChannel(client, channelId) {
    const cached = client?.channels?.cache?.get?.(channelId);
    if (cached) return cached;
    if (typeof client?.channels?.fetch !== 'function') return null;
    try {
        return await client.channels.fetch(channelId);
    } catch {
        return null;
    }
}

// Mika can see the channel, send, and embed links there.
function canPost(channel, client) {
    if (!channel || typeof channel.send !== 'function' || typeof channel.permissionsFor !== 'function') return false;
    const me = client && client.user;
    if (!me) return false;
    let perms = null;
    try {
        perms = channel.permissionsFor(me);
    } catch {
        return false;
    }
    return Boolean(perms && typeof perms.has === 'function'
        && perms.has(PermissionFlagsBits.ViewChannel)
        && perms.has(PermissionFlagsBits.SendMessages)
        && perms.has(PermissionFlagsBits.EmbedLinks));
}

// Logs one problem once until it is cleared, so a broken server does not spam every pass.
function createNotes(log) {
    const noted = new Set();
    return {
        note(key, ...message) {
            if (noted.has(key)) return;
            noted.add(key);
            log(...message);
        },
        clear(prefix) {
            for (const key of [...noted]) if (key.startsWith(prefix)) noted.delete(key);
        },
    };
}

function createGuildLoop({ label, check, loadEnabled, setTimer, clearTimer, intervalMs, firstCheckMs, log }) {
    let client = null;
    let started = false;
    let timer = null;
    let lifecycle = 0;
    const chains = new Map();

    // Checks of one server never overlap, so two checks cannot post the same entry.
    function serial(guildId, task) {
        const previous = chains.get(guildId) || Promise.resolve();
        const next = previous.catch(() => {}).then(task);
        const tail = next.catch(() => {});
        chains.set(guildId, tail);
        tail.finally(() => { if (chains.get(guildId) === tail) chains.delete(guildId); }).catch(() => {});
        return next;
    }

    async function runAll(cycle) {
        let ids;
        try {
            ids = await loadEnabled();
        } catch (error) {
            log(`${label} could not load servers.`, redact(error));
            return;
        }
        for (const guildId of ids) {
            if (!started || cycle !== lifecycle) return;
            const guilds = client?.guilds?.cache;
            if (guilds && typeof guilds.has === 'function' && !guilds.has(guildId)) continue;
            await serial(guildId, () => check(guildId)).catch((error) => log(`${label} check failed.`, redact(error)));
        }
    }

    function schedule(cycle, delay) {
        timer = setTimer(async () => {
            timer = null;
            if (!started || cycle !== lifecycle) return;
            await runAll(cycle);
            // Timed from the end of a pass, so a slow source never stacks checks.
            if (started && cycle === lifecycle) schedule(cycle, intervalMs);
        }, delay);
        timer?.unref?.();
    }

    function start(nextClient) {
        if (started) return;
        // One process posts. Other shards would post everything again.
        const shardIds = nextClient?.shard?.ids;
        if (Array.isArray(shardIds) && shardIds.length && shardIds[0] !== 0) return;
        client = nextClient;
        started = true;
        lifecycle += 1;
        schedule(lifecycle, firstCheckMs);
    }

    function stopAll() {
        started = false;
        lifecycle += 1;
        if (timer) clearTimer(timer);
        timer = null;
    }

    // After a /config change: check that server right away.
    function syncGuild(guildId) {
        const id = snowflake(guildId);
        if (!started || !id) return Promise.resolve(null);
        return serial(id, () => check(id)).catch((error) => {
            log(`${label} check failed.`, redact(error));
            return null;
        });
    }

    return {
        start,
        stopAll,
        syncGuild,
        check: (guildId) => serial(guildId, () => check(guildId)),
        runAll: () => runAll(lifecycle),
        get client() { return client; },
        get started() { return started; },
    };
}

module.exports = { canPost, createGuildLoop, createNotes, resolveChannel };
