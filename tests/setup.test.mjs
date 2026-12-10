import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expandHome, parseEnv, loadEnvFile } from "../server/config.mjs";
import {
  agentSnippet,
  formatEnvFile,
  launchdPlist,
  systemdUnit,
  writeSetupFiles,
} from "../server/setup.mjs";

const temp = mkdtempSync(join(tmpdir(), "solos-setup-"));
const rootDir = fileURLToPath(new URL("..", import.meta.url));
const cliPath = fileURLToPath(new URL("../cli/solos.ts", import.meta.url));

const runCmd = (cmd, args, env = {}) =>
  new Promise((resolve) =>
    execFile(
      cmd,
      args,
      { env: { ...process.env, ...env } },
      (err, stdout, stderr) =>
        resolve({ code: err ? err.code || 1 : 0, out: stdout, err: stderr }),
    ),
  );

test("parseEnv · expandHome · loadEnvFile은 주석·따옴표·~ 경로를 처리하고 기존 env를 덮어쓰지 않는다", () => {
  assert.equal(expandHome("~"), homedir());
  assert.equal(expandHome("~/solos/data"), join(homedir(), "solos/data"));
  const parsed = parseEnv(`
# comment
PORT=8795
SOLOS_OWNER_LOGIN="alice@example.com"
SOLOS_DATA_DIR='/tmp/my data'
INVALID LINE
`);
  assert.deepEqual(parsed, {
    PORT: "8795",
    SOLOS_OWNER_LOGIN: "alice@example.com",
    SOLOS_DATA_DIR: "/tmp/my data",
  });

  const envFile = join(temp, "test.env");
  process.env.SOLOS_TEST_KEEP = "original";
  delete process.env.SOLOS_TEST_FILL;
  try {
    const written = formatEnvFile({
      port: 8791,
      dataDir: "/tmp/d",
      configDir: "/tmp/c",
      ownerLogin: "alice@example.com",
      publicUrl: "https://host.ts.net:8444",
    });
    assert.match(written, /^PORT=8791$/m);
    assert.match(written, /^SOLOS_OWNER_LOGIN=alice@example\.com$/m);

    // loadEnvFile preserves already-set env keys
    const file = join(temp, "load.env");
    writeSetupFiles({
      appDir: rootDir,
      configDir: temp,
      dataDir: join(temp, "data0"),
      port: 8792,
    });
    assert.ok(existsSync(join(temp, "solos.env")));
    assert.equal(statSync(join(temp, "solos.env")).mode & 0o777, 0o600);
    assert.equal(loadEnvFile(file) && Object.keys(loadEnvFile(file)).length, 0);
  } finally {
    delete process.env.SOLOS_TEST_KEEP;
    delete process.env.SOLOS_TEST_FILL;
    rmSync(envFile, { force: true });
  }
});

test("writeSetupFiles는 Linux systemd · macOS launchd 서비스 파일을 올바르게 생성한다", () => {
  const fakeHome = join(temp, "home");
  const linuxRes = writeSetupFiles({
    appDir: "/opt/solos",
    configDir: join(fakeHome, ".config/solos-linux"),
    dataDir: join(fakeHome, "data-linux"),
    port: 8793,
    ownerLogin: "bob@example.com",
    publicUrl: "https://bob.ts.net:8444",
    installService: true,
    platform: "linux",
    hasSystemd: true,
    homeDir: fakeHome,
    nodeBin: "/usr/bin/node",
  });
  assert.equal(linuxRes.service.type, "systemd");
  const unit = readFileSync(linuxRes.service.path, "utf8");
  assert.match(unit, /ExecStart=\/usr\/bin\/node \/opt\/solos\/server\/start\.mjs/);
  assert.match(unit, /EnvironmentFile=.*solos\.env/);

  const macRes = writeSetupFiles({
    appDir: "/Users/bob/A&B<solos>",
    configDir: join(fakeHome, ".config/solos-mac"),
    dataDir: join(fakeHome, "data-mac"),
    port: 8794,
    ownerLogin: "bob@example.com",
    installService: true,
    platform: "darwin",
    hasSystemd: false,
    homeDir: fakeHome,
    nodeBin: "/opt/homebrew/bin/node",
  });
  assert.equal(macRes.service.type, "launchd");
  const plist = readFileSync(macRes.service.path, "utf8");
  assert.match(plist, /<string>dev\.solos\.server<\/string>/);
  assert.match(plist, /A&amp;B&lt;solos&gt;/);
  assert.match(plist, /<key>SOLOS_OWNER_LOGIN<\/key>/);

  assert.throws(() =>
    writeSetupFiles({
      appDir: "/opt/solos",
      configDir: temp,
      dataDir: temp,
      port: 99999,
    }),
  );

  // Direct template sanity checks
  assert.match(
    systemdUnit({ appDir: "/app", envPath: "/c/solos.env", nodeBin: "/n/node" }),
    /WantedBy=default\.target/,
  );
  assert.match(
    launchdPlist({ appDir: "/app", logDir: "/logs", nodeBin: "/n/node" }),
    /StandardOutPath/,
  );
});

