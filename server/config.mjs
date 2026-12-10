import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

export const APP_NAME = "solos";
export const DEFAULT_PORT = 8790;

export const expandHome = (p) => {
  if (typeof p !== "string") return "";
  const s = p.trim();
  if (s === "~") return homedir();
  if (s.startsWith("~/") || s.startsWith("~\\")) return join(homedir(), s.slice(2));
  return s;
};

export const configDir = () =>
  process.env.SOLOS_CONFIG_DIR
    ? resolve(expandHome(process.env.SOLOS_CONFIG_DIR))
    : join(homedir(), ".config", "solos");
export const envFile = () => join(configDir(), "solos.env");
export const port = () => Number(process.env.PORT || DEFAULT_PORT);
export const resolveDataDir = () =>
  resolve(expandHome(process.env.SOLOS_DATA_DIR || "data"));
export const applicationsDir = () =>
  process.env.SOLOS_APPLICATIONS_DIR?.trim()
    ? resolve(expandHome(process.env.SOLOS_APPLICATIONS_DIR))
    : "";
export const gcalCalendarId = () =>
  process.env.SOLOS_GCAL_CALENDAR_ID?.trim() || "primary";
export const gcalLabel = () => process.env.SOLOS_GCAL_LABEL?.trim() || "";

// KEY=VALUE 형식의 환경 파일을 파싱한다. 따옴표와 # 주석을 지원한다.
export function parseEnv(text) {
  const out = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    let val = line.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    )
      val = val.slice(1, -1);
    out[key] = val;
  }
  return out;
}

// 환경 파일에서 아직 process.env에 없는 키만 채운다.
export function loadEnvFile(file = envFile()) {
  if (!existsSync(file)) return {};
  const parsed = parseEnv(readFileSync(file, "utf8"));
  for (const [k, v] of Object.entries(parsed)) {
    if (process.env[k] === undefined) process.env[k] = v;
  }
  return parsed;
}
