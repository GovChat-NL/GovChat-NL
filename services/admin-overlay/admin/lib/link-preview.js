"use strict";

// Link previews: what WhatsApp, Teams, LinkedIn and other apps show when someone
// shares a GovChat-NL link. Shared by the admin panel (settings, preview image)
// and by LibreChat (startup metadata and the request-time preload).
//
// Precedence per setting: admin override → environment → default.
// - APP_DESCRIPTION   description (default: '<APP_TITLE> — AI-chatassistent')
// - APP_IMAGE_URL     own image; when set it wins over the generated image
// - APP_PREVIEW_IMAGE 'generated' (default) or 'none'
// - APP_PREVIEW_COLOR background colour of the generated image (#rrggbb)
//
// The generated image shows the active logo, the application name, the
// description and the host name. It never contains user or conversation data.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const PUBLIC_FILENAME = "link-preview.json";
const PUBLIC_IMAGE = "link-preview.png";
const START_MARKER = "<!-- govchat-link-preview:start -->";
const END_MARKER = "<!-- govchat-link-preview:end -->";
const WIDTH = 1200;
const HEIGHT = 630;
const DEFAULT_COLOR = "#154273";
const MAX_DESCRIPTION = 300;
const IMAGE_MODES = ["generated", "url", "none"];
// In the admin image the fonts sit next to lib/; in LibreChat they are mounted next to this file.
const DEFAULT_FONT_DIR = [path.resolve(__dirname, "../fonts"), path.resolve(__dirname, "fonts")]
  .find(dir => fs.existsSync(path.join(dir, "Inter-Bold.ttf"))) || path.resolve(__dirname, "../fonts");

function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

function httpURL(value, variable, { allowQuery = false } = {}) {
  if (!value) return "";
  let url;
  try { url = new URL(value); } catch {
    throw new Error(`${variable} must be an absolute HTTP(S) URL`);
  }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.hash ||
      (!allowQuery && url.search) || /[\s\u0000-\u001f\u007f]/.test(value) ||
      !/^https?:\/\//i.test(value) || value.includes("\\")) {
    throw new Error(`${variable} must be an absolute HTTP(S) URL without credentials, fragments${allowQuery ? "" : " or query parameters"}`);
  }
  return url.href;
}

function validateColor(value, variable = "APP_PREVIEW_COLOR") {
  if (typeof value !== "string" || !/^#?[0-9a-fA-F]{6}$/.test(value.trim())) {
    throw new Error(`${variable} moet een kleurcode zijn zoals #154273`);
  }
  return "#" + value.trim().replace(/^#/, "").toLowerCase();
}

function validateDescription(value) {
  if (typeof value !== "string") throw new Error("Omschrijving moet tekst zijn");
  const trimmed = value.trim();
  // One line of plain text: crawlers show it as is, and it ends up in HTML attributes.
  if (/[\u0000-\u001f\u007f\u2028\u2029<>]/.test(trimmed)) throw new Error("Omschrijving mag geen regeleinden, stuurtekens of punthaken bevatten");
  if (trimmed.length > MAX_DESCRIPTION) throw new Error(`Omschrijving mag hooguit ${MAX_DESCRIPTION} tekens hebben`);
  return trimmed;
}

function settingsFromEnv(env = process.env) {
  const imageURL = httpURL((env.APP_IMAGE_URL || "").trim(), "APP_IMAGE_URL", { allowQuery: true });
  const mode = (env.APP_PREVIEW_IMAGE || "").trim().toLowerCase();
  if (mode && !["generated", "none"].includes(mode)) throw new Error("APP_PREVIEW_IMAGE moet 'generated' of 'none' zijn");
  const color = (env.APP_PREVIEW_COLOR || "").trim();
  return {
    // Env values are escaped where they are used; only admin input is restricted further.
    description: (env.APP_DESCRIPTION || "").trim(),
    image: imageURL ? "url" : (mode || "generated"),
    imageURL,
    color: color ? validateColor(color) : "",
  };
}

function validateSettings(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Ongeldige instellingen");
  const keys = Object.keys(value).sort().join(",");
  if (keys !== "color,description,image,imageURL") throw new Error("Uitsluitend description, image, imageURL en color toegestaan");
  if (!IMAGE_MODES.includes(value.image)) throw new Error("Afbeelding moet generated, url of none zijn");
  const imageURL = typeof value.imageURL === "string" ? value.imageURL.trim() : "";
  if (value.image === "url" && !imageURL) throw new Error("Vul het adres van de eigen afbeelding in");
  return {
    description: validateDescription(value.description),
    image: value.image,
    imageURL: value.image === "url" ? httpURL(imageURL, "Afbeeldingsadres", { allowQuery: true }) : "",
    color: value.color === "" ? "" : validateColor(value.color, "Kleur"),
  };
}

function effectiveDescription(description, appName) {
  return description || `${appName} — AI-chatassistent`;
}

// --- Image ---------------------------------------------------------------

function luminance(hex) {
  const channel = i => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

// White text where it reads well (WCAG contrast ≥ 4.5), otherwise dark text.
function textColorFor(background) {
  return (1.05 / (luminance(background) + 0.05)) >= 4.5 ? "#ffffff" : "#0b1b2e";
}

function markup(value) {
  return String(value).replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);
}

function shorten(value, max) {
  const text = String(value).trim();
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return (space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,.;:—-]+$/, "") + "…";
}

