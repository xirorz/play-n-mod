import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import type { ResolvedLayerInfo, ViceDockPaths } from "@vicedock/core";

const slot = /^SARC\d+~[a-f0-9]+$/i;

// Limit detection to existing title directories. Never infer a path from a shell command.
export function saveRoot(paths: ViceDockPaths, layer: ResolvedLayerInfo) {
  const root = path.dirname(layer.modsDir);
  const candidates: string[] = [];
  if (layer.profile.id === "larpcity") candidates.push(paths.saveDir);
  if (layer.modsDir && path.basename(layer.modsDir).toLowerCase() === "mods") {
    candidates.push(path.join(root, "data", "7952987A"));
    if (path.basename(root).toLowerCase() === layer.profile.id) {
      candidates.push(path.join(root + "-data", "data", "7952987A"));
    }
  }
  const found = new Set(candidates.filter(p => fs.existsSync(p) && fs.lstatSync(p).isDirectory())
    .map(p => fs.realpathSync(p)));
  if (found.size === 1) return path.join([...found][0], "saves");
}

function snapshot(dir: string) {
  const all = createHash("sha256");
  const progress = createHash("sha256");
  let updated = 0;
  const slots: string[] = [];
  function walk(rel: string, inSlot: boolean) {
    const file = path.join(dir, rel);
    const stat = fs.lstatSync(file);
    if (stat.isSymbolicLink() || (!stat.isDirectory() && !stat.isFile()))
      throw new Error("Linked or special save entries cannot be transferred.");
    const record = JSON.stringify([rel, stat.isDirectory() ? null :
      createHash("sha256").update(fs.readFileSync(file)).digest("hex")]);
    all.update(record);
    if (inSlot) {
      progress.update(record);
      if (stat.isFile()) updated = Math.max(updated, stat.mtimeMs);
    }
    if (stat.isDirectory()) {
      for (const name of fs.readdirSync(file).sort()) {
        const child = path.join(rel, name);
        const isSlot = child.split(path.sep).length === 3 && slot.test(name);
        if (isSlot) slots.push(child);
        walk(child, inSlot || isSlot);
      }
    }
  }
  if (fs.existsSync(dir)) walk("", false);
  return { slots, updated, hash: all.digest("hex"), progress: progress.digest("hex") };
}

export function preview(source: string, destination: string) {
  if (source === destination) return;
  const src = snapshot(source);
  const dst = snapshot(destination);
  if (!src.updated || src.progress === dst.progress) return;
  const profile = path.dirname(src.slots[0]);
  if (src.slots.some(s => path.dirname(s) !== profile)) return;
  if (fs.existsSync(destination)) {
    const users = fs.readdirSync(destination);
    if (users.some(user => user !== path.dirname(profile))) return;
    if (users.length && fs.readdirSync(path.join(destination, users[0]))
        .some(id => id !== path.basename(profile))) return;
  }
  for (const item of src.slots) {
    const folder = path.join(source, item);
    if (!fs.statSync(folder).isDirectory()) return;
    const versions = fs.readdirSync(folder);
    if (!versions.length || versions.some(v => !/^v\d+$/.test(v) ||
      !fs.statSync(path.join(folder, v, "manifest")).isFile())) return;
  }
  const fingerprint = JSON.stringify([source, destination, src.hash, dst.hash]);
  return { source, destination, updated: src.updated, existing: dst.updated,
    count: src.slots.length, token: createHash("sha256").update(fingerprint).digest("hex") };
}

export function copyProgress(source: string, destination: string, token: string) {
  const check = () => {
    if (process.platform === "linux") {
      for (const dir of [source, destination]) {
        const lock = path.resolve(dir, "../../..", "launcher.lock");
        if (fs.existsSync(lock) && spawnSync("flock", ["-n", lock, "true"]).status !== 0)
          throw new Error("Could not confirm the launcher is closed. Close the game and try again.");
      }
    }
    if (preview(source, destination)?.token !== token)
      throw new Error("Save files changed. Switch layers again to review them.");
  };
  check();
  const parent = path.dirname(destination);
  const temp = fs.mkdtempSync(path.join(parent, "save-backup-"));
  const staged = path.join(temp, "saves");
  const previous = path.join(temp, "previous");
  let backedUp = false;
  try {
    const src = snapshot(source);
    const dst = snapshot(destination);
    const copy = (a: string, b: string) => fs.cpSync(a, b, { recursive: true, preserveTimestamps: true });
    if (fs.existsSync(destination)) copy(destination, staged);
    for (const item of dst.slots) fs.rmSync(path.join(staged, item), { recursive: true });
    for (const item of src.slots) copy(path.join(source, item), path.join(staged, item));
    if (snapshot(staged).progress !== src.progress) throw new Error("Save verification failed.");
    check();
    if (fs.existsSync(destination)) {
      fs.renameSync(destination, previous);
      backedUp = true;
    }
    try {
      fs.renameSync(staged, destination);
    } catch (err) {
      if (backedUp) fs.renameSync(previous, destination);
      throw err;
    }
    return backedUp ? previous : null;
  } finally {
    if (!fs.existsSync(previous)) fs.rmSync(temp, { recursive: true, force: true });
  }
}
