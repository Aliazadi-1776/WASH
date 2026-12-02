import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";
import { createCliRenderer,NativeSession } from "@opentui/core";
import { EngineClient, asError } from "./ipc/client.js";
import { WashApp, palette } from "./app.js";

import {UpdateService} from "./update/service.js";
import {installation,appRoot} from "./update/installation.js";
import {readFile} from "node:fs/promises";
import {join} from "node:path";

async function start(): Promise<void> {
  const { values, positionals } = parseArgs({ options: {
    port: { type: "string", short: "p" }, user: { type: "string", short: "l" },
    identity: { type: "string", short: "i" }, config: { type: "string", short: "F" }, layout: {type:"string"},
  }, allowPositionals: true });
  if (positionals.length > 1) throw new Error("Usage: wash-ssh [options] [SSH alias or user@host]");
  if (values.port && (!/^\d+$/u.test(values.port) || Number(values.port) < 1 || Number(values.port) > 65535)) {
    throw new Error("SSH port must be between 1 and 65535.");
  }
  if (values.layout && !["single","right","down","grid"].includes(values.layout)) throw new Error("Layout must be single, right, down or grid.");
  const connectionDefaults = {
    ...(values.port ? { port: Number(values.port) } : {}),
    ...(values.user ? { user: values.user } : {}),
    ...(values.identity ? { identity: values.identity } : {}),
    ...(values.config ? { config: values.config } : {}),
  };
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error("WASH needs an interactive terminal. Run wash-ssh from your terminal.");
  const engineName = process.platform === "win32" ? "wash-engine.exe" : "wash-engine";
  const enginePaths = ["lib", "target/debug", "target/release"].map(directory =>
    fileURLToPath(new URL(`../../../${directory}/${engineName}`, import.meta.url)));
  const enginePath = process.env.WASH_ENGINE ?? enginePaths.find(existsSync);
  if (!enginePath) throw new Error("WASH engine is missing. Run npm run build from the source directory.");
  const client = new EngineClient(enginePath);
  let renderer: Awaited<ReturnType<typeof createCliRenderer>>;
  let native:NativeSession|undefined;
  try {
    await client.hello();
    native=new NativeSession(process.stdout);
    renderer = await createCliRenderer({
      nativeSession:native,
      exitOnCtrlC: false, exitSignals: [], useMouse: true, targetFps: 60, maxFps: 60,
      consoleMode: "disabled", openConsoleOnError: false, backgroundColor: palette.ink,
    });
  } catch (error) { native?.dispose();await client.shutdown(); throw error; }
  let closing: Promise<void> | undefined;
  const quit = (): void => { void shutdown(); };
  const {version}=JSON.parse(await readFile(join(appRoot,"package.json"),"utf8"));
  const updates=new UpdateService(version,await installation());
  let app: WashApp;
  try { app = new WashApp(renderer, client, quit, connectionDefaults,undefined,native,updates); }
  catch (error) {
    await client.shutdown();
    renderer.destroy();
    await renderer.closed;
    throw error;
  }
  function shutdown(error?: unknown): Promise<void> {
    closing ??= (async () => {
      try { await app.dispose(); }
      catch { /* Engine failure must not prevent terminal restoration. */ }
      finally {
        await client.shutdown();
        renderer.destroy();
        await renderer.closed;
      }
      if (error) { process.stderr.write(`wash: ${asError(error).message}\n`); process.exitCode = 1; }
    })();
    return closing;
  }
  for (const signal of ["SIGTERM", "SIGHUP", "SIGINT"] as const) process.on(signal, quit);
  process.on("uncaughtException", (error) => { void shutdown(error); });
  process.on("unhandledRejection", (error) => { void shutdown(error); });
  renderer.on("error", (event: { error: Error }) => { void shutdown(event.error); });
  renderer.on("destroy", () => { if (!closing) void shutdown(); });
  await app.initialize();
  void updates.start();
  const target = positionals[0];
  if (target) {
    await app.connect({ target, ...connectionDefaults });
    if(values.layout==="grid")await app.gridLayout();
    else if(values.layout==="right"||values.layout==="down")await app.split(values.layout==="right"?"vertical":"horizontal");
  }

}

await start().catch((error: unknown) => {
  process.stderr.write(`wash: ${asError(error).message}\n`);
  process.exitCode = 1;
});
