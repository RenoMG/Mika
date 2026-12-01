const assert = require('node:assert/strict');
const { after, before, test } = require('node:test');

process.env.MIKAICON = process.env.MIKAICON || 'https://example.com/mika.png';
process.env.MIKA_TIMEZONE = 'America/Los_Angeles';

let mongoose;
let mongod;
let Levels;
let awardMessageXp;
let store;
let week;
let createWeekly;
let weeklyPost;
let topCommand;

const ID = (n) => `1000000000000000${String(n).padStart(2, '0')}`;
// Wednesday Nov 25 2026, noon in Los Angeles.
const MIDWEEK = Date.parse('2026-11-25T20:00:00Z');
// Monday Nov 30 2026, 00:10 in Los Angeles: the week of Nov 23 just ended.
const MONDAY = Date.parse('2026-11-30T08:10:00Z');

async function enableLeveling(guildId, { blocked = [] } = {}) {
    const { getGuildConfig } = require('../src/utils/getGuildConfig');
    const data = await getGuildConfig(guildId, { fresh: true });
    data.LevelingCommandStatus = [{ Status: 'true' }];
    data.ChannelRules = blocked.map((Channel) => ({ Channel, Blocks: ['xp'] }));
    data.markModified('LevelingCommandStatus');
    data.markModified('ChannelRules');
    await data.save();
}

function chat(guildId, userId, channelId = 'talk') {
    const channel = { id: channelId, send: async () => {} };
    return {
        guild: { id: guildId, channels: { cache: new Map([[channelId, channel]]), fetch: async () => channel } },
        channel,
        channelId,
        author: { id: userId, bot: false, username: 'Reno' },
    };
}

before(async () => {
    const { MongoMemoryServer } = require('mongodb-memory-server');
    mongoose = require('mongoose');
    mongod = await MongoMemoryServer.create({ binary: { version: '7.0.24' }, instance: { args: ['--nounixsocket'] } });
    await mongoose.connect(mongod.getUri(), { dbName: 'mika' });
    Levels = require('../src/levels');
    ({ awardMessageXp } = require('../src/events/leveling'));
    store = require('../src/activity/store');
    week = require('../src/activity/week');
    ({ createWeekly } = require('../src/activity/weekly'));
    ({ weeklyPost } = require('../src/activity/post'));
    topCommand = require('../src/commands/leveling/top');
}, { timeout: 180000 });

after(async () => {
    if (mongoose) await mongoose.disconnect();
    if (mongod) await mongod.stop();
});

test('weeks run Monday to Sunday in the bot timezone', () => {
    assert.equal(week.weekKey(MIDWEEK), '2026-11-23');
    // Sunday 23:59 Los Angeles is still the old week; Monday 00:00 is the new one.
    assert.equal(week.weekKey(Date.parse('2026-11-30T07:59:00Z')), '2026-11-23');
    assert.equal(week.weekKey(Date.parse('2026-11-30T08:00:00Z')), '2026-11-30');
    assert.equal(week.previousWeek('2026-11-30'), '2026-11-23');
    assert.equal(week.nextWeek('2026-12-28'), '2027-01-04');
    assert.equal(week.weekLabel('2026-11-23'), 'Nov 23 – Nov 29');
    assert.equal(new Date(week.weekStart('2026-11-30')).toISOString(), '2026-11-30T08:00:00.000Z');
    // After the spring DST change, Monday starts an hour earlier in UTC.
    assert.equal(new Date(week.weekStart('2026-03-09')).toISOString(), '2026-03-09T07:00:00.000Z');
});

test('every message in an XP channel counts, even on XP cooldown', async () => {
    const guildId = ID(1);
    const userId = ID(2);
    await enableLeveling(guildId, { blocked: ['quiet'] });

    const first = await awardMessageXp(chat(guildId, userId), { xp: 5, now: MIDWEEK });
    const second = await awardMessageXp(chat(guildId, userId), { xp: 5, now: MIDWEEK + 1000 });
    const third = await awardMessageXp(chat(guildId, userId), { xp: 5, now: MIDWEEK + 2000 });
    const blocked = await awardMessageXp(chat(guildId, userId, 'quiet'), { xp: 5, now: MIDWEEK + 3000 });
    assert.equal(first.awarded, true);
    assert.equal(first.counted, true);
    assert.equal(second.reason, 'cooldown');
    assert.equal(second.counted, true);
    assert.equal(third.counted, true);
    assert.equal(blocked.reason, 'channel');

    const row = await Levels.fetch(userId, guildId);
    assert.equal(row.messages, 3);
    assert.equal(row.xp, 5);
    const top = await store.topChatters(guildId, '2026-11-23');
    assert.deepEqual(top, [{ userID: userId, messages: 3, position: 1 }]);
});

