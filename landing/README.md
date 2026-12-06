# ani landing page

A standalone, static landing page built with semantic HTML, modern CSS, and minimal vanilla JavaScript. It has no runtime dependencies, external fonts, analytics, or network requests.

## Configure before launch

Replace this token throughout the `landing/` directory:

- `[PRODUCTION_URL]` — the site's canonical origin, without a trailing slash, such as `https://ani.example.com`.

Installation CTAs point to `https://github.com/warrior-pk/ani/releases/latest`, and the page labels the Chrome Web Store listing as coming soon. Update the release URL if the repository moves.

Update `sitemap.xml`'s `lastmod` date when the page content changes. Do not publish with the production URL placeholder still present.

## Preview locally

From the repository root:

```sh
python3 -m http.server 8080 --directory landing
```

Open `http://localhost:8080`. The page also works when `index.html` is opened directly, although a local server more closely matches production.

## Deploy

Upload the **contents** of `landing/` to the web root of any static host. No build command is required. Configure the host to serve `index.html` at `/` and use HTTPS.

Recommended cache behavior:

- HTML, `robots.txt`, and `sitemap.xml`: short cache or no-cache.
- CSS, JavaScript, and image assets: normal static caching. If using long immutable cache headers, add content hashes to filenames first.

## Files

- `index.html` — crawlable page content, metadata, and JSON-LD
- `styles.css` — responsive visual system and reduced-motion support
- `script.js` — accessible file-to-Markdown demo controls
- `assets/icon.svg` and `assets/icon-128.png` — existing ani brand assets
- `assets/og-image.png` — 1200×630 social sharing image
- `robots.txt` and `sitemap.xml` — search crawler configuration

## Pre-launch checks

1. Replace the production URL token and verify every GitHub Releases CTA.
2. Test the canonical URL, Open Graph preview, and structured data on the deployed HTTPS site.
3. Check keyboard navigation, visible focus, and the demo buttons.
4. Check 375px, 768px, 1024px, and 1440px layouts plus 200% zoom.
5. Run Lighthouse against the deployed page; results depend on hosting and response headers.
6. Submit `sitemap.xml` in Google Search Console and Bing Webmaster Tools.
