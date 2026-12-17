"use strict";
// Een minimale SMTP-server voor tests: accepteert alles en bewaart de berichten.
// Biedt geen STARTTLS; de client moet daarom GOVCHAT_SMTP_ALLOW_PLAIN=true hebben.
const net = require("node:net");

async function startFakeSmtp() {
  const messages = [];
  const server = net.createServer((socket) => {
    let buffer = "", data = null, current = { from: "", to: [] };
    const reply = (line) => socket.write(line + "\r\n");
    reply("220 test ESMTP");
    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      let index;
      while ((index = buffer.indexOf("\r\n")) >= 0) {
        const line = buffer.slice(0, index); buffer = buffer.slice(index + 2);
        if (data !== null) {
          if (line === ".") { messages.push({ ...current, data: data.join("\r\n") }); data = null; current = { from: "", to: [] }; reply("250 ok"); }
          else data.push(line);
          continue;
        }
        const command = line.slice(0, 4).toUpperCase();
        if (command === "EHLO" || command === "HELO") reply("250-test\r\n250 8BITMIME");
        else if (command === "MAIL") { current.from = line; reply("250 ok"); }
        else if (command === "RCPT") { current.to.push(line); reply("250 ok"); }
        else if (command === "DATA") { data = []; reply("354 go"); }
        else if (command === "QUIT") { reply("221 bye"); socket.end(); }
        else reply("502 nee");
      }
    });
    socket.on("error", () => {});
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { port: server.address().port, messages, close: () => new Promise((resolve) => server.close(resolve)) };
}

module.exports = { startFakeSmtp };
