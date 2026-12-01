const { finish: finishReply } = require('../../utils/ack');
const { GENERIC_ERROR } = require('../../utils/messages');
const { SlashCommandBuilder } = require('discord.js');
const { knownBotIdsFrom } = require('../../utils/botAccount');
const { redact } = require('../../utils/redact');
const { applySlashDefaults } = require('../../utils/slashCommand');
const { formatNumber, timestamp } = require('../../utils/style');
const { topEmbed } = require('../../activity/post');
const store = require('../../activity/store');
const { nextWeek, weekKey, weekStart } = require('../../activity/week');

// This week's busiest chatters, Monday to now. Counts come from channels that earn XP.
async function topView(interaction, client, now = Date.now()) {
    const guildId = interaction.guild.id;
    const exclude = [...knownBotIdsFrom(client)];
    const week = weekKey(now);
    const [entries, totals] = await Promise.all([
        store.topChatters(guildId, week, 10, { exclude }),
        store.weekTotals(guildId, week, { exclude }),
    ]);
    let extra = '';
    const userId = interaction.user && interaction.user.id;
    if (userId && !entries.some((entry) => entry.userID === userId)) {
        const mine = await store.weekRank(guildId, week, userId, { exclude });
        extra = mine
            ? `You're **#${formatNumber(mine.position)}** with **${formatNumber(mine.messages)}** ${mine.messages === 1 ? 'message' : 'messages'} this week.`
            : 'You haven\'t sent any messages that count this week yet.';
    }
    const starts = weekStart(week);
    const resets = weekStart(nextWeek(week));
    return {
        embeds: [topEmbed({
            title: '📊 This week\'s top chatters',
            intro: `-# Since ${timestamp(starts, 'f')} · Resets ${timestamp(resets, 'R')}`,
            entries,
            totals,
            guild: interaction.guild,
            extra,
            empty: 'Nobody has chatted yet this week. Be the first!',
        })],
        allowedMentions: { parse: [] },
    };
}

module.exports = {
    data: applySlashDefaults(new SlashCommandBuilder()
        .setName('top')
        .setDescription('Shows this week\'s top chatters, Monday to Sunday.')),
    category: 'leveling',
    replies: 'public',
    configKey: 'LevelingCommandStatus',
    checkDisabledChannels: true,
    example: '/top',
    topView,
    async execute(interaction, client) {
        try {
            if (!interaction.guild) return finishReply(interaction, 'Top chatters only work in a server.');
            if (typeof interaction.deferReply === 'function' && !interaction.deferred && !interaction.replied) {
                await interaction.deferReply();
            }
            return await interaction.editReply(await topView(interaction, client));
        } catch (error) {
            if (!(interaction.deferred || interaction.replied)) throw error;
            console.error('Top chatters failed.', redact(error));
            try {
                await interaction.editReply({ content: GENERIC_ERROR, embeds: [], components: [] });
            } catch (editError) {
                console.error('Top chatters failed.', redact(editError));
            }
        }
    },
};
