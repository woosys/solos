import { loadEnvFile } from "./config.mjs";

// db.mjs가 SOLOS_DATA_DIR·SOLOS_AREAS를 읽기 전에 solos.env를 먼저 불러온다.
loadEnvFile();
const { startServer } = await import("./index.mjs");
startServer();