async function textImage(sharp, { text, weight, size, color, width, fontDir, spacing }) {
  const fontfile = path.join(fontDir, weight === "bold" ? "Inter-Bold.ttf" : "Inter-Regular.ttf");
  const { data, info } = await sharp({ text: {
    text: `<span foreground="${color}">${markup(text)}</span>`,
    font: `Inter ${weight === "bold" ? "Bold" : "Regular"} ${size}`,
    fontfile, width, rgba: true, wrap: "word", dpi: 72, spacing,
  } }).png().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

// Render text in at most `maxLines` lines; drop words at the end (with an
// ellipsis) until it fits, so a line is never cut through the middle.
async function fitText(sharp, options, maxLines) {
  const one = await textImage(sharp, { ...options, text: "Ág" });
  const two = await textImage(sharp, { ...options, text: "Ág\nÁg" });
  const limit = one.height + (two.height - one.height) * (maxLines - 1) + 2;
  let words = String(options.text).trim().split(/\s+/);
  let text = words.join(" ");
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const image = await textImage(sharp, { ...options, text });
    if (image.height <= limit || words.length <= 1) return image;
    words = words.slice(0, -1);
    text = words.join(" ").replace(/[\s,.;:—–-]+$/, "") + "…";
  }
  return textImage(sharp, { ...options, text });
}

async function logoImage(sharp, logo, size) {
  if (!logo || !logo.length) return null;
  try {
    return await sharp(logo, { density: 300, limitInputPixels: 64e6 })
      .resize(size, size, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png().toBuffer();
  } catch { return null; }
}

function footer(accent) {
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="72" height="6"><rect width="72" height="6" rx="3" fill="${accent}" fill-opacity="0.85"/></svg>`);
}

/**
 * Render the 1200 × 630 preview image. `sharp` is passed in, so LibreChat can
 * use the copy from its own image and the admin panel its own dependency.
 */
async function renderPreviewImage({ sharp, appName, description, color, logo, host = "", fontDir = DEFAULT_FONT_DIR }) {
  // Images without a system font configuration (Alpine) only need the bundled font files.
  if (!process.env.FONTCONFIG_FILE && !fs.existsSync("/etc/fonts/fonts.conf") && fs.existsSync(path.join(fontDir, "fonts.conf"))) {
    process.env.FONTCONFIG_FILE = path.join(fontDir, "fonts.conf");
  }
  const background = color || DEFAULT_COLOR;
  const foreground = textColorFor(background);
  const accent = foreground === "#ffffff" ? "#ffffff" : "#0b1b2e";
  const left = 88;
  const tile = 136;
  const base = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}">
  <rect width="${WIDTH}" height="${HEIGHT}" fill="${background}"/>
  <circle cx="1130" cy="-40" r="360" fill="${accent}" fill-opacity="0.07"/>
  <circle cx="1210" cy="620" r="250" fill="${accent}" fill-opacity="0.06"/>
</svg>`);
  const width = WIDTH - left * 2;
  const logoPNG = await logoImage(sharp, logo, tile - 36);
  const name = await fitText(sharp, { text: shorten(appName, 80), weight: "bold", size: 68, color: foreground, width, fontDir, spacing: 6 }, 2);
  const about = description ? await fitText(sharp, { text: shorten(description, 220), weight: "regular", size: 32, color: foreground, width: width - 80, fontDir, spacing: 10 }, name.height > 100 ? 2 : 3) : null;
  // Centre the logo, name and description in the space above the footer line.
  const gaps = { logo: 44, name: 22 };
  const blockHeight = (logoPNG ? tile + gaps.logo : 0) + name.height + (about ? gaps.name + about.height : 0);
  let top = Math.max(64, Math.round((HEIGHT - 120 - blockHeight) / 2));
  const layers = [];
  if (logoPNG) {
    const tileSVG = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${tile}" height="${tile}"><rect width="${tile}" height="${tile}" rx="30" fill="#ffffff"/></svg>`);
    layers.push({ input: tileSVG, left, top }, { input: logoPNG, left: left + 18, top: top + 18 });
    top += tile + gaps.logo;
  }
  layers.push({ input: name.data, left, top });
  top += name.height + gaps.name;
  if (about) layers.push({ input: about.data, left, top });
  if (host) {
    const domain = await fitText(sharp, { text: shorten(host, 60), weight: "bold", size: 26, color: foreground, width: 900, fontDir, spacing: 0 }, 1);
    layers.push({ input: footer(accent), left, top: HEIGHT - 96 }, { input: domain.data, left: left + 96, top: HEIGHT - 93 - Math.round(domain.height / 2) });
  }
  return sharp(base).composite(layers).png({ compressionLevel: 9 }).toBuffer();
}

