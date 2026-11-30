// Some sites (Anime News Network) put no picture in their feed, only on the
// story's page. For those, the page is read once and its lead picture taken:
// the og:image / twitter:image tag, or else the largest article thumbnail.
// A story without its own picture (only the site logo) gets none.
const { decodeEntities, fetchFeed } = require('../blog/feed');

const CACHE_LIMIT = 200;

function attrOf(tag, name) {
    const match = new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i').exec(` ${tag}`);
    return match ? decodeEntities(match[2] != null ? match[2] : match[3]).trim() : '';
}

function absolute(value, base) {
    try {
        const url = new URL(value, base);
        return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : '';
    } catch (error) {
        return '';
    }
}

// Logos, icons, and the site's share card are not the story's picture.
function isSiteArt(url) {
    return /\.svg(\?|$)|logo|favicon|icon|placeholder|default|bookmark|\/stylesheets\/|\/images\/system\//i.test(url);
}

const META_NAMES = ['og:image:secure_url', 'og:image', 'twitter:image', 'twitter:image:src'];

function metaImage(html, base) {
    const found = {};
    const pattern = /<meta\b[^>]*>/gi;
    let match;
    while ((match = pattern.exec(html))) {
        const key = (attrOf(match[0], 'property') || attrOf(match[0], 'name')).toLowerCase();
        if (META_NAMES.includes(key) && !found[key]) found[key] = absolute(attrOf(match[0], 'content'), base);
    }
    return META_NAMES.map((key) => found[key]).find((url) => url && !isSiteArt(url)) || '';
}

// ANN thumbnails are /thumbnails/<size>/cms/<kind>/<id>/<file>. The story's own
// picture is the biggest one; the small crops are sidebar links to other stories.
function thumbnailSize(url) {
    const match = /\/thumbnails\/(?:max|fit|crop)(\d+)x(\d+)/i.exec(url);
    return match ? Number(match[1]) * Number(match[2]) : 0;
}

function largestThumbnail(html, base) {
    let best = '';
    let bestSize = 0;
    const pattern = /<img\b[^>]*>/gi;
    let match;
    while ((match = pattern.exec(html))) {
        const src = absolute(attrOf(match[0], 'src') || attrOf(match[0], 'data-src'), base);
        if (!src || isSiteArt(src) || !/\/thumbnails\/[^/]+\/cms\/(news|interest)/i.test(src)) continue;
        const size = thumbnailSize(src);
        if (size > bestSize) { best = src; bestSize = size; }
    }
    return best;
}

function pageImage(html, base) {
    const text = String(html || '');
    return metaImage(text, base) || largestThumbnail(text, base);
}

function createArticleImages({ fetchPage = fetchFeed, log = () => {} } = {}) {
    const cache = new Map();

    // The item with `image` filled from its page when the feed had none.
    // Every server posting the same story shares one read of its page.
    async function withImage(source, item) {
        if (!source || !source.pageImage || !item || item.image || !item.link) return item;
        if (!cache.has(item.link)) {
            const promise = (async () => {
                try {
                    const response = await fetchPage(item.link);
                    return response && response.body ? pageImage(response.body, response.url || item.link) : '';
                } catch (error) {
                    log(`Anime News could not read the picture for ${item.link}: ${error && error.message ? error.message : error}`);
                    return '';
                }
            })();
            cache.set(item.link, promise);
            while (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value);
        }
        const image = await cache.get(item.link);
        return image ? { ...item, image } : item;
    }

    return { withImage };
}

module.exports = { pageImage, createArticleImages };
