'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const { createRequire } = require('node:module');

// Shared with the admin panel. In the container it is mounted next to this script.
function loadLinkPreview() {
  for (const candidate of ['./link-preview.js', '../services/admin-overlay/admin/lib/link-preview.js']) {
    const file = path.resolve(__dirname, candidate);
    if (fs.existsSync(file)) return require(file);
  }
  throw new Error('link-preview.js ontbreekt naast de metadata-wrapper');
}
const linkPreview = loadLinkPreview();
const GENERATED_IMAGE = 'govchat-link-preview.png';

function write(file, content) {
  fs.writeFileSync(file, content);
  // Do not leave image-provided precompressed responses with stale branding.
  for (const [suffix, compress] of [['.gz', zlib.gzipSync], ['.br', zlib.brotliCompressSync]]) {
    if (fs.existsSync(file + suffix)) fs.writeFileSync(file + suffix, compress(content));
  }
}

const { escapeHTML, httpURL } = linkPreview;

function attribute(tag, name) {
  // Parse complete attributes, not attribute-like text inside another value.
  const attributes = /\s+([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  for (const match of tag.matchAll(attributes)) {
    if (match[1].toLowerCase() === name) return (match[2] ?? match[3] ?? match[4] ?? '').toLowerCase();
  }
  return '';
}

function renderMetadata(html, { appName, description, publicURL, image }) {
  const head = /(<head\b[^>]*>)([\s\S]*?)(<\/head\s*>)/i;
  if (!head.test(html)) throw new Error('Branding metadata: index.html has no complete head element');
  // The marked block can be replaced per request with settings from the admin panel.
  const tags = [
    `<title>${escapeHTML(appName)}</title>`,
    linkPreview.START_MARKER,
    `<meta name="description" content="${escapeHTML(description)}" />`,
    ...linkPreview.renderTags({ appName, description, publicURL, image }),
    linkPreview.END_MARKER,
  ];
  const brandingTag = '<script src="/assets/govchat-branding.js"></script>';
  return html.replace(head, (match, open, content, close) => {
    let charset = '';
    // Only transform actual head tags. Leave comments, inline scripts/styles,
    // body markup and unrelated metadata intact. Remove stale social metadata
    // (including image subproperties) so crawlers cannot select upstream values.
    const tokens = /<!--[\s\S]*?-->|<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>|<title\b[^>]*>[\s\S]*?<\/title\s*>|<meta\b(?:[^"'<>]|"[^"]*"|'[^']*')*>/gi;
    content = content.replace(tokens, tag => {
      if (tag === linkPreview.START_MARKER || tag === linkPreview.END_MARKER) return '';
      if (/^<title\b/i.test(tag)) return '';
      if (!/^<meta\b/i.test(tag)) return tag;
      // Keep the encoding declaration before potentially long preview text.
      // HTML requires it within the first 1024 bytes of the document.
      if (attribute(tag, 'charset')) {
        if (!charset) charset = tag;
        return '';
      }
      const keys = [attribute(tag, 'name'), attribute(tag, 'property')];
      return keys.some(key => key === 'description' || /^(og:|twitter:)/.test(key)) ? '' : tag;
    });
    // Keep the canonical generated block at the start for idempotent restarts.
    content = content.replace(/^\s+/, '');
    if (!content.includes(brandingTag)) content += brandingTag;
    return `${open}\n${charset ? `${charset}\n` : ''}${tags.join('\n')}\n${content}${close}`;
  });
}

function previewImage({ imageURL, publicURL, generatedImage }) {
  if (imageURL) return { url: imageURL };
  if (!generatedImage || !publicURL) return null;
  return {
    url: linkPreview.versionedURL(publicURL, `assets/${GENERATED_IMAGE}`, generatedImage.hash),
    type: 'image/png', width: linkPreview.WIDTH, height: linkPreview.HEIGHT,
  };
}

function applyMetadata(env = process.env, { generatedImage = null } = {}) {
  const assets = env.BRANDING_ASSETS_DIR || '/app/client/dist/assets';
  const dist = path.dirname(assets);
  const appName = env.APP_TITLE || 'GovChat-NL';
  const configuredDescription = (env.APP_DESCRIPTION || '').trim();
  const description = configuredDescription || `${appName} — AI-chatassistent`;
  // Resolve and validate before modifying any files. Never fetch configured URLs.
  const publicURL = httpURL(env.PUBLIC_BASE_URL || env.DOMAIN_CLIENT || '', 'PUBLIC_BASE_URL');
  const { imageURL } = linkPreview.settingsFromEnv(env);
  const image = previewImage({ imageURL, publicURL, generatedImage });
  const indexPath = path.join(dist, 'index.html');
  const html = renderMetadata(fs.readFileSync(indexPath, 'utf8'), { appName, description, publicURL, image });
  write(indexPath, html);
  write(path.join(assets, 'govchat-branding.js'),
    `window.GOVCHAT_BRANDING=${JSON.stringify({ appName })};\n`);

  const manifestPath = path.join(dist, 'manifest.webmanifest');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  manifest.description = description;
  const customManifestPath = path.join(env.BRANDING_CUSTOM_DIR || '/opt/branding/custom', 'site.webmanifest');
  if (env.BRANDING_MODE === 'custom' && fs.existsSync(customManifestPath)) {
    const custom = JSON.parse(fs.readFileSync(customManifestPath, 'utf8'));
    // Preserve LibreChat's scope, start URL and canonical icon paths: favicon
    // generators reference root-level files which LibreChat does not serve.
    for (const key of ['theme_color', 'background_color', 'display', 'description', 'lang']) {
      if (typeof custom[key] === 'string') manifest[key] = custom[key];
    }
    if (!custom.description && typeof custom.name === 'string') manifest.description = custom.name;
  }
  manifest.name = appName;
  manifest.short_name = appName;
  // A supplied env description wins; otherwise preserve the custom manifest.
  if (configuredDescription) manifest.description = configuredDescription;
  write(manifestPath, JSON.stringify(manifest));

  // Workbox otherwise keeps the original icons even after the serviceworker updates.
  const swPath = path.join(dist, 'sw.js');
  if (fs.existsSync(swPath)) {
    let sw = fs.readFileSync(swPath, 'utf8');
    sw = sw.replace(/(\{url:["']([^"']+)["'],revision:)(["'][^"']*["']|null)/g,
      (match, prefix, url) => {
        if (!/^(?:\.\/)?(?:assets\/(?:logo\.svg|favicon-\d+x\d+\.png|apple-touch-icon-180x180\.png|icon-192x192\.png|maskable-icon\.png)|manifest\.webmanifest|index\.html)$/.test(url)) return match;
        const file = path.join(dist, url);
        if (!fs.existsSync(file)) return match;
        const revision = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
        return prefix + JSON.stringify(revision);
      });
    write(swPath, sw);
  }
  console.log(`Branding: applicatietitel en webmanifest ingesteld op ${appName}; linkpreview-metadata bijgewerkt`);
}

function loadSharp(env) {
  // LibreChat ships sharp for its own image handling; use that copy.
  const from = env.GOVCHAT_SHARP_FROM || '/app/api/package.json';
  return createRequire(from)('sharp');
}

function readLogo(assets) {
  for (const file of ['logo.svg', 'maskable-icon.png', 'icon-192x192.png', 'apple-touch-icon-180x180.png']) {
    try {
      const data = fs.readFileSync(path.join(assets, file));
      if (data.length && data.length < 5 * 1024 * 1024) return data;
    } catch { /* try the next one */ }
  }
  return null;
}

function brandColor(env) {
  const configured = (env.APP_PREVIEW_COLOR || '').trim();
  if (configured) return linkPreview.validateColor(configured);
  // In custom mode the theme colour from the organisation's own webmanifest.
  if (env.BRANDING_MODE === 'custom') {
    try {
      const custom = JSON.parse(fs.readFileSync(path.join(env.BRANDING_CUSTOM_DIR || '/opt/branding/custom', 'site.webmanifest'), 'utf8'));
      return linkPreview.validateColor(String(custom.theme_color || ''));
    } catch { /* default colour */ }
  }
  return linkPreview.DEFAULT_COLOR;
}

/**
 * Render the default preview image from the active logo, name and colours.
 * Returns null (no image tags) when it is not needed or cannot be made: a
 * missing image never stops the chat from starting.
 */
async function generatePreviewImage(env = process.env) {
  const settings = linkPreview.settingsFromEnv(env);
  const assets = env.BRANDING_ASSETS_DIR || '/app/client/dist/assets';
  const target = path.join(assets, GENERATED_IMAGE);
  const publicURL = httpURL(env.PUBLIC_BASE_URL || env.DOMAIN_CLIENT || '', 'PUBLIC_BASE_URL');
  if (settings.image !== 'generated' || !publicURL) {
    fs.rmSync(target, { force: true });
    if (settings.image === 'generated') console.log('Branding: geen voorbeeldafbeelding voor gedeelde links; PUBLIC_BASE_URL ontbreekt');
    return null;
  }
  try {
    const appName = env.APP_TITLE || 'GovChat-NL';
    const png = await linkPreview.renderPreviewImage({
      sharp: loadSharp(env), appName,
      description: linkPreview.effectiveDescription(settings.description, appName),
      color: brandColor(env), logo: readLogo(assets), host: new URL(publicURL).host,
      fontDir: env.GOVCHAT_LINK_PREVIEW_FONT_DIR || linkPreview.DEFAULT_FONT_DIR,
    });
    write(target, png);
    console.log('Branding: voorbeeldafbeelding voor gedeelde links gemaakt');
    return { hash: linkPreview.hashOf(png) };
  } catch (error) {
    fs.rmSync(target, { force: true });
    console.error('Branding: waarschuwing: voorbeeldafbeelding voor gedeelde links niet gemaakt: ' + error.message);
    return null;
  }
}

module.exports = { applyMetadata, generatePreviewImage, GENERATED_IMAGE };
if (require.main === module) {
  (async () => {
    // Validate configuration before rendering or writing anything.
    linkPreview.settingsFromEnv(process.env);
    const generatedImage = await generatePreviewImage();
    applyMetadata(process.env, { generatedImage });
  })().catch(error => {
    console.error('Branding metadata: ' + error.message);
    process.exitCode = 1;
  });
}
