import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, it } from "vitest";

import { spawnOptionsFor } from "../../src/vendors/opendesign/login";

it.skipIf(process.platform !== "win32")("Windows npm vela shim 在真实进程边界可执行", () => {
  const directory = mkdtempSync(join(tmpdir(), "dsh-vela-shim-"));
  try {
    const cmd = join(directory, "vela.cmd");
    const shellScript = join(directory, "vela");
    writeFileSync(cmd, "@echo OK\r\n");
    writeFileSync(shellScript, "#!/bin/sh\necho OK\n");

    for (const file of [cmd, shellScript]) {
      const { command, options } = spawnOptionsFor(file, "win32");
      const result = spawnSync(command, ["whoami"], options as Parameters<typeof spawnSync>[2]);
      expect(result.error, `${file} 应能启动`).toBeUndefined();
      expect(result.status, `${file} 应正常退出`).toBe(0);
      expect(result.stdout.toString("utf8")).toContain("OK");
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