test('nothing counts while leveling is off, and bots never count', async () => {
    const guildId = ID(3);
    const off = await awardMessageXp(chat(guildId, ID(4)), { now: MIDWEEK });
    assert.equal(off.reason, 'disabled');
    await enableLeveling(guildId);
    const bot = chat(guildId, ID(5));
    bot.author.bot = true;
    assert.equal((await awardMessageXp(bot, { now: MIDWEEK })).reason, 'bot');
    assert.equal(await mongoose.model('ChatActivity').countDocuments({ GuildID: guildId }), 0);
});

async function seedWeek(guildId, counts, now = MIDWEEK) {
    for (const [userId, messages] of counts) {
        for (let index = 0; index < messages; index += 1) await store.countMessage(userId, guildId, { now });
    }
}

test('the top board, totals, and a member\'s own place', async () => {
    const guildId = ID(6);
    const counts = Array.from({ length: 12 }, (_, index) => [ID(20 + index), 12 - index]);
    await seedWeek(guildId, counts);
    const top = await store.topChatters(guildId, '2026-11-23', 10);
    assert.equal(top.length, 10);
    assert.deepEqual(top.slice(0, 3).map((entry) => entry.userID), [ID(20), ID(21), ID(22)]);
    assert.equal(top[0].messages, 12);
    assert.deepEqual(await store.weekTotals(guildId, '2026-11-23'), { messages: 78, members: 12 });
    assert.deepEqual(await store.weekRank(guildId, '2026-11-23', ID(31)), { userID: ID(31), messages: 1, position: 12 });
    assert.equal(await store.weekRank(guildId, '2026-11-30', ID(31)), null);
    // A new week starts from zero.
    assert.deepEqual(await store.topChatters(guildId, '2026-11-30'), []);
});

test('the weekly post: custom message, top 3 pinged, top 10 in the embed', () => {
    const entries = Array.from({ length: 10 }, (_, index) => ({ userID: ID(40 + index), messages: 100 - index, position: index + 1 }));
    const post = weeklyPost({
        template: 'GG {server} for {week}!',
        guild: { name: 'Reno\'s World' },
        week: '2026-11-23',
        entries,
        totals: { messages: 955, members: 10 },
    });
    const [message, podium] = post.content.split('\n');
    assert.equal(message, 'GG Reno\'s World for Nov 23 – Nov 29!');
    assert.equal(podium, `🥇 <@${ID(40)}>  🥈 <@${ID(41)}>  🥉 <@${ID(42)}>`);
    assert.deepEqual(post.allowedMentions.users, [ID(40), ID(41), ID(42)]);
    assert.deepEqual(post.allowedMentions.parse, []);
    const embed = post.embeds[0].toJSON();
    assert.match(embed.title, /Nov 23 – Nov 29/);
    const lines = embed.description.split('\n');
    assert.equal(lines.length, 10);
    assert.match(lines[0], /^🥇 <@\d+> · \*\*100\*\* messages$/);
    assert.match(lines[9], /^`#10` /);
    assert.match(embed.footer.text, /955 messages from 10 members/);

    const quiet = weeklyPost({ template: 'Hi', guild: null, week: '2026-11-23', entries: entries.slice(0, 1), totals: null, ping: false });
    assert.deepEqual(quiet.allowedMentions.users, []);
});

function fakeClient(guildId, sent, { allowed = true } = {}) {
    const channel = {
        send: async (payload) => { sent.push(payload); },
        permissionsFor: () => ({ has: () => allowed }),
    };
    return {
        user: { id: ID(99) },
        guilds: { cache: new Map([[guildId, { id: guildId, name: 'Test server' }]]) },
        channels: { cache: new Map([[ID(98), channel]]) },
    };
}

function scheduler(guildId, clock, overrides = {}) {
    const states = new Map();
    const config = {
        TopStatus: [{ Status: 'true' }],
        TopChannel: [{ Channel: ID(98) }],
        TopMessage: [{ Message: 'Congrats, top chatters of {week}!' }],
    };
    const weekly = createWeekly({
        state: { get: async (id) => states.get(id) || null, save: async (id, fields) => states.set(id, { ...(states.get(id) || {}), ...fields }) },
        readConfig: async () => config,
        loadEnabled: async () => [guildId],
        now: () => clock.now,
        setTimer: () => ({ unref() {} }),
        clearTimer: () => {},
        log: () => {},
        ...overrides,
    });
    return { weekly, states, config };
}

