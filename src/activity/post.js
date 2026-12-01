// The weekly top chatters post and the /top board share one embed: the top 10
// members by messages sent, medals for the first three.
const { escapeMarkdown } = require('discord.js');
const { formatMessage } = require('../utils/formatMessage');
const { allowedMentions } = require('../utils/mentions');
const { embed: styledEmbed, formatNumber, plural, rankMark } = require('../utils/style');
const { weekLabel } = require('./week');

const TOP_COLOR = 0xF1C40F;
const TOP_LIMIT = 10;
const CONTENT_MAX = 2000;
const MEDALS = ['🥇', '🥈', '🥉'];

function mention(userId) {
    return /^\d{17,20}$/.test(String(userId || '')) ? `<@${userId}>` : `\`${userId}\``;
}

function entryLine(entry) {
    return `${rankMark(entry.position)} ${mention(entry.userID)} · **${formatNumber(entry.messages)}** ${entry.messages === 1 ? 'message' : 'messages'}`;
}

function iconOf(guild) {
    if (!guild || typeof guild.iconURL !== 'function') return null;
    try {
        return guild.iconURL({ extension: 'png', size: 256 }) || null;
    } catch (error) {
        return null;
    }
}

// title, the ranked lines, then an optional extra line (your own place on /top).
function topEmbed({ title, intro = '', entries = [], totals = null, guild = null, extra = '', empty }) {
    const lines = entries.slice(0, TOP_LIMIT).map(entryLine);
    const body = lines.length ? lines.join('\n') : (empty || 'Nobody has chatted yet this week.');
    const description = [intro, body, extra].filter(Boolean).join('\n\n');
    const footerExtra = totals && totals.messages
        ? [`${plural(totals.messages, 'message')} from ${plural(totals.members, 'member')}`]
        : [];
    const built = styledEmbed({ color: TOP_COLOR, title, description, label: 'activity', extra: footerExtra });
    const icon = iconOf(guild);
    if (icon) built.setThumbnail(icon);
    return built;
}

function guildName(guild) {
    return escapeMarkdown(String((guild && guild.name) || 'the server'));
}

// The message above the weekly embed: the server's own text, then a line that
// pings the top three.
function weeklyContent(template, { guild, week, entries }) {
    const text = formatMessage(template, { server: guildName(guild), week: weekLabel(week) }).trim();
    const podium = entries.slice(0, 3)
        .map((entry, index) => `${MEDALS[index]} ${mention(entry.userID)}`)
        .join('  ');
    return [text, podium].filter(Boolean).join('\n').slice(0, CONTENT_MAX);
}

function weeklyPost({ template, guild, week, entries, totals, ping = true }) {
    const top = entries.slice(0, TOP_LIMIT);
    return {
        content: weeklyContent(template, { guild, week, entries: top }),
        embeds: [topEmbed({
            title: `🏆 Top chatters · ${weekLabel(week)}`,
            entries: top,
            totals,
            guild,
        })],
        // Only the top three are pinged; the rest of the board is mentions in an embed, which never ping.
        allowedMentions: ping ? allowedMentions(top.slice(0, 3).map((entry) => entry.userID)) : allowedMentions(),
    };
}

module.exports = {
    TOP_COLOR,
    TOP_LIMIT,
    entryLine,
    topEmbed,
    weeklyContent,
    weeklyPost,
};
