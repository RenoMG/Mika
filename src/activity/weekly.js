// Weekly Top Chatters: when a new week starts (Monday 00:00, see week.js), each
// server with it on gets last week's top 10 posted to its channel, with its own
// message above the embed and the top three pinged. A server is checked every
// 5 minutes. The first check after it is turned on only records the current
// week, so switching it on never posts an old week, and a week is never posted
// twice.
const { PermissionFlagsBits } = require('discord.js');
const { topChannel, topEnabled, topMessage } = require('./settings');
const { weeklyPost } = require('./post');
const store = require('./store');
const { DAY_MS, previousWeek, weekKey, weekStart } = require('./week');
const { redact } = require('../utils/redact');
const { snowflake } = require('../utils/safeId');

const CHECK_INTERVAL_MS = 5 * 60000;
const FIRST_CHECK_MS = 45000;
// A week found more than two days late (the bot was down) is skipped, not posted.
const LATE_MS = 2 * DAY_MS;

const mongoState = {
    async get(guildId) {
        return require('../Models/WeeklyTopWatch').findOne({ GuildID: guildId }).lean();
    },
    async save(guildId, fields) {
        await require('../Models/WeeklyTopWatch').updateOne({ GuildID: guildId }, { $set: fields }, { upsert: true });
    },
};

async function loadEnabledGuilds() {
    const ConfigurationDB = require('../Models/ConfigurationDB');
    const docs = await ConfigurationDB.find({ 'TopStatus.Status': 'true' }).select('GuildID').lean();
    return docs.map((doc) => snowflake(doc && doc.GuildID)).filter(Boolean);
}

async function readGuildConfig(guildId) {
    return require('../utils/getGuildConfig').getGuildConfig(guildId, { readOnly: true });
}

function knownBots(client) {
    try {
        return [...require('../utils/botAccount').knownBotIdsFrom(client)];
    } catch (error) {
        return [];
    }
}

function canPost(channel, client) {
    if (!channel || typeof channel.send !== 'function' || typeof channel.permissionsFor !== 'function') return false;
    const me = client && client.user;
    if (!me) return false;
    let perms = null;
    try {
        perms = channel.permissionsFor(me);
    } catch (error) {
        return false;
    }
    return Boolean(perms && typeof perms.has === 'function'
        && perms.has(PermissionFlagsBits.ViewChannel)
        && perms.has(PermissionFlagsBits.SendMessages)
        && perms.has(PermissionFlagsBits.EmbedLinks));
}

async function resolveChannel(client, channelId) {
    const cached = client?.channels?.cache?.get?.(channelId);
    if (cached) return cached;
    if (typeof client?.channels?.fetch !== 'function') return null;
    try {
        return await client.channels.fetch(channelId);
    } catch (error) {
        return null;
    }
}

// The top 10 and totals of one week.
async function board(guildId, week, exclude) {
    const [entries, totals] = await Promise.all([
        store.topChatters(guildId, week, 10, { exclude }),
        store.weekTotals(guildId, week, { exclude }),
    ]);
    return { entries, totals };
}

