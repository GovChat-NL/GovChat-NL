"use strict";

// Schrijft een kleine MMDB-database (IPv4) voor tests van de plaatsdatabase.
// Alleen wat de tests nodig hebben: maps, tekst, getallen. Geen echte gegevens.
// Formaat: https://maxmind.github.io/MaxMind-DB/

function uint(value) {
  const bytes = [];
  let rest = BigInt(value);
  while (rest > 0n) { bytes.unshift(Number(rest & 0xffn)); rest >>= 8n; }
  return Buffer.from(bytes);
}

function control(type, size) {
  if (size >= 29) throw new Error("te groot voor deze eenvoudige schrijver");
  if (type <= 7) return Buffer.from([(type << 5) | size]);
  return Buffer.from([size, type - 7]);
}

function encode(value) {
  if (typeof value === "string") { const body = Buffer.from(value, "utf8"); return Buffer.concat([control(2, body.length), body]); }
  if (typeof value === "number" && !Number.isInteger(value)) { const body = Buffer.alloc(8); body.writeDoubleBE(value); return Buffer.concat([control(3, 8), body]); }
  if (typeof value === "number") { const body = uint(value); return Buffer.concat([control(value < 65536 ? 5 : 6, body.length), body]); }
  if (typeof value === "bigint") { const body = uint(value); return Buffer.concat([control(9, body.length), body]); }
  if (Array.isArray(value)) return Buffer.concat([control(11, value.length), ...value.map(encode)]);
  if (value && typeof value === "object") {
    const entries = Object.entries(value);
    return Buffer.concat([control(7, entries.length), ...entries.flatMap(([key, item]) => [encode(key), encode(item)])]);
  }
  throw new Error(`kan ${typeof value} niet schrijven`);
}

function bitsOf(cidr) {
  const [address, prefix] = cidr.split("/");
  const value = address.split(".").reduce((sum, part) => (sum << 8n) | BigInt(Number(part)), 0n);
  const bits = [];
  for (let i = 0; i < Number(prefix); i++) bits.push(Number((value >> BigInt(31 - i)) & 1n));
  return bits;
}

/** networks: [{ cidr: "198.51.100.0/24", record: { city: {...}, ... } }] */
function writeMmdb(networks, { type = "GeoLite2-City", built = 1_766_000_000 } = {}) {
  const root = { children: [null, null] };
  const nodes = [root];
  const records = [];
  for (const network of networks) {
    let node = root;
    const bits = bitsOf(network.cidr);
    bits.forEach((bit, index) => {
      if (index === bits.length - 1) { node.children[bit] = { data: records.length }; return; }
      if (!node.children[bit] || node.children[bit].data !== undefined) {
        const next = { children: [null, null] };
        nodes.push(next);
        node.children[bit] = next;
      }
      node = node.children[bit];
    });
    records.push(network.record);
  }
  const nodeIndex = new Map(nodes.map((node, index) => [node, index]));
  const encoded = records.map(encode);
  const offsets = [];
  let offset = 0;
  for (const item of encoded) { offsets.push(offset); offset += item.length; }
  const nodeCount = nodes.length;
  const tree = Buffer.alloc(nodeCount * 6);
  nodes.forEach((node, index) => {
    node.children.forEach((child, side) => {
      let value = nodeCount; // leeg
      if (child && child.data !== undefined) value = nodeCount + 16 + offsets[child.data];
      else if (child) value = nodeIndex.get(child);
      tree.writeUIntBE(value, index * 6 + side * 3, 3);
    });
  });
  const metadata = encode({
    node_count: nodeCount, record_size: 24, ip_version: 4, database_type: type,
    languages: ["en"], binary_format_major_version: 2, binary_format_minor_version: 0,
    build_epoch: BigInt(built), description: { en: "Testdatabase" },
  });
  return Buffer.concat([tree, Buffer.alloc(16), ...encoded, Buffer.from([0xab, 0xcd, 0xef]), Buffer.from("MaxMind.com"), metadata]);
}

module.exports = { writeMmdb };
