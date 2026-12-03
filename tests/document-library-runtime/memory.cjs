"use strict";
const fs = require("node:fs"), assert = require("node:assert/strict");
const expected = Number(process.argv[2]);
const group = fs.readFileSync("/proc/self/cgroup", "utf8").split("\n").find(line => line.split(":")[1]?.split(",").includes("memory"))?.split(":")[2];
const choices = [
  ["/sys/fs/cgroup/memory.peak", "/sys/fs/cgroup/memory.max"],
  ["/sys/fs/cgroup/memory/memory.max_usage_in_bytes", "/sys/fs/cgroup/memory/memory.limit_in_bytes"],
  ...(group ? [["/sys/fs/cgroup/memory" + group + "/memory.max_usage_in_bytes", "/sys/fs/cgroup/memory" + group + "/memory.limit_in_bytes"]] : []),
];
const selected = choices.find(([peak, limit]) => fs.existsSync(peak) && fs.existsSync(limit) && Number(fs.readFileSync(limit, "utf8")) === expected);
assert.ok(selected, "No current-container cgroup peak/limit pair matching the configured memory limit");
const peak = Number(fs.readFileSync(selected[0], "utf8")); assert.ok(peak > 0 && peak <= expected);
console.log("CGROUP_MEMORY_PEAK gateway bytes=" + peak + " limit=" + expected);