// --- HTML metadata ------------------------------------------------------

/** Metadata tags for the head; one authoritative set for every page and shared link. */
function renderTags({ appName, description, publicURL, image, color }) {
  const meta = (kind, key, value) => `<meta ${kind}="${key}" content="${escapeHTML(value)}" />`;
  const tags = [
    meta("property", "og:type", "website"),
    meta("property", "og:locale", "nl_NL"),
    meta("property", "og:site_name", appName),
    meta("property", "og:title", appName),
    meta("property", "og:description", description),
    meta("name", "twitter:card", image ? "summary_large_image" : "summary"),
    meta("name", "twitter:title", appName),
    meta("name", "twitter:description", description),
  ];
  if (color) tags.push(meta("name", "theme-color", color));
  if (publicURL) tags.push(meta("property", "og:url", publicURL));
  if (image) {
    tags.push(meta("property", "og:image", image.url));
    if (image.url.startsWith("https:")) tags.push(meta("property", "og:image:secure_url", image.url));
    if (image.type) tags.push(meta("property", "og:image:type", image.type));
    if (image.width) tags.push(meta("property", "og:image:width", String(image.width)), meta("property", "og:image:height", String(image.height)));
    tags.push(meta("property", "og:image:alt", appName), meta("name", "twitter:image", image.url), meta("name", "twitter:image:alt", appName));
  }
  return tags;
}

function versionedURL(base, relative, hash) {
  const url = new URL(relative, base.endsWith("/") ? base : base + "/");
  url.searchParams.set("v", hash.slice(0, 12));
  return url.href;
}

