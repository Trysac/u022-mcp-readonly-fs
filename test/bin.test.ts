import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Builds the package and runs the compiled CLI as a separate process, the way `bin` installs it.
const root = fileURLToPath(new URL("..", import.meta.url));
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
  bin?: Record<string, string>;
};
const bin = join(root, pkg.bin?.["mcp-readonly-fs"] ?? "missing-bin-field");
let dir = "";

beforeAll(() => {
  const tsc = join(root, "node_modules", "typescript", "bin", "tsc");
  const built = spawnSync(process.execPath, [tsc, "-p", "tsconfig.build.json"], {
    cwd: root,
    encoding: "utf8",
  });
  expect(built.status, built.stdout).toBe(0);
  dir = mkdtempSync(join(tmpdir(), "bin-test-"));
}, 120_000);

afterAll(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

interface Result {
  status: number | null;
  stdout: string;
  stderr: string;
}

function cli(args: string[], input = ""): Promise<Result> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [bin, ...args], { cwd: dir, timeout: 20_000 });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
    });
    child.on("error", reject);
    child.on("close", (status) => {
      resolve({ status, stdout, stderr });
    });
    child.stdin.end(input);
  });
}

// Speaks MCP over the process stdin: the server must wait for input, answer, stay up and then
// exit cleanly when stdin closes.
function session(args: string[]): Promise<Result & { alive: boolean }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [bin, ...args], { cwd: dir, timeout: 20_000 });
    let stdout = "";
    let stderr = "";
    let alive = false;
    let answered = false;
    const send = (message: object): void => {
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
    };
    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
    });
    child.stdout.on("data", (chunk) => {
      stdout += String(chunk);
      if (!answered && stdout.includes('"id":2')) {
        answered = true;
        setTimeout(() => {
          alive = child.exitCode === null;
          child.stdin.end();
        }, 300);
      }
    });
    child.on("error", reject);
    child.on("close", (status) => {
      resolve({ status, stdout, stderr, alive });
    });
    setTimeout(() => {
      send({
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: { name: "bin-test", version: "1" },
        },
      });
      send({ method: "notifications/initialized" });
      send({ id: 2, method: "tools/list" });
    }, 300);
  });
}

describe("compiled CLI", () => {
  it("is installed by the bin field and starts with a shebang", () => {
    expect(existsSync(bin)).toBe(true);
    expect(readFileSync(bin, "utf8").startsWith("#!/usr/bin/env node\n")).toBe(true);
  });

  it("serves tools/list over stdin and exits 0 when stdin closes", async () => {
    const r = await session(["--root", "."]);
    expect(r.alive, r.stderr).toBe(true);
    expect(r.stdout).toContain('"tools"');
    expect(r.status, r.stderr).toBe(0);
  });

  it("exits 2 without --root", async () => {
    const r = await cli([]);
    expect(r.status, r.stderr).toBe(2);
    expect(r.stderr).toContain("at least one --root is required");
  });
});
