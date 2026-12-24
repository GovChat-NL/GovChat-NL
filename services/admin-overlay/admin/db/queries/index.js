"use strict";

const fs = require("node:fs");
const path = require("node:path");

// Each model owns one .sql file. Named queries can include literal SQL fragments from that file with {{fragmentName}}. 
class QueryModel {
  constructor(group) {
    const source = fs.readFileSync(path.join(__dirname, group + ".sql"), "utf8");
    const [preamble, ...sections] = source.split(/^-- (name|fragment): (\w+)[ \t]*\r?$/m);
    if (preamble.trim() || !sections.length) throw new Error(`Invalid query file: ${group}.sql`);

    const fragments = new Map();
    const queries = new Map();
    for (let i = 0; i < sections.length; i += 3) {
      const [kind, name, body] = sections.slice(i, i + 3);
      if (!body.trim() || queries.has(name) || fragments.has(name)) {
        throw new Error(`Empty or duplicate definition in ${group}.sql: ${name}`);
      }
      (kind === "fragment" ? fragments : queries).set(name, body.trim());
    }

    for (const [name, query] of queries) {
      this[name] = query.replace(/\{\{(\w+)\}\}/g, (_, key) => {
        if (!fragments.has(key)) throw new Error(`Unknown fragment in ${group}.${name}: ${key}`);
        return fragments.get(key);
      });
    }
  }
}

module.exports = {
  cases: new QueryModel("cases"),
  citations: new QueryModel("citations"),
  documents: new QueryModel("documents"),
  feedback: new QueryModel("feedback"),
  instruments: new QueryModel("instruments"),
  migrations: new QueryModel("migrations"),
  templates: new QueryModel("templates"),
  transactions: new QueryModel("transactions"),
};
