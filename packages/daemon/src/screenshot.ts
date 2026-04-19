import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, statSync } from "node:fs";
import { homedir, platform } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { Monitor, ScreenshotResult } from "@mcp-tg/shared";

const OUT_DIR = join(homedir(), ".mcp-tg", "screenshots");
type Platform = "linux" | "darwin" | "win32";

export function captureScreenshot(monitorId?: string): ScreenshotResult {
  mkdirSync(OUT_DIR, { recursive: true });
  const out = join(OUT_DIR, `${randomUUID()}.png`);
  const plat = currentPlatform();

  if (plat === "linux") captureLinux(out, monitorId);
  else if (plat === "darwin") captureDarwin(out, monitorId);
  else if (plat === "win32") captureWindows(out, monitorId);

  const size = statSync(out).size;
  return { path: out, size_bytes: size, platform: plat };
}

export function listMonitors(): Monitor[] {
  const plat = currentPlatform();
  const raw =
    plat === "linux" ? listLinux()
    : plat === "darwin" ? listDarwin()
    : plat === "win32" ? listWindows()
    : [];
  return raw.map(({ id, name, width, height, primary }) => ({ id, name, width, height, primary }));
}

function currentPlatform(): Platform {
  const p = platform();
  if (p === "linux" || p === "darwin" || p === "win32") return p;
  throw new Error(`unsupported platform: ${p}`);
}

function hasCmd(cmd: string): boolean {
  return spawnSync("sh", ["-c", `command -v ${cmd}`], { stdio: "ignore" }).status === 0;
}

function runOk(cmd: string, args: string[]): boolean {
  return spawnSync(cmd, args, { stdio: "ignore" }).status === 0;
}

// ─── Linux ───────────────────────────────────────────────────────────────────

function isWayland(): boolean {
  return !!process.env.WAYLAND_DISPLAY;
}

function captureLinux(out: string, monitorId?: string): void {
  if (isWayland()) {
    if (hasCmd("grim")) {
      const args = monitorId ? ["-o", monitorId, out] : [out];
      if (runOk("grim", args)) return;
      throw new Error(`grim failed${monitorId ? ` for output "${monitorId}"` : ""}`);
    }
    if (!monitorId && hasCmd("gnome-screenshot")) {
      if (runOk("gnome-screenshot", ["-f", out])) return;
    }
    throw new Error("no screenshot tool for Wayland; install grim");
  }
  // X11
  if (monitorId) {
    const mons = listLinuxX11();
    const m = mons.find((x) => x.id === monitorId);
    if (!m) throw new Error(`unknown monitor "${monitorId}"`);
    const geom = `${m.width}x${m.height}+${m.x}+${m.y}`;
    if (hasCmd("maim")) {
      if (runOk("maim", ["-g", geom, out])) return;
    }
    if (hasCmd("import")) {
      if (runOk("import", ["-window", "root", "-crop", geom, out])) return;
    }
    throw new Error(`no X11 region-capable tool; install maim or imagemagick`);
  }
  const chain: Array<[string, string[]]> = [
    ["scrot", ["-z", out]],
    ["gnome-screenshot", ["-f", out]],
    ["maim", [out]],
    ["import", ["-window", "root", out]],
  ];
  for (const [cmd, args] of chain) {
    if (hasCmd(cmd) && runOk(cmd, args)) return;
  }
  throw new Error("no screenshot tool available for X11");
}

function listLinux(): Monitor[] {
  if (isWayland()) return listLinuxWayland();
  return listLinuxX11();
}

interface LinuxMonitor extends Monitor {
  x: number;
  y: number;
}

function listLinuxWayland(): LinuxMonitor[] {
  if (hasCmd("hyprctl")) {
    const r = spawnSync("hyprctl", ["monitors", "-j"], { encoding: "utf8" });
    if (r.status === 0) {
      const arr = JSON.parse(r.stdout) as Array<{
        name: string;
        description?: string;
        width: number;
        height: number;
        x: number;
        y: number;
        focused?: boolean;
      }>;
      return arr.map((m) => ({
        id: m.name,
        name: m.description || m.name,
        width: m.width,
        height: m.height,
        x: m.x,
        y: m.y,
        primary: !!m.focused,
      }));
    }
  }
  if (hasCmd("wlr-randr")) {
    const r = spawnSync("wlr-randr", ["--json"], { encoding: "utf8" });
    if (r.status === 0) {
      const arr = JSON.parse(r.stdout) as Array<{
        name: string;
        make?: string;
        model?: string;
        position?: { x: number; y: number };
        current_mode?: { width: number; height: number };
      }>;
      return arr.map((m) => ({
        id: m.name,
        name: [m.make, m.model].filter(Boolean).join(" ") || m.name,
        width: m.current_mode?.width ?? 0,
        height: m.current_mode?.height ?? 0,
        x: m.position?.x ?? 0,
        y: m.position?.y ?? 0,
        primary: false,
      }));
    }
  }
  return [];
}

