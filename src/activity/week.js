// Weeks for chat activity run Monday 00:00 to Sunday 23:59 in one timezone
// (MIKA_TIMEZONE, default America/Los_Angeles). A week is named by the date of
// its Monday, e.g. '2026-11-30', so keys sort and compare as plain strings.
const DEFAULT_TIMEZONE = 'America/Los_Angeles';
const DAY_MS = 24 * 60 * 60 * 1000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const formatters = new Map();

function validZone(zone) {
    try {
        new Intl.DateTimeFormat('en-US', { timeZone: zone });
        return true;
    } catch (error) {
        return false;
    }
}

function timezone() {
    const zone = String(process.env.MIKA_TIMEZONE || '').trim();
    return zone && validZone(zone) ? zone : DEFAULT_TIMEZONE;
}

function formatterFor(zone) {
    if (!formatters.has(zone)) {
        formatters.set(zone, new Intl.DateTimeFormat('en-US', {
            timeZone: zone,
            hourCycle: 'h23',
            year: 'numeric', month: 'numeric', day: 'numeric',
            hour: 'numeric', minute: 'numeric', second: 'numeric',
        }));
    }
    return formatters.get(zone);
}

// The wall-clock date and time at `ms` in `zone`.
function localParts(ms, zone) {
    const parts = {};
    for (const part of formatterFor(zone).formatToParts(new Date(ms))) parts[part.type] = Number(part.value);
    return parts;
}

function offsetAt(ms, zone) {
    const p = localParts(ms, zone);
    const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute, p.second);
    return asUtc - (Math.floor(ms / 1000) * 1000);
}

function pad(value) {
    return String(value).padStart(2, '0');
}

function keyOf(year, month, day) {
    const date = new Date(Date.UTC(year, month - 1, day));
    return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

function parseKey(key) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key || ''));
    if (!match) throw new TypeError(`Not a week key: ${key}`);
    return { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
}

// The Monday that starts the week holding `now`.
function weekKey(now = Date.now(), zone = timezone()) {
    const p = localParts(now, zone);
    const weekday = new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay();
    const back = (weekday + 6) % 7;
    return keyOf(p.year, p.month, p.day - back);
}

function shiftWeek(key, weeks) {
    const { year, month, day } = parseKey(key);
    return keyOf(year, month, day + (7 * weeks));
}

function previousWeek(key) {
    return shiftWeek(key, -1);
}

function nextWeek(key) {
    return shiftWeek(key, 1);
}

// Monday 00:00 of the week, in `zone`, as epoch milliseconds.
function weekStart(key, zone = timezone()) {
    const { year, month, day } = parseKey(key);
    const guess = Date.UTC(year, month - 1, day);
    let start = guess - offsetAt(guess, zone);
    // Once more, in case the guess sat on the other side of a DST change.
    start = guess - offsetAt(start, zone);
    return start;
}

// "Nov 24 – Nov 30"
function weekLabel(key) {
    const { year, month, day } = parseKey(key);
    const first = new Date(Date.UTC(year, month - 1, day));
    const last = new Date(Date.UTC(year, month - 1, day + 6));
    const show = (date) => `${MONTHS[date.getUTCMonth()]} ${date.getUTCDate()}`;
    return `${show(first)} – ${show(last)}`;
}

module.exports = {
    DEFAULT_TIMEZONE,
    DAY_MS,
    timezone,
    weekKey,
    previousWeek,
    nextWeek,
    weekStart,
    weekLabel,
};
