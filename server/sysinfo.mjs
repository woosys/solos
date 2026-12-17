// 호스트 상태 한 줄(디스크·메모리·GPU). 로컬 호스트에서만 읽는다.
// 못 읽은 항목은 null. 결과는 30초 기억한다.
import { execFile } from "node:child_process";
import { readFile, statfs } from "node:fs/promises";
import { freemem, totalmem } from "node:os";

const GB = 1024 ** 3; // df -h·free -h와 같은 기준
const r1 = (n) => Math.round(n * 10) / 10;

// `/` 파티션. 사용률은 df와 같은 계산(used / (used + 일반 사용자가 쓸 수 있는 여유), 올림).
async function disk() {
  const s = await statfs("/");
  const used = (s.blocks - s.bfree) * s.bsize,
    free = s.bavail * s.bsize;
  if (!(used + free > 0)) return null;
  return {
    usedPct: Math.ceil((used / (used + free)) * 100),
    freeGb: r1(free / GB),
    totalGb: r1((s.blocks * s.bsize) / GB),
  };
}

// 쓰는 메모리: Linux는 /proc/meminfo(MemTotal - MemAvailable), 그 외(macOS 등)는 os.totalmem/freemem.
async function mem() {
  try {
    const t = await readFile("/proc/meminfo", "utf8");
    const kb = (k) =>
      Number(t.match(new RegExp(`^${k}:\\s+(\\d+) kB`, "m"))?.[1]);
    const total = kb("MemTotal"),
      avail = kb("MemAvailable");
    if (total > 0 && Number.isFinite(avail)) {
      const used = total - avail;
      return {
        usedGb: r1((used * 1024) / GB),
        totalGb: r1((total * 1024) / GB),
        usedPct: Math.round((used / total) * 100),
      };
    }
  } catch {}
  const total = totalmem();
  const free = freemem();
  if (!(total > 0)) return null;
  const used = Math.max(0, total - free);
  return {
    usedGb: r1(used / GB),
    totalGb: r1(total / GB),
    usedPct: Math.round((used / total) * 100),
  };
}

// 첫 번째 GPU. nvidia-smi가 없거나 1초 안에 답하지 않으면 null.
function gpu() {
  return new Promise((resolve) => {
    execFile(
      process.env.SOLOS_NVIDIA_SMI || "nvidia-smi",
      [
        "--query-gpu=name,utilization.gpu,memory.used,memory.total",
        "--format=csv,noheader,nounits",
      ],
      { timeout: 1000, killSignal: "SIGKILL", maxBuffer: 1 << 16 },
      (err, stdout) => {
        if (err) return resolve(null);
        const [name, util, used, total] = String(stdout)
          .split("\n")[0]
          .split(",")
          .map((x) => x.trim());
        const num = (x) => (/^\d+(\.\d+)?$/.test(x || "") ? Number(x) : null);
        if (!name) return resolve(null);
        const mib = (x) => (num(x) == null ? null : r1(num(x) / 1024));
        resolve({
          name,
          utilPct: num(util),
          memUsedGb: mib(used),
          memTotalGb: mib(total),
        });
      },
    );
  });
}

const safe = (f) =>
  Promise.resolve()
    .then(f)
    .catch(() => null);
let cache = null;
// GET /api/term/system. 절대 실패하지 않는다.
export function systemStatus() {
  if (cache && Date.now() - cache.at < 30000) return cache.p;
  const p = Promise.all([safe(disk), safe(mem), safe(gpu)]).then(
    ([disk, mem, gpu]) => ({ disk, mem, gpu, at: new Date().toISOString() }),
  );
  cache = { at: Date.now(), p };
  return p;
}
// 테스트용: 30초 기억을 지운다.
export const resetSystemCache = () => {
  cache = null;
};