function hashOf(buffer) {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

// --- Published admin metadata (read by LibreChat at request time) ----------

function validateMetadata(value) {
  if (!value || Array.isArray(value) || typeof value !== "object" || value.version !== 1 ||
      Object.keys(value).sort().join(",") !== "color,description,image,imageHash,imageURL,source,version" ||
      value.source !== "admin") {
    throw new Error("Ongeldige publieke linkvoorbeeldmetadata");
  }
  const settings = validateSettings({ description: value.description, image: value.image, imageURL: value.imageURL, color: value.color });
  if (settings.image === "generated" ? !/^[0-9a-f]{64}$/.test(value.imageHash) : value.imageHash !== "") {
    throw new Error("Ongeldige publieke linkvoorbeeldmetadata");
  }
  return { version: 1, source: "admin", ...settings, imageHash: value.imageHash };
}

function readPublished(filename) {
  try {
    // O_NOFOLLOW refuses a symlink in the same call that opens the file.
    const fd = fs.openSync(filename, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    try { return validateMetadata(JSON.parse(fs.readFileSync(fd, "utf8"))); }
    finally { fs.closeSync(fd); }
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw new Error("Publieke linkvoorbeeldmetadata ongeldig of onleesbaar");
  }
}

/** The head block between the markers, from published admin settings. */
function renderBlockFromMetadata(metadata, { appName, publicURL }) {
  let image = null;
  if (metadata.image === "url") image = { url: metadata.imageURL };
  else if (metadata.image === "generated" && publicURL) {
    image = { url: versionedURL(publicURL, `govchat-overlay/${PUBLIC_IMAGE}`, metadata.imageHash), type: "image/png", width: WIDTH, height: HEIGHT };
  }
  const description = effectiveDescription(metadata.description, appName);
  return [
    START_MARKER,
    `<meta name="description" content="${escapeHTML(description)}" />`,
    ...renderTags({ appName, description, publicURL, image, color: metadata.color }),
    END_MARKER,
  ].join("\n");
}

function replaceBlock(html, block) {
  const start = html.indexOf(START_MARKER);
  const end = html.indexOf(END_MARKER, start);
  if (start < 0 || end < 0) return html;
  return html.slice(0, start) + block + html.slice(end + END_MARKER.length);
}

// --- Admin store --------------------------------------------------------

function createLinkPreviewStore({ dataDir, publishDir, env = process.env, renderImage }) {
  const directory = path.resolve(dataDir, "private");
  const publicDirectory = path.resolve(publishDir);
  if (directory === publicDirectory || directory.startsWith(publicDirectory + path.sep)) throw new Error("Overrideopslag mag niet publiek zijn");
  const filename = path.join(directory, PUBLIC_FILENAME);
  const publicFilename = path.join(publicDirectory, PUBLIC_FILENAME);
  const publicImage = path.join(publicDirectory, PUBLIC_IMAGE);
  function rejectSymlinks() {
    for (const target of [directory, filename, publicDirectory, publicFilename, publicImage]) {
      try { if (fs.lstatSync(target).isSymbolicLink()) throw new Error("Linkvoorbeeldopslag mag geen symlink zijn"); }
      catch (error) { if (error.code !== "ENOENT") throw error; }
    }
  }
  function atomicWrite(target, content, mode) {
    const temporary = path.join(path.dirname(target), `.link-preview-${crypto.randomUUID()}.tmp`);
    try {
      fs.writeFileSync(temporary, content, { mode, flag: "wx" });
      fs.renameSync(temporary, target);
    } finally { fs.rmSync(temporary, { force: true }); }
  }
  function readOverride() {
    try {
      const stored = JSON.parse(fs.readFileSync(filename, "utf8"));
      if (!stored || stored.version !== 1) throw new Error("Ongeldige override");
      const { version, ...settings } = stored;
      return validateSettings(settings);
    } catch (error) {
      if (error.code === "ENOENT") return null;
      throw new Error("Linkvoorbeeldoverride ongeldig of onleesbaar; herstel of reset vereist");
    }
  }
  /** Effective settings with their source, for the admin panel. */
  function read() {
    rejectSymlinks();
    const override = readOverride();
    if (override) return { ...override, source: "admin" };
    return { ...settingsFromEnv(env), source: "environment" };
  }
  async function save(value) {
    const settings = validateSettings(value);
    rejectSymlinks();
    let imageHash = "";
    if (settings.image === "generated") {
      const png = await renderImage(settings);
      imageHash = hashOf(png);
      fs.mkdirSync(publicDirectory, { recursive: true });
      atomicWrite(publicImage, png, 0o644);
    }
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    fs.chmodSync(directory, 0o700);
    atomicWrite(filename, JSON.stringify({ version: 1, ...settings }), 0o600);
    const metadata = validateMetadata({ version: 1, source: "admin", ...settings, imageHash });
    fs.mkdirSync(publicDirectory, { recursive: true });
    atomicWrite(publicFilename, JSON.stringify(metadata), 0o644);
    if (settings.image !== "generated") fs.rmSync(publicImage, { force: true });
    return read();
  }
  /** Remove the override: LibreChat falls back to what it set up from the environment at startup. */
  function reset() {
    settingsFromEnv(env);
    rejectSymlinks();
    fs.rmSync(filename, { force: true });
    fs.rmSync(publicFilename, { force: true });
    fs.rmSync(publicImage, { force: true });
    return read();
  }
  return { read, save, reset, filename, publicFilename, publicImage };
}

module.exports = {
  PUBLIC_FILENAME, PUBLIC_IMAGE, START_MARKER, END_MARKER, WIDTH, HEIGHT, DEFAULT_COLOR, MAX_DESCRIPTION, DEFAULT_FONT_DIR,
  escapeHTML, httpURL, validateColor, validateDescription, validateSettings, settingsFromEnv, effectiveDescription,
  textColorFor, renderPreviewImage, renderTags, versionedURL, hashOf,
  validateMetadata, readPublished, renderBlockFromMetadata, replaceBlock, createLinkPreviewStore,
};