function listLinuxX11(): LinuxMonitor[] {
  if (!hasCmd("xrandr")) return [];
  const r = spawnSync("xrandr", ["--query"], { encoding: "utf8" });
  if (r.status !== 0) return [];
  const out: LinuxMonitor[] = [];
  const re = /^(\S+) connected( primary)? (\d+)x(\d+)\+(\d+)\+(\d+)/gm;
  for (const m of r.stdout.matchAll(re)) {
    out.push({
      id: m[1]!,
      name: m[1]!,
      width: Number(m[3]),
      height: Number(m[4]),
      x: Number(m[5]),
      y: Number(m[6]),
      primary: !!m[2],
    });
  }
  return out;
}

// ─── macOS ───────────────────────────────────────────────────────────────────

function captureDarwin(out: string, monitorId?: string): void {
  const args = ["-x"];
  if (monitorId) args.push("-D", monitorId);
  args.push(out);
  execFileSync("screencapture", args, { stdio: "ignore" });
}

function listDarwin(): Monitor[] {
  const r = spawnSync("system_profiler", ["SPDisplaysDataType", "-json"], { encoding: "utf8" });
  if (r.status !== 0) return [];
  const data = JSON.parse(r.stdout) as {
    SPDisplaysDataType?: Array<{
      spdisplays_ndrvs?: Array<{
        _name?: string;
        _spdisplays_resolution?: string;
        spdisplays_main?: string;
      }>;
    }>;
  };
  const out: Monitor[] = [];
  let idx = 1;
  for (const gpu of data.SPDisplaysDataType ?? []) {
    for (const d of gpu.spdisplays_ndrvs ?? []) {
      const res = d._spdisplays_resolution ?? "";
      const rm = res.match(/(\d+)\s*x\s*(\d+)/);
      out.push({
        id: String(idx),
        name: d._name ?? `Display ${idx}`,
        width: rm ? Number(rm[1]) : 0,
        height: rm ? Number(rm[2]) : 0,
        primary: d.spdisplays_main === "spdisplays_yes",
      });
      idx++;
    }
  }
  return out;
}

// ─── Windows ─────────────────────────────────────────────────────────────────

function captureWindows(out: string, monitorId?: string): void {
  const escOut = out.replace(/'/g, "''");
  const script = monitorId
    ? `
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$target = [System.Windows.Forms.Screen]::AllScreens | Where-Object { $_.DeviceName -eq '${monitorId.replace(/'/g, "''")}' }
if (-not $target) { throw "monitor '${monitorId}' not found" }
$b = $target.Bounds
$bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($b.Left, $b.Top, 0, 0, $bmp.Size)
$bmp.Save('${escOut}', [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose(); $bmp.Dispose()
`
    : `
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$s = [System.Windows.Forms.Screen]::AllScreens
$l = ($s | ForEach-Object { $_.Bounds.Left } | Measure-Object -Minimum).Minimum
$t = ($s | ForEach-Object { $_.Bounds.Top } | Measure-Object -Minimum).Minimum
$r = ($s | ForEach-Object { $_.Bounds.Right } | Measure-Object -Maximum).Maximum
$b = ($s | ForEach-Object { $_.Bounds.Bottom } | Measure-Object -Maximum).Maximum
$bmp = New-Object System.Drawing.Bitmap ($r - $l), ($b - $t)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($l, $t, 0, 0, $bmp.Size)
$bmp.Save('${escOut}', [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose(); $bmp.Dispose()
`;
  const r = spawnSync(
    "powershell",
    ["-NoProfile", "-NonInteractive", "-Command", script.trim()],
    { stdio: "ignore" },
  );
  if (r.status !== 0) throw new Error("powershell screenshot failed");
}

function listWindows(): Monitor[] {
  const script = `
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.Screen]::AllScreens | ForEach-Object {
  [pscustomobject]@{
    id = $_.DeviceName
    name = $_.DeviceName
    width = $_.Bounds.Width
    height = $_.Bounds.Height
    primary = $_.Primary
  }
} | ConvertTo-Json -Compress
`.trim();
  const r = spawnSync(
    "powershell",
    ["-NoProfile", "-NonInteractive", "-Command", script],
    { encoding: "utf8" },
  );
  if (r.status !== 0) return [];
  const raw = r.stdout.trim();
  if (!raw) return [];
  const parsed = JSON.parse(raw);
  const arr = Array.isArray(parsed) ? parsed : [parsed];
  return arr.map((m: { id: string; name: string; width: number; height: number; primary: boolean }) => ({
    id: m.id,
    name: m.name,
    width: m.width,
    height: m.height,
    primary: m.primary,
  }));
}
