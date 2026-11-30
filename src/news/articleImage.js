// Some sites (Anime News Network) put no picture in their feed, only on the
// story's page. For those, the page is read once and its lead picture taken,
// in this order: <link rel="image_src"> (ANN's 1200x630 copy), og:image,
// twitter:image, then the largest story picture in the article. A story
// without its own picture (only the site logo) gets none.
const { decodeEntities, fetchFeed } = require('../blog/feed');

const CACHE_LIMIT = 200;
const PAGE_TIMEOUT_MS = 10000;
// Story pages sit behind bot protection that lets browsers through; feeds don't.
const PAGE_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const PAGE_ACCEPT = 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8';

function attrOf(tag, name) {
    const match = new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i').exec(` ${tag}`);
    if (!match) return '';
    return decodeEntities(match[2] ?? match[3] ?? match[4] ?? '').trim();
}

// Relative and protocol-relative (//cdn...) addresses become absolute https ones.
function absolute(value, base) {
    if (!value) return '';
    try {
        const url = new URL(value, base);
        if (url.protocol === 'http:') url.protocol = 'https:';
        return url.protocol === 'https:' ? url.href : '';
    } catch (error) {
        return '';
    }
}

// Logos, icons, and the site's generic share card are not the story's picture.
function isSiteArt(url) {
    let path;
    try {
        path = new URL(url).pathname.toLowerCase();
    } catch (error) {
        return true;
    }
    const file = path.split('/').pop();
    return /\.svg$/.test(file)
        || /^(logo|favicon|icon|placeholder|default)\b/.test(file)
        || /\/(stylesheets|images\/system|images\/logo)\//.test(path);
}

function tagsOf(html, name) {
    return String(html).match(new RegExp(`<${name}\\b[^>]*>`, 'gi')) || [];
}

function headImages(html, base) {
    const found = { image_src: '', 'og:image:secure_url': '', 'og:image': '', 'twitter:image': '', 'twitter:image:src': '' };
    for (const tag of tagsOf(html, 'link')) {
        if (/(^|\s)image_src(\s|$)/i.test(attrOf(tag, 'rel')) && !found.image_src) found.image_src = absolute(attrOf(tag, 'href'), base);
    }
    for (const tag of tagsOf(html, 'meta')) {
        const key = (attrOf(tag, 'property') || attrOf(tag, 'name')).toLowerCase();
        if (key in found && !found[key]) found[key] = absolute(attrOf(tag, 'content'), base);
    }
    return Object.values(found);
}

// ANN thumbnails are /thumbnails/<size>/cms/<kind>/<id>/<file>. The story's own
// picture is the biggest one; the small crops are sidebar links to other stories.
function thumbnailSize(url) {
    const match = /\/thumbnails\/(?:max|fit|crop)(\d+)x(\d+)/i.exec(url);
    return match ? Number(match[1]) * Number(match[2]) : 1;
}

function largestStoryImage(html, base) {
    let best = '';
    let bestSize = 0;
    for (const tag of tagsOf(html, 'img')) {
        const src = absolute(attrOf(tag, 'src') || attrOf(tag, 'data-src'), base);
        if (!src || isSiteArt(src) || !/\/cms\/(news|interest)/i.test(src)) continue;
        const size = thumbnailSize(src);
        if (size > bestSize) { best = src; bestSize = size; }
    }
    return best;
}

function pageImage(html, base) {
    const text = String(html || '');
    return headImages(text, base).find((url) => url && !isSiteArt(url)) || largestStoryImage(text, base);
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
                    const response = await fetchPage(item.link, { userAgent: PAGE_USER_AGENT, accept: PAGE_ACCEPT, timeoutMs: PAGE_TIMEOUT_MS });
                    const image = response && response.body ? pageImage(response.body, response.url || item.link) : '';
                    log(image
                        ? `Anime News picture for ${item.link}: ${image}`
                        : `Anime News found no picture on ${item.link}.`);
                    return image;
                } catch (error) {
                    log(`Anime News could not read the picture for ${item.link}: ${error && error.message ? error.message : error}`);
                    // A failed read is tried again next time instead of being remembered.
                    cache.delete(item.link);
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

module.exports = { pageImage, createArticleImages, PAGE_USER_AGENT };
