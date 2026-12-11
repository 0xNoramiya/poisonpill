/**
 * Process and memory hygiene for long lab runs.
 *
 * On 11 Dec 2026 the CoinGecko MCP's Deno workers leaked (one per `execute` call) until the OOM
 * killer took down the whole WSL VM, twice. The cause is fixed in quarantine/src/upstream.ts.
 * These checks keep any future leak from getting that far: orphaned workers are killed between
 * runs, and no run starts while the machine is short of memory.
 */
import fs from "node:fs";

const WORKER_MARK = "coingecko-mcp/code-tool-worker";
const SERVER_MARK = "coingecko-mcp";

interface Proc {
  pid: number;
  ppid: number;
  cmd: string;
}

function processes(): Proc[] {
  const out: Proc[] = [];
  for (const d of fs.readdirSync("/proc")) {
    if (!/^\d+$/.test(d)) continue;
    try {
      const cmd = fs.readFileSync(`/proc/${d}/cmdline`, "utf8").replace(/\0/g, " ");
      const stat = fs.readFileSync(`/proc/${d}/stat`, "utf8");
      // Field 4 is the parent pid; the command name in field 2 may contain spaces, so parse after ")".
      const ppid = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]);
      out.push({ pid: Number(d), ppid, cmd });
    } catch {
      // The process exited while we read it.
    }
  }
  return out;
}

/**
 * Kill CoinGecko MCP Deno workers whose MCP server is gone. A worker that still has a
 * coingecko-mcp server among its ancestors belongs to a run in progress and is left alone.
 */
export function sweepOrphanWorkers(): number {
  if (process.platform !== "linux") return 0;
  const ps = processes();
  const byPid = new Map(ps.map((p) => [p.pid, p]));
  let killed = 0;
  for (const p of ps) {
    if (!p.cmd.includes(WORKER_MARK)) continue;
    let owned = false;
    for (let a = byPid.get(p.ppid); a && a.pid > 1; a = byPid.get(a.ppid)) {
      if (a.cmd.includes(SERVER_MARK) && !a.cmd.includes(WORKER_MARK)) {
        owned = true;
        break;
      }
    }
    if (owned) continue;
    try {
      process.kill(p.pid, "SIGKILL");
      killed++;
    } catch {
      // ESRCH: it exited between the scan and the kill.
    }
  }
  return killed;
}

/** MemAvailable in MiB, or Infinity where /proc/meminfo does not exist. */
export function availableMiB(): number {
  try {
    const m = /MemAvailable:\s+(\d+) kB/.exec(fs.readFileSync("/proc/meminfo", "utf8"));
    return m ? Number(m[1]) / 1024 : Infinity;
  } catch {
    return Infinity;
  }
}

/**
 * Wait until at least `minMiB` is available, sweeping orphans first. Throws after `maxWaitMs`
 * so a matrix stops cleanly instead of pushing the machine into the OOM killer.
 */
export async function waitForMemory(minMiB: number, maxWaitMs = 5 * 60_000): Promise<void> {
  const start = Date.now();
  let warned = false;
  for (;;) {
    if (availableMiB() >= minMiB) return;
    const killed = sweepOrphanWorkers();
    if (availableMiB() >= minMiB) return;
    if (!warned) {
      console.log(`waiting: ${Math.round(availableMiB())} MiB available, need ${minMiB} (killed ${killed} orphaned workers)`);
      warned = true;
    }
    if (Date.now() - start > maxWaitMs) throw new Error(`Only ${Math.round(availableMiB())} MiB available after ${maxWaitMs / 1000}s; stopping before the machine runs out.`);
    await new Promise((r) => setTimeout(r, 10_000));
  }
}
