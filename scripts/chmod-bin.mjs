import { chmodSync, existsSync } from "node:fs";
import { resolve } from "node:path";

const binPath = resolve("dist/cli.js");
if (existsSync(binPath)) {
  try {
    chmodSync(binPath, 0o755);
  } catch {
    // Windows filesystems ignore POSIX mode bits.
  }
}
