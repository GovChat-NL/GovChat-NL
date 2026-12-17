'use strict';
// Doorsturen naar een SIEM of SOC als syslogbericht (RFC 5424) met JSON als
// inhoud. Over UDP, TCP of TLS (TCP met octet-telling, RFC 6587). Het doel
// komt alleen uit de omgeving (GOVCHAT_SIEM_SYSLOG=host:poort,
// GOVCHAT_SIEM_PROTOCOL=udp|tcp|tls). Zie docs/signalering.md.
//
// Wat er heen gaat: elke regel van het wijzigingslogboek (met het adres van de
// beheerder, zoals in het logboek) en elke melding van Signalering. Geen
// gespreksinhoud.
const dgram = require('node:dgram');
const net = require('node:net');
const tls = require('node:tls');
const os = require('node:os');

const FACILITY = 13; // log audit
const SEVERITY = Object.freeze({ ernstig: 2, waarschuwing: 4, info: 6 });
const MAX_QUEUE = 1000;
const MAX_MESSAGE = 8000;

function parseTarget(env = process.env) {
  const raw = String(env.GOVCHAT_SIEM_SYSLOG || '').trim();
  const protocol = String(env.GOVCHAT_SIEM_PROTOCOL || 'udp').trim().toLowerCase();
  if (!raw) return { configured: false };
  const match = /^(\[[0-9a-fA-F:]+\]|[A-Za-z0-9.-]+):(\d{1,5})$/.exec(raw);
  const port = match ? Number(match[2]) : 0;
  if (!match || port < 1 || port > 65535) return { configured: false, problem: 'GOVCHAT_SIEM_SYSLOG moet de vorm host:poort hebben' };
  if (!['udp', 'tcp', 'tls'].includes(protocol)) return { configured: false, problem: 'GOVCHAT_SIEM_PROTOCOL moet udp, tcp of tls zijn' };
  return { configured: true, host: match[1].replace(/^\[|\]$/g, ''), port, protocol };
}

function format({ severity = 6, msgid = 'audit', data, at = new Date(), hostname = os.hostname() }) {
  const host = String(hostname || '-').replace(/[^\x21-\x7e]/g, '').slice(0, 255) || '-';
  const body = JSON.stringify(data).slice(0, MAX_MESSAGE);
  return `<${FACILITY * 8 + severity}>1 ${at.toISOString()} ${host} govchat-admin ${process.pid} ${msgid} - ${body}`;
}

function createSiem({ env = process.env, enabled = () => true, logger = console, connect = null } = {}) {
  const target = parseTarget(env);
  const stats = { sent: 0, failed: 0, dropped: 0, lastAt: null, lastError: '' };
  let udp = null, stream = null, connecting = false, retryAt = 0;
  const queue = [];

  function fail(error) {
    stats.failed++;
    stats.lastError = String(error?.code || error?.message || error).slice(0, 120);
  }
  function openStream() {
    if (stream || connecting || Date.now() < retryAt) return;
    connecting = true;
    const options = { host: target.host, port: target.port };
    const socket = connect ? connect(target) : target.protocol === 'tls'
      ? tls.connect({ ...options, servername: net.isIP(target.host) ? undefined : target.host, minVersion: 'TLSv1.2' })
      : net.connect(options);
    socket.setKeepAlive?.(true, 60_000);
    socket.once(target.protocol === 'tls' && !connect ? 'secureConnect' : 'connect', () => { connecting = false; stream = socket; drain(); });
    socket.on('error', error => { fail(error); });
    socket.on('close', () => { connecting = false; if (stream === socket) stream = null; retryAt = Date.now() + 10_000; });
  }
  function drain() {
    while (stream && queue.length) {
      const line = queue.shift();
      const bytes = Buffer.byteLength(line);
      stream.write(`${bytes} ${line}`);
      stats.sent++; stats.lastAt = new Date().toISOString();
    }
  }
  function send(line) {
    if (target.protocol === 'udp') {
      if (!udp) { udp = dgram.createSocket(net.isIPv6(target.host) ? 'udp6' : 'udp4'); udp.on('error', fail); udp.unref(); }
      udp.send(Buffer.from(line), target.port, target.host, error => {
        if (error) fail(error); else { stats.sent++; stats.lastAt = new Date().toISOString(); }
      });
      return;
    }
    if (queue.length >= MAX_QUEUE) { queue.shift(); stats.dropped++; }
    queue.push(line);
    if (stream) drain(); else openStream();
  }

  function forward({ severity, msgid, data }) {
    if (!target.configured || !enabled()) return false;
    try { send(format({ severity, msgid, data })); return true; }
    catch (error) { fail(error); logger.error?.(`[siem] Versturen mislukt: ${error.code || error.message}`); return false; }
  }
  function audit(entry) {
    const severity = ['mislukte aanmelding', 'toegang geweigerd'].includes(entry.event) ? 4 : entry.event === 'wijziging' ? 5 : 6;
    return forward({ severity, msgid: 'audit', data: { bron: 'govchat-admin', soort: 'wijzigingslogboek', ...entry } });
  }
  function alert(item) {
    return forward({ severity: SEVERITY[item.severity] ?? 6, msgid: 'melding', data: { bron: 'govchat-admin', soort: 'melding', tijd: item.at, niveau: item.severity, signaal: item.rule, titel: item.title, tekst: item.text } });
  }
  function status() {
    return { configured: target.configured, enabled: enabled(), protocol: target.protocol || '', target: target.configured ? `${target.host}:${target.port}` : '', problem: target.problem || '', connected: target.protocol === 'udp' ? null : Boolean(stream), queued: queue.length, ...stats };
  }
  function close() { try { udp?.close(); } catch { /* al dicht */ } stream?.end(); }
  return { audit, alert, forward, status, close };
}

module.exports = { FACILITY, SEVERITY, parseTarget, format, createSiem };
