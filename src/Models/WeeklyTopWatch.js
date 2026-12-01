const { Schema, model } = require('mongoose');

// The last week Weekly Top Chatters handled for one server, kept apart from the
// server settings so a post never races a /config edit.
const schema = new Schema({
    GuildID: { type: String, required: true },
    LastWeek: { type: String, default: '' },
    CheckedAt: Date,
    PostedAt: Date,
});
schema.index({ GuildID: 1 }, { unique: true });

module.exports = model('WeeklyTopWatch', schema);