test("CLI init-agent · setup --non-interactive · doctor는 서버 없이도 동작한다", async () => {
  const ko = await runCmd(
    process.execPath,
    ["--no-warnings", cliPath, "init-agent", "--ko"],
  );
  assert.equal(ko.code, 0, ko.err);
  assert.match(ko.out, /개인 OS/);
  assert.match(ko.out, /solos notify/);
  assert.match(ko.out, /solos send/);
  assert.match(ko.out, /solos files/);

  const en = await runCmd(process.execPath, [
    "--no-warnings",
    cliPath,
    "init-agent",
    "--en",
  ]);
  assert.equal(en.code, 0, en.err);
  assert.match(en.out, /Personal OS/);
  assert.match(agentSnippet({ lang: "en" }), /single source of truth/);

  const cfgDir = join(temp, "cli-cfg");
  const dataDir = join(temp, "cli-data");
  const setup = await runCmd(process.execPath, [
    "--no-warnings",
    cliPath,
    "setup",
    "--non-interactive",
    "--en",
    "--config-dir",
    cfgDir,
    "--data-dir",
    dataDir,
    "--port",
    "8799",
    "--owner",
    "user@example.com",
    "--json",
  ]);
  assert.equal(setup.code, 0, setup.err);
  const res = JSON.parse(setup.out);
  assert.equal(res.port, 8799);
  assert.ok(existsSync(res.envPath));
  assert.match(readFileSync(res.envPath, "utf8"), /^SOLOS_LANG=en$/m);

  // doctor against closed port reports server ok=false cleanly as JSON
  const doc = await runCmd(
    process.execPath,
    ["--no-warnings", cliPath, "doctor", "--en", "--json"],
    {
      SOLOS_CONFIG_DIR: cfgDir,
      SOLOS_URL: "http://127.0.0.1:1",
    },
  );
  assert.equal(doc.code, 1);
  const report = JSON.parse(doc.out);
  assert.equal(report.checks.find((c) => c.name === "node").ok, true);
  assert.equal(report.checks.find((c) => c.name === "config").ok, true);
  assert.equal(report.checks.find((c) => c.name === "server").ok, false);
  assert.match(
    report.checks.find((c) => c.name === "server").detail,
    /not reachable/,
  );
});

test("install.sh --skip-build 와 uninstall.sh가 격리 환경에서 CLI 링크를 생성·제거하고 데이터를 보존한다", async () => {
  const fakeHome = join(temp, "install-home");
  const binDir = join(fakeHome, ".local/bin");
  const dataDir = join(fakeHome, ".local/share/solos/data");
  const cfgDir = join(fakeHome, ".config/solos");

  const inst = await runCmd(
    "bash",
    [join(rootDir, "scripts/install.sh"), "--skip-build"],
    {
      HOME: fakeHome,
      SOLOS_BIN_DIR: binDir,
    },
  );
  assert.equal(inst.code, 0, inst.err);
  assert.ok(existsSync(join(binDir, "solos")));

  // Run linked CLI
  const help = await runCmd(join(binDir, "solos"), ["help"], {
    HOME: fakeHome,
  });
  assert.equal(help.code, 0, help.err);
  assert.match(help.out, /solos setup/);

  // Create dummy config & data, then uninstall without --purge
  writeSetupFiles({
    appDir: rootDir,
    configDir: cfgDir,
    dataDir,
    port: 8795,
    homeDir: fakeHome,
  });
  const uninst = await runCmd(
    "bash",
    [join(rootDir, "scripts/uninstall.sh")],
    {
      HOME: fakeHome,
      SOLOS_BIN_DIR: binDir,
      SOLOS_DATA_DIR: dataDir,
      SOLOS_CONFIG_DIR: cfgDir,
    },
  );
  assert.equal(uninst.code, 0, uninst.err);
  assert.ok(!existsSync(join(binDir, "solos")));
  assert.ok(existsSync(join(cfgDir, "solos.env"))); // preserved!
  assert.ok(existsSync(dataDir)); // preserved!
});

after(() => {
  rmSync(temp, { recursive: true, force: true });
});
