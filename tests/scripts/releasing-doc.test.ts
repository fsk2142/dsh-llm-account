/**
 * 发布文档的**安全回归测试**（第六轮复审 V55-02）。
 *
 * ## 为什么需要它
 *
 * v1.5.1 把「全量暂存」改成白名单暂存、v1.5.4 把「推送全部标签」改成只推目标
 * tag。但 `docs/RELEASING.md` 的**手工发版**章节一直在教那两个旧做法 ——
 *
 * 而那一章正是给「脚本不可用时」用的。也就是说：真出问题时，用户会去看文档、
 * 然后**用回我刚封堵的做法**。
 *
 * 这不是靠记性维持的：这里把「文档里不许出现哪些命令」变成断言。
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/** 仓库根目录（本文件在 `tests/scripts/` 下）。 */
const root = join(import.meta.dirname, "..", "..");

/**
 * 读文档。
 * @param relative - 相对仓库根的路径。
 * @returns 文本。
 */
function doc(relative: string): string {
  return readFileSync(join(root, relative), "utf8");
}

describe("发版脚本的门禁与仓库卫生", () => {
  const release = doc("scripts/release.mjs");

  it("发版前检查末尾换行，且必须早于写版本号", () => {
    const checkAt = release.indexOf('run(["node", "scripts/check-final-newline.mjs"]');
    const writeAt = release.indexOf('run(["node", "scripts/next-version.mjs", "--write"])');
    expect(checkAt).toBeGreaterThanOrEqual(0);
    expect(writeAt).toBeGreaterThanOrEqual(0);
    expect(checkAt).toBeLessThan(writeAt);
  });

  it("发版前跑 TypeScript 类型检查", () => {
    expect(release).toMatch(/tsc\s+--noEmit/u);
  });

  it("根目录没有 PowerShell 重定向残留 $null", () => {
    expect(existsSync(join(root, "$null"))).toBe(false);
  });
});

describe("docs/RELEASING.md 不教危险操作（V55-02）", () => {
  /** 手工发版章节（存在时才有意义）。 */
  const releasing = doc("docs/RELEASING.md");

  it("**没有「全量暂存」的命令字面量**", () => {
    // 允许在「为什么不能这么做」的说明里出现词，但不允许出现可复制的命令。
    expect(releasing, "文档不该出现全量暂存命令（会带上工作树里所有非忽略文件）").not.toMatch(/git\s+add\s+-A\b/u);
  });

  it("**没有「推送全部标签」的命令字面量**", () => {
    // `git push --tags` / `git push origin main --tags` 都会把无关标签推上去。
    expect(releasing, "文档不该出现推送全部标签的命令").not.toMatch(/git\s+push[^\n]*--tags\b/u);
  });

  it("手工流程给的是**白名单暂存**与**只推目标 tag**", () => {
    expect(releasing, "应有显式路径的 git add --").toMatch(/git\s+add\s+--\s+package\.json/u);
    expect(releasing, "应只推目标 tag").toMatch(/git\s+push\s+--atomic\s+origin\s+main\s+refs\/tags\//u);
  });

  it("补建 Release 的示例用 `--release-only`", () => {
    expect(releasing, "补建必须带 --release-only（否则会走完整发版）").toMatch(/--release-only\s+v/u);
  });
});

describe("docs/HANDOVER-2.0.0.md 不教绕过发布防护的操作", () => {
  const handover = doc("docs/HANDOVER-2.0.0.md");

  it("不出现全量暂存与分两次推送", () => {
    expect(handover).not.toMatch(/git\s+add\s+-A\b/u);
    expect(handover).not.toMatch(/git\s+push\s+origin\s+main\s*\n\s*git\s+push\s+origin\s+refs\/tags\//u);
  });

  it("发布与本地安装都指向现行安全入口", () => {
    expect(handover).toContain("docs/RELEASING.md");
    expect(handover).toContain("plugin_manager");
    expect(handover).not.toContain("Rename-Item -LiteralPath $target");
  });
});

describe("README 的配置字段与 schema 一致", () => {
  /** README 文本。 */
  const readme = doc("README.md");

  it("文档提到的自动重试字段都是现行 schema 里的", () => {
    /**
     * 旧字段（`autoContinueOnError` / `autoContinueOnTruncate`）只允许出现在
     * **迁移章节**里，不能作为推荐配置项出现。
     *
     * 判定方式：找到旧字段所在的表格/段落，看它附近有没有「旧」「迁移」「已废弃」
     * 这类标记 —— 单看那一行不够（表格行的文字往往只有「并入 xxx」）。
     */
    const lines = readme.split("\n");
    const legacyFields = ["autoContinueOnError", "autoContinueOnTruncate"];
    for (const field of legacyFields) {
      const index = lines.findIndex((line) => line.includes(`\`${field}\``));
      expect(index, `README 提到了 ${field}`).toBeGreaterThanOrEqual(0);
      // 往上找 3 行、往下找 1 行，够覆盖「### 迁移」标题 + 表头。
      const context = lines.slice(Math.max(0, index - 3), index + 2).join("\n");
      expect(
        /旧|迁移|已废弃|并入/u.test(context),
        `README 把 ${field} 当成现行配置了 —— 它是 v1.4.0 之前的旧字段，只该出现在迁移说明里`,
      ).toBe(true);
    }
  });

  it("现行字段都在", () => {
    for (const field of ["autoContinue", "autoContinueMaxAttempts", "autoContinueIntervalMs"]) {
      expect(readme, `README 应说明 ${field}`).toContain(field);
    }
  });
});

describe("docs/client.md 的额度读取超时契约", () => {
  const client = doc("docs/client.md");
  const timeoutRow = client.split("\n").find((line) => line.startsWith("| 经常获取不到账户信息"));

  it("单账号读取 30s 超时后 abort，且不自动重试", () => {
    expect(timeoutRow, "结论表应保留额度读取超时这一行").toBeDefined();
    expect(timeoutRow).toContain("30s");
    expect(timeoutRow).toMatch(/abort/iu);
    expect(timeoutRow).toContain("不自动重试");
    expect(timeoutRow).not.toContain("重试一次");
  });
});
