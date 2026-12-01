const { Schema, model } = require('mongoose');

// Messages one member sent in one server during one week (Monday to Sunday,
// see src/activity/week.js). Only messages in channels that earn XP count.
// Rows expire on their own a few months after their week.
const schema = new Schema({
    GuildID: { type: String, required: true },
    UserID: { type: String, required: true },
    Week: { type: String, required: true },
    Messages: { type: Number, default: 0 },
    ExpiresAt: Date,
});
schema.index({ GuildID: 1, Week: 1, UserID: 1 }, { unique: true });
schema.index({ GuildID: 1, Week: 1, Messages: -1, UserID: 1 });
schema.index({ ExpiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = model('ChatActivity', schema);