test('the weekly post goes out once after the week ends, never on the first check', async () => {
    const guildId = ID(7);
    await seedWeek(guildId, [[ID(50), 9], [ID(51), 5], [ID(52), 3], [ID(53), 1]]);
    const sent = [];
    const clock = { now: MIDWEEK };
    const { weekly, states } = scheduler(guildId, clock);
    weekly.start(fakeClient(guildId, sent));

    // Turned on midweek: only records the last finished week.
    assert.deepEqual(await weekly.check(guildId), { seeded: '2026-11-16' });
    assert.deepEqual(await weekly.check(guildId), { upToDate: true });
    assert.equal(sent.length, 0);

    clock.now = MONDAY;
    const result = await weekly.check(guildId);
    assert.deepEqual(result, { posted: '2026-11-23', count: 4 });
    assert.equal(sent.length, 1);
    assert.equal(sent[0].content.split('\n')[0], 'Congrats, top chatters of Nov 23 – Nov 29!');
    assert.deepEqual(sent[0].allowedMentions.users, [ID(50), ID(51), ID(52)]);
    assert.equal(states.get(guildId).LastWeek, '2026-11-23');

    assert.deepEqual(await weekly.check(guildId), { upToDate: true });
    assert.equal(sent.length, 1);
    weekly.stopAll();
});

test('a quiet week, a missing permission, and a late check', async () => {
    const guildId = ID(8);
    const sent = [];
    const clock = { now: MONDAY };
    const { weekly, states } = scheduler(guildId, clock);
    weekly.start(fakeClient(guildId, sent, { allowed: false }));
    states.set(guildId, { LastWeek: '2026-11-16' });

    // Nobody chatted: recorded, nothing posted.
    assert.deepEqual(await weekly.check(guildId), { quiet: '2026-11-23' });

    // Chat happened but Mika cannot post: the week stays due.
    await seedWeek(guildId, [[ID(60), 2]], Date.parse('2026-12-02T20:00:00Z'));
    clock.now = Date.parse('2026-12-07T08:05:00Z');
    assert.deepEqual(await weekly.check(guildId), { skipped: 'permissions' });
    assert.equal(states.get(guildId).LastWeek, '2026-11-23');

    // Found three days late (the bot was down): skipped, not posted.
    clock.now = Date.parse('2026-12-10T08:05:00Z');
    assert.deepEqual(await weekly.check(guildId), { late: '2026-11-30' });
    assert.equal(sent.length, 0);
    weekly.stopAll();
});

test('the preview pings nobody and falls back to this week', async () => {
    const guildId = ID(9);
    await seedWeek(guildId, [[ID(70), 4], [ID(71), 2]], Date.parse('2026-12-02T20:00:00Z'));
    const clock = { now: Date.parse('2026-12-03T20:00:00Z') };
    const { weekly, config } = scheduler(guildId, clock);
    const guild = { id: guildId, name: 'Test server' };
    const { payload } = await weekly.preview(config, guild);
    assert.deepEqual(payload.allowedMentions.users, []);
    assert.match(payload.content, /^Congrats, top chatters of Nov 30 – Dec 6!/);
    assert.match(payload.content, new RegExp(`🥇 <@${ID(70)}>  🥈 <@${ID(71)}>`));
    assert.match(payload.content, /this week so far/);

    const empty = await weekly.preview(config, { id: ID(10), name: 'Empty' });
    assert.match(empty.error, /No messages have been counted yet/);
});

test('/top shows this week and where you stand', async () => {
    const guildId = ID(11);
    const now = Date.now();
    const counts = Array.from({ length: 11 }, (_, index) => [ID(80 + index), 20 - index]);
    await seedWeek(guildId, counts, now);
    const interaction = { guild: { id: guildId, name: 'Top server' }, user: { id: ID(90) } };
    const view = await topCommand.topView(interaction, { user: { id: ID(99) } }, now);
    const embed = view.embeds[0].toJSON();
    assert.equal(embed.title, '📊 This week\'s top chatters');
    assert.match(embed.description, /Resets <t:\d+:R>/);
    assert.match(embed.description, /You're \*\*#11\*\* with \*\*10\*\* messages this week\./);
    assert.deepEqual(view.allowedMentions.parse, []);

    const stranger = await topCommand.topView({ ...interaction, user: { id: ID(91) } }, null, now);
    assert.match(stranger.embeds[0].toJSON().description, /haven't sent any messages/);
});
