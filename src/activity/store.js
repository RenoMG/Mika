// Message counts: every message in a channel that earns XP adds one to the
// member's all-time total (on their Levels row) and to this week's count.
const mongoose = require('mongoose');
const ChatActivity = require('../Models/ChatActivity');
require('../levels');
const { storedId } = require('../utils/safeId');
const { DAY_MS, weekKey, weekStart } = require('./week');

// Weekly rows are kept for 12 weeks after their week ends.
const KEEP_MS = 13 * 7 * DAY_MS;

function Levels() {
    return mongoose.model('Levels');
}

async function countMessage(userId, guildId, { now = Date.now() } = {}) {
    const userKey = storedId(userId, 'An user id');
    const guildKey = storedId(guildId, 'A guild id');
    const week = weekKey(now);
    const expires = new Date(weekStart(week) + KEEP_MS);
    const upsert = async (Model, filter, update) => {
        try {
            await Model.updateOne(filter, update, { upsert: true });
        } catch (error) {
            // Two first messages at once: the other insert won, so add to it.
            if (error.code !== 11000) throw error;
            await Model.updateOne(filter, update);
        }
    };
    await Promise.all([
        upsert(Levels(), { userID: userKey, guildID: guildKey },
            { $inc: { messages: 1 }, $setOnInsert: { xp: 0, level: 0 } }),
        upsert(ChatActivity, { GuildID: guildKey, Week: week, UserID: userKey },
            { $inc: { Messages: 1 }, $setOnInsert: { ExpiresAt: expires } }),
    ]);
    return week;
}

// The busiest members of one week, most messages first.
async function topChatters(guildId, week, limit = 10, { exclude = [] } = {}) {
    const guildKey = storedId(guildId, 'A guild id');
    const rows = await ChatActivity.find({ GuildID: guildKey, Week: week, Messages: { $gt: 0 }, UserID: { $nin: [...exclude] } })
        .sort({ Messages: -1, UserID: 1 })
        .limit(Math.max(1, Math.min(25, limit)))
        .lean();
    return rows.map((row, index) => ({ userID: row.UserID, messages: row.Messages, position: index + 1 }));
}

// Every message and member counted in one week.
async function weekTotals(guildId, week, { exclude = [] } = {}) {
    const guildKey = storedId(guildId, 'A guild id');
    const [totals] = await ChatActivity.aggregate([
        { $match: { GuildID: guildKey, Week: week, Messages: { $gt: 0 }, UserID: { $nin: [...exclude] } } },
        { $group: { _id: null, messages: { $sum: '$Messages' }, members: { $sum: 1 } } },
    ]);
    return { messages: totals ? totals.messages : 0, members: totals ? totals.members : 0 };
}

// One member's place and count for one week, or null when they sent nothing.
async function weekRank(guildId, week, userId, { exclude = [] } = {}) {
    const guildKey = storedId(guildId, 'A guild id');
    const userKey = storedId(userId, 'An user id');
    const row = await ChatActivity.findOne({ GuildID: guildKey, Week: week, UserID: userKey }).lean();
    if (!row || !(row.Messages > 0)) return null;
    const ahead = await ChatActivity.countDocuments({
        GuildID: guildKey,
        Week: week,
        UserID: { $nin: [...exclude] },
        $or: [{ Messages: { $gt: row.Messages } }, { Messages: row.Messages, UserID: { $lt: userKey } }],
    });
    return { userID: userKey, messages: row.Messages, position: ahead + 1 };
}

module.exports = {
    KEEP_MS,
    countMessage,
    topChatters,
    weekTotals,
    weekRank,
};
