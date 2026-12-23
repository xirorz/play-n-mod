import { afterEach, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { preview, copyProgress } from "../server/save-transfer.js";

const slot = path.join("user", "title", "SARC0001~abcd", "v1");
const settings = path.join("user", "title", "SettingsProfileSettings~abcd");
let root: string;
function fixture() {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "pnm-test-"));
  const a = path.join(root, "a");
  const b = path.join(root, "b");
  for (const dir of [a, b]) {
    fs.mkdirSync(path.join(dir, slot), { recursive: true });
    fs.writeFileSync(path.join(dir, slot, "manifest"), dir);
    fs.writeFileSync(path.join(dir, settings), dir);
  }
  return { a, b, token: preview(a, b)!.token };
}
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
});
const read = (dir: string) => fs.readFileSync(path.join(dir, slot, "manifest"), "utf8");

it("copies only story slots and keeps a full backup even for newer destinations", () => {
  const { a, b, token } = fixture();
  fs.utimesSync(path.join(b, slot, "manifest"), 2e9, 2e9);
  expect(preview(a, b)!.existing).toBeGreaterThan(preview(a, b)!.updated);
  const backup = copyProgress(a, b, token);
  expect(read(backup!)).toBe(b);
  expect(read(a)).toBe(a);
  expect(read(b)).toBe(a);
  expect(fs.readFileSync(path.join(b, settings), "utf8")).toBe(b);
  expect(preview(a, b)).toBeUndefined();
});

it("leaves the destination alone on stale confirmation", () => {
  const { a, b, token } = fixture();
  fs.writeFileSync(path.join(b, slot, "manifest"), "new");
  expect(() => copyProgress(a, b, token)).toThrow(/changed/);
  expect(read(b)).toBe("new");
});

it("skips shared paths, unidentified profiles and mismatched accounts", () => {
  const { a, b } = fixture();
  expect(preview(a, a)).toBeUndefined();
  fs.renameSync(path.join(b, "user"), path.join(b, "other"));
  expect(preview(a, b)).toBeUndefined();
  fs.rmSync(path.join(a, slot, ".."), { recursive: true });
  expect(preview(a, b)).toBeUndefined();
});

it("can seed an empty destination", () => {
  const { a, b } = fixture();
  fs.rmSync(b, { recursive: true });
  expect(copyProgress(a, b, preview(a, b)!.token)).toBeNull();
  expect(read(b)).toBe(a);
});

it("rolls back when the final rename fails", () => {
  const { a, b, token } = fixture();
  const rename = fs.renameSync;
  vi.spyOn(fs, "renameSync").mockImplementationOnce(rename).mockImplementationOnce(() => {
    throw new Error("locked");
  });
  expect(() => copyProgress(a, b, token)).toThrow("locked");
  expect(read(b)).toBe(b);
  expect(read(a)).toBe(a);
});
