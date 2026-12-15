import { execFile, spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { prepareRuntime, runtimeVersions } from "./bootstrap.js";
import { decodeWsl, parseDistributions } from "./paths.js";
const run = promisify(execFile);
function wslExecutable() {
  if (process.platform !== "win32") throw new Error("\u8BF7\u5728\u8FD0\u884C\u4E8E Windows \u7684 DSH \u5BBF\u4E3B\u4E0A\u4F7F\u7528\u6B64\u63D2\u4EF6\u3002");
  return join(process.env.SystemRoot ?? "C:\\Windows", "System32", "wsl.exe");
}
async function listDistributions(signal, executable = wslExecutable()) {
  try {
    const { stdout } = await run(executable, ["--list", "--verbose"], {
      encoding: "buffer",
      windowsHide: true,
      timeout: 15e3,
      signal
    });
    return parseDistributions(decodeWsl(stdout));
  } catch (error) {
    signal.throwIfAborted();
    throw new Error("\u65E0\u6CD5\u5217\u51FA WSL 2 \u53D1\u884C\u7248\uFF0C\u8BF7\u5728 Windows \u8FD0\u884C wsl.exe -l -v \u68C0\u67E5\u5B89\u88C5\u3002", { cause: error });
  }
}
function launchArgs(distro, script, size, ...params) {
  return [
    "--distribution",
    distro,
    "--cd",
    "~",
    "--exec",
    "/bin/sh",
    "-c",
    'script=$1; shift; exec /bin/bash -lc "$script" dsh-wsl-bridge "$@" 3>&1 4<&0 >&2 </dev/null',
    "dsh-wsl-bridge",
    script,
    String(size),
    ...params
  ];
}
function runSetup(executable, distro, script, signal) {
  return (params, input) => new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const args = launchArgs(distro, script, 0, ...runtimeVersions, ...params);
    const child = execFile(
      executable,
      args,
      { signal, windowsHide: true, timeout: 45e3, encoding: "buffer" },
      (error, stdout, stderr) => {
        if (signal.aborted) return reject(signal.reason);
        if (error) {
          const detail = decodeWsl(stderr).trim().slice(-1024) || "\u8BF7\u68C0\u67E5\u53D1\u884C\u7248\u80FD\u5426\u542F\u52A8 Bash \u53CA\u4E3B\u76EE\u5F55\u662F\u5426\u53EF\u5199\u3002";
          return reject(new Error(`WSL (${distro}) \u51C6\u5907\u5931\u8D25\u3002
${detail}`, { cause: error }));
        }
        resolve(decodeWsl(stdout));
      }
    );
    child.stdin?.on("error", () => {
    }).end(input);
  });
}
function wslTransport(distro, executable = wslExecutable(), status = () => {
}) {
  return {
    async open({ signal, killGraceMs }) {
      const [daemon, script] = await Promise.all([
        readFile(fileURLToPath(import.meta.resolve("@deepseek-ai/dsh-exec-host/daemon.js")), { signal }),
        readFile(fileURLToPath(new URL("./launch.sh", import.meta.url)), { encoding: "utf8", signal })
      ]);
      const launch = script.replaceAll("\r\n", "\n");
      let warning;
      try {
        warning = await prepareRuntime(runSetup(executable, distro, launch, signal), signal, (progress) => status({ progress }));
      } finally {
        status({ warning });
      }
      signal.throwIfAborted();
      const child = spawn(executable, launchArgs(distro, launch, daemon.length, ...runtimeVersions, "serve"), {
        windowsHide: true,
        stdio: "pipe"
      });
      let diagnostic = "";
      child.stderr.on("data", (chunk) => {
        diagnostic = (diagnostic + decodeWsl(chunk)).slice(-4096);
      });
      let failure;
      let timer;
      const ended = new Promise((resolve) => {
        child.once("error", (error) => {
          failure = error;
        });
        child.stdin.on("error", (error) => {
          failure ??= error;
        });
        child.once("close", (code, reason) => {
          clearTimeout(timer);
          resolve(new Error(`WSL (${distro}) \u542F\u52A8\u6216\u8FDE\u63A5\u5931\u8D25 (${reason ?? code}) ${diagnostic.trim() || failure?.message || ""}`));
        });
      });
      function close() {
        if (timer || child.exitCode !== null || child.signalCode !== null) return;
        child.stdin.end();
        timer = setTimeout(() => child.kill(), killGraceMs + 2e3);
        timer.unref();
      }
      child.stdin.write(daemon);
      return {
        input: child.stdout,
        output: child.stdin,
        security: { kind: "authenticated-transport" },
        ended,
        close
      };
    }
  };
}
export {
  launchArgs,
  listDistributions,
  runSetup,
  wslExecutable,
  wslTransport
};