function createWeekly({
    state = mongoState,
    readConfig = readGuildConfig,
    loadEnabled = loadEnabledGuilds,
    loadBoard = board,
    now = Date.now,
    setTimer = setTimeout,
    clearTimer = clearTimeout,
    intervalMs = CHECK_INTERVAL_MS,
    firstCheckMs = FIRST_CHECK_MS,
    log = (...args) => console.error(...args),
} = {}) {
    let client = null;
    let started = false;
    let timer = null;
    let lifecycle = 0;
    const chains = new Map();
    const noted = new Set();

    function noteSkip(guildId, reason, detail = '') {
        const key = `${guildId}:${reason}`;
        if (noted.has(key)) return;
        noted.add(key);
        log(`Weekly Top Chatters skipped server ${guildId} (${reason})${detail ? `: ${detail}` : ''}`);
    }
    function noteOk(guildId) {
        for (const key of [...noted]) if (key.startsWith(`${guildId}:`)) noted.delete(key);
    }

    function serial(guildId, task) {
        const previous = chains.get(guildId) || Promise.resolve();
        const next = previous.catch(() => {}).then(task);
        const tail = next.catch(() => {});
        chains.set(guildId, tail);
        tail.finally(() => { if (chains.get(guildId) === tail) chains.delete(guildId); }).catch(() => {});
        return next;
    }

    async function check(guildId) {
        const config = await readConfig(guildId);
        if (!config || !topEnabled(config)) return { skipped: 'off' };
        const channelId = topChannel(config);
        if (!channelId) return { skipped: 'channel' };

        const at = now();
        const current = weekKey(at);
        const finished = previousWeek(current);
        const saved = await state.get(guildId);
        const checkedAt = new Date(at);

        // Turned on for the first time: the week that just ended is not this server's to post.
        if (!saved || !saved.LastWeek) {
            await state.save(guildId, { LastWeek: finished, CheckedAt: checkedAt });
            return { seeded: finished };
        }
        if (saved.LastWeek >= finished) return { upToDate: true };
        if (at - weekStart(current) > LATE_MS) {
            await state.save(guildId, { LastWeek: finished, CheckedAt: checkedAt });
            return { late: finished };
        }

        const guild = client?.guilds?.cache?.get?.(guildId) || null;
        const { entries, totals } = await loadBoard(guildId, finished, knownBots(client));
        if (!entries.length) {
            await state.save(guildId, { LastWeek: finished, CheckedAt: checkedAt });
            return { quiet: finished };
        }

        const channel = await resolveChannel(client, channelId);
        if (!channel || !canPost(channel, client)) {
            noteSkip(guildId, 'channel', 'Mika needs View Channel, Send Messages, and Embed Links in the post channel.');
            return { skipped: 'permissions' };
        }
        try {
            await channel.send(weeklyPost({ template: topMessage(config), guild, week: finished, entries, totals }));
        } catch (error) {
            noteSkip(guildId, 'send', redact(error && error.message ? error.message : error));
            return { skipped: 'send', error };
        }
        await state.save(guildId, { LastWeek: finished, CheckedAt: checkedAt, PostedAt: checkedAt });
        noteOk(guildId);
        return { posted: finished, count: entries.length };
    }

    async function runAll(cycle) {
        let ids;
        try {
            ids = await loadEnabled();
        } catch (error) {
            log('Weekly Top Chatters could not load servers.', redact(error));
            return;
        }
        for (const guildId of ids) {
            if (!started || cycle !== lifecycle) return;
            const guilds = client?.guilds?.cache;
            if (guilds && typeof guilds.has === 'function' && !guilds.has(guildId)) continue;
            await serial(guildId, () => check(guildId)).catch((error) => log('Weekly Top Chatters check failed.', redact(error)));
        }
    }

    function schedule(cycle, delay) {
        timer = setTimer(async () => {
            timer = null;
            if (!started || cycle !== lifecycle) return;
            await runAll(cycle);
            if (started && cycle === lifecycle) schedule(cycle, intervalMs);
        }, delay);
        timer?.unref?.();
    }

    function start(nextClient) {
        if (started) return;
        // One process posts. Other shards would post the same week again.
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

    // After a /config change, so turning it on records the current week right away.
    function syncGuild(guildId) {
        const id = snowflake(guildId);
        if (!started || !id) return Promise.resolve(null);
        return serial(id, () => check(id)).catch((error) => {
            log('Weekly Top Chatters check failed.', redact(error));
            return null;
        });
    }

    // The post as it would be sent, without pinging anyone: last week's board,
    // or this week's so far when last week was quiet.
    async function preview(config, guild) {
        const guildId = snowflake(guild && guild.id);
        if (!guildId) return { error: 'Previews only work in a server.' };
        const exclude = knownBots(client || guild.client);
        const current = weekKey(now());
        let week = previousWeek(current);
        let result = await loadBoard(guildId, week, exclude);
        let note = '';
        if (!result.entries.length) {
            week = current;
            result = await loadBoard(guildId, week, exclude);
            note = '-# Last week had no messages counted, so this preview uses this week so far.';
        }
        if (!result.entries.length) {
            return { error: 'No messages have been counted yet. Messages count in channels that earn XP, so make sure Leveling is on, then chat a little and try again.' };
        }
        const payload = weeklyPost({ template: topMessage(config), guild, week, entries: result.entries, totals: result.totals, ping: false });
        if (note) payload.content = `${payload.content}\n${note}`.slice(0, 2000);
        return { payload };
    }

    return {
        start,
        stopAll,
        check: (guildId) => serial(guildId, () => check(guildId)),
        syncGuild,
        preview,
        runAll: () => runAll(lifecycle),
        get started() { return started; },
    };
}

const weekly = createWeekly();

module.exports = {
    CHECK_INTERVAL_MS,
    LATE_MS,
    canPost,
    createWeekly,
    loadEnabledGuilds,
    startWeeklyTop: (client) => weekly.start(client),
    stopWeeklyTop: () => weekly.stopAll(),
    syncWeeklyTopGuild: (guildId) => weekly.syncGuild(guildId),
    previewWeeklyTop: (config, guild) => weekly.preview(config, guild),
};
