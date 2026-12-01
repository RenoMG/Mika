const { firstValue, isOn } = require('../utils/configStatus');
const { snowflake } = require('../utils/safeId');

const DEFAULT_TOP_MESSAGE = '🎉 Congratulations to the top chatters of the week! Thanks for keeping **{server}** lively.';
const TOP_KEYS = new Set(['TopStatus', 'TopChannel', 'TopMessage']);

function topEnabled(config) {
    return isOn(config, 'TopStatus');
}

function topChannel(config) {
    return snowflake(firstValue(config, 'TopChannel', 'Channel'));
}

function topMessage(config) {
    const saved = firstValue(config, 'TopMessage', 'Message');
    return saved.trim() ? saved : DEFAULT_TOP_MESSAGE;
}

module.exports = {
    DEFAULT_TOP_MESSAGE,
    TOP_KEYS,
    topEnabled,
    topChannel,
    topMessage,
};
