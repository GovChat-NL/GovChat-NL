"use strict";

// Een kleine SMTP-client voor meldingen uit GovChat Admin: één bericht met
// platte tekst naar een of meer ontvangers. Ondersteunt STARTTLS en directe TLS
// (poort 465) en aanmelden met AUTH PLAIN of LOGIN. Zonder TLS wordt nooit
// aangemeld. Instellingen komen alleen uit de omgeving (GOVCHAT_SMTP_*);
// zie docs/beveiliging.md.

const net = require("node:net");
const tls = require("node:tls");
const os = require("node:os");
const crypto = require("node:crypto");

const ADDRESS = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]+$/;

function smtpSettings(env = process.env) {
  const host = String(env.GOVCHAT_SMTP_HOST || "").trim();
  const port = Number.parseInt(String(env.GOVCHAT_SMTP_PORT || ""), 10) || 587;
  const secure = String(env.GOVCHAT_SMTP_SECURE || "").trim() === "true" || port === 465;
  const from = String(env.GOVCHAT_SMTP_FROM || "").trim();
  const user = String(env.GOVCHAT_SMTP_USER || "").trim();
  const password = String(env.GOVCHAT_SMTP_PASSWORD || "");
  // Alleen voor een interne relay zonder TLS (bijvoorbeeld op hetzelfde netwerk).
  const allowPlain = String(env.GOVCHAT_SMTP_ALLOW_PLAIN || "").trim() === "true";
  const problems = [];
  if (host && !/^[A-Za-z0-9.-]+$/.test(host)) problems.push("GOVCHAT_SMTP_HOST is geen geldige servernaam");
  if (host && !ADDRESS.test(from)) problems.push("GOVCHAT_SMTP_FROM ontbreekt of is geen e-mailadres");
  return { configured: Boolean(host) && !problems.length, host, port, secure, from, user, password, allowPlain, problems };
}

function encodeHeader(value) {
  const text = String(value).replace(/[\r\n]+/g, " ");
  return /^[\x20-\x7e]*$/.test(text) ? text : `=?UTF-8?B?${Buffer.from(text, "utf8").toString("base64")}?=`;
}

function buildMessage({ from, to, subject, text, now = new Date() }) {
  const body = String(text).replace(/\r?\n/g, "\r\n").replace(/^\./gm, "..");
  return [
    `From: ${from}`,
    `To: ${to.join(", ")}`,
    `Subject: ${encodeHeader(subject)}`,
    `Date: ${now.toUTCString()}`,
    `Message-ID: <${crypto.randomUUID()}@govchat-admin>`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=utf-8",
    "Content-Transfer-Encoding: 8bit",
    "Auto-Submitted: auto-generated",
    "",
    body,
  ].join("\r\n");
}

/** Leest SMTP-antwoorden (ook meerregelig) van een socket. */
function reader(socket) {
  let buffer = "";
  const waiting = [];
  const lines = [];
  let failed = null;
  function flush() {
    while (waiting.length) {
      const end = lines.findIndex(line => /^\d{3} /.test(line));
      if (end < 0) break;
      const reply = lines.splice(0, end + 1);
      waiting.shift().resolve({ code: Number(reply[end].slice(0, 3)), text: reply.map(line => line.slice(4)).join("\n") });
    }
  }
  const onData = (chunk) => {
    buffer += chunk.toString("utf8");
    let index;
    while ((index = buffer.indexOf("\r\n")) >= 0) { lines.push(buffer.slice(0, index)); buffer = buffer.slice(index + 2); }
    flush();
  };
  const onError = (error) => { failed = error; while (waiting.length) waiting.shift().reject(error); };
  socket.on("data", onData);
  socket.on("error", onError);
  socket.on("close", () => onError(new Error("Verbinding met de mailserver verbroken")));
  return {
    next: () => new Promise((resolve, reject) => { if (failed) return reject(failed); waiting.push({ resolve, reject }); flush(); }),
    detach: () => { socket.off("data", onData); socket.off("error", onError); socket.removeAllListeners("close"); },
  };
}

async function sendMail(settings, { to, subject, text }, { timeoutMs = 20_000, connect = null } = {}) {
  if (!settings.configured) throw new Error(settings.problems[0] || "Geen mailserver ingesteld (GOVCHAT_SMTP_HOST)");
  const recipients = [...new Set((Array.isArray(to) ? to : [to]).map(value => String(value).trim()).filter(Boolean))];
  if (!recipients.length || recipients.some(address => !ADDRESS.test(address))) throw new Error("Ongeldig of ontbrekend e-mailadres voor de melding");
  let socket = connect ? connect(settings) : settings.secure
    ? tls.connect({ host: settings.host, port: settings.port, servername: settings.host, minVersion: "TLSv1.2" })
    : net.connect({ host: settings.host, port: settings.port });
  socket.setTimeout(timeoutMs, () => socket.destroy(new Error("De mailserver antwoordt niet")));
  let replies = reader(socket);
  let encrypted = Boolean(settings.secure);
  const write = (line) => socket.write(line + "\r\n");
  async function expect(codes, line) {
    if (line !== undefined) write(line);
    const reply = await replies.next();
    if (!codes.includes(reply.code)) throw new Error(`De mailserver weigerde (${reply.code})`);
    return reply;
  }
  try {
    await expect([220]);
    const name = os.hostname().replace(/[^A-Za-z0-9.-]/g, "") || "govchat-admin";
    let hello = await expect([250], `EHLO ${name}`);
    if (!encrypted && /STARTTLS/i.test(hello.text)) {
      await expect([220], "STARTTLS");
      replies.detach();
      socket = tls.connect({ socket, servername: settings.host, minVersion: "TLSv1.2" });
      socket.setTimeout(timeoutMs, () => socket.destroy(new Error("De mailserver antwoordt niet")));
      await new Promise((resolve, reject) => { socket.once("secureConnect", resolve); socket.once("error", reject); });
      replies = reader(socket);
      encrypted = true;
      hello = await expect([250], `EHLO ${name}`);
    }
    if (!encrypted && !settings.allowPlain) throw new Error("De mailserver biedt geen versleuteling (STARTTLS); zet GOVCHAT_SMTP_ALLOW_PLAIN=true alleen voor een interne relay");
    if (settings.user) {
      if (!encrypted) throw new Error("Aanmelden bij de mailserver zonder versleuteling is niet toegestaan");
      if (/AUTH[^\n]*PLAIN/i.test(hello.text)) {
        await expect([235], `AUTH PLAIN ${Buffer.from(`\0${settings.user}\0${settings.password}`, "utf8").toString("base64")}`);
      } else {
        await expect([334], "AUTH LOGIN");
        await expect([334], Buffer.from(settings.user, "utf8").toString("base64"));
        await expect([235], Buffer.from(settings.password, "utf8").toString("base64"));
      }
    }
    await expect([250], `MAIL FROM:<${settings.from}>`);
    for (const address of recipients) await expect([250, 251], `RCPT TO:<${address}>`);
    await expect([354], "DATA");
    await expect([250], buildMessage({ from: settings.from, to: recipients, subject, text }) + "\r\n.");
    write("QUIT");
    return { accepted: recipients.length };
  } finally {
    replies.detach();
    socket.end();
    socket.destroy();
  }
}

module.exports = { ADDRESS, buildMessage, sendMail, smtpSettings };
