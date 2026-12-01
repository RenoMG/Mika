const { Schema, model } = require('mongoose');
const { DEFAULT_SOURCE_IDS } = require('../news/sources');
const { DEFAULT_SOURCE_IDS: DEFAULT_RELEASE_SOURCE_IDS } = require('../releases/sources');

// Same shapes guildCreate used to insert. Factories so documents do not share array instances.
const commandStatus = (status) => () => [{ Status: status }];
const textList = (key, value) => () => [{ [key]: value }];
const entry = (key) => [new Schema({ [key]: String }, { _id: false })];

const configurationSchema = new Schema({
    GuildID: String,
    ModerationCommandStatus: { type: entry('Status'), default: commandStatus('true') },
    MemeCommandStatus: { type: entry('Status'), default: commandStatus('true') },
    InfoCommandStatus: { type: entry('Status'), default: commandStatus('true') },
    AnimeCommandStatus: { type: entry('Status'), default: commandStatus('true') },
    GuessCommandStatus: { type: entry('Status'), default: commandStatus('true') },
    // Legacy: channels where everything was blocked. Read through src/utils/channelRules.js,
    // and folded into ChannelRules the next time restricted channels are saved.
    DisabledChannels: { type: entry('Channels'), default: () => [] },
    // What each restricted channel blocks, e.g. [{ Channel: '<id>', Blocks: ['guess'] }].
    ChannelRules: { type: [new Schema({ Channel: String, Blocks: [String] }, { _id: false })], default: () => [] },
    GreetingMessage: { type: entry('Message'), default: textList('Message', 'Welcome to the server {userd}!') },
    GreetingChannel: { type: entry('Channel'), default: textList('Channel', '') },
    GreetingStatus: { type: entry('Status'), default: commandStatus('false') },
    FarewellMessage: { type: entry('Message'), default: textList('Message', 'Sorry to see you go {userd}!') },
    FarewellChannel: { type: entry('Channel'), default: textList('Channel', '') },
    FarewellStatus: { type: entry('Status'), default: commandStatus('false') },
    LoggingChannel: { type: entry('Channel'), default: textList('Channel', '') },
    LoggingStatus: { type: entry('Status'), default: commandStatus('false') },
    AutoroleStatus: { type: entry('Status'), default: commandStatus('false') },
    AutoroleRole: { type: entry('Role'), default: textList('Role', '') },
    Muterole: { type: entry('Role'), default: textList('Role', '') },
    LevelingCommandStatus: { type: entry('Status'), default: commandStatus('false') },
    Levelupmessage: { type: entry('Message'), default: textList('Message', '') },
    Levelupchannel: { type: entry('Channel'), default: textList('Channel', '') },
    // Roles given at a level, e.g. [{ Level: '5', Role: '<id>' }]. See src/utils/levelRoles.js.
    LevelRoles: { type: [new Schema({ Level: String, Role: String }, { _id: false })], default: () => [] },
    GuessStatus: { type: entry('Status'), default: commandStatus('false') },
    GuessChannel: { type: entry('Channel'), default: textList('Channel', '') },
    GuessInterval: { type: entry('Minutes'), default: textList('Minutes', '10') },
    // Blog Watcher. A blank feed or message means the built-in one (src/blog/settings.js).
    BlogStatus: { type: entry('Status'), default: commandStatus('false') },
    BlogChannel: { type: entry('Channel'), default: textList('Channel', '') },
    BlogFeed: { type: entry('URL'), default: textList('URL', '') },
    BlogMessage: { type: entry('Message'), default: textList('Message', '') },
    BlogRole: { type: entry('Role'), default: textList('Role', '') },
    // Anime News. A blank message means the built-in one; the site list starts on
    // the default sites (src/news/sources.js). See src/news/settings.js.
    NewsStatus: { type: entry('Status'), default: commandStatus('false') },
    NewsChannel: { type: entry('Channel'), default: textList('Channel', '') },
    NewsMessage: { type: entry('Message'), default: textList('Message', '') },
    NewsRole: { type: entry('Role'), default: textList('Role', '') },
    NewsSources: { type: entry('Source'), default: () => DEFAULT_SOURCE_IDS.map((id) => ({ Source: id })) },
    // Anime Releases. Same shapes; the type list starts on the default release
    // types (src/releases/sources.js). See src/releases/settings.js.
    ReleaseStatus: { type: entry('Status'), default: commandStatus('false') },
    ReleaseChannel: { type: entry('Channel'), default: textList('Channel', '') },
    ReleaseMessage: { type: entry('Message'), default: textList('Message', '') },
    ReleaseRole: { type: entry('Role'), default: textList('Role', '') },
    ReleaseSources: { type: entry('Source'), default: () => DEFAULT_RELEASE_SOURCE_IDS.map((id) => ({ Source: id })) },
    // Weekly Top Chatters. A blank message means the built-in one (src/activity/settings.js).
    TopStatus: { type: entry('Status'), default: commandStatus('false') },
    TopChannel: { type: entry('Channel'), default: textList('Channel', '') },
    TopMessage: { type: entry('Message'), default: textList('Message', '') },
});

configurationSchema.set('optimisticConcurrency', true);
configurationSchema.index({ GuildID: 1 }, { unique: true });
configurationSchema.post('save', function(doc) {
    require('../utils/getGuildConfig').invalidateGuildConfig(doc.GuildID);
});
function guildConfigInsert(guildId) {
    const values = new ConfigurationDB({ GuildID: guildId }).toObject();
    delete values._id;
    delete values.__v;
    return values;
}

const ConfigurationDB = model('ConfigurationDB', configurationSchema);
ConfigurationDB.guildConfigInsert = guildConfigInsert;

module.exports = ConfigurationDB;
