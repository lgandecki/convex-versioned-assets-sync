#!/usr/bin/env bun
/**
 * Install/uninstall launchd agent for auto-start on macOS
 *
 * The daemon reads config from .env files, so we just need to set
 * WorkingDirectory to the project root.
 *
 * Supports multiple projects with unique daemon names:
 *   bun run install-daemon --name odyssey
 *   bun run install-daemon --name bookgenius
 */

import { existsSync, mkdirSync, writeFileSync, unlinkSync, readFileSync, readdirSync } from "fs";
import { homedir } from "os";
import { join, resolve } from "path";
import { loadConfig } from "./config";

const LABEL_PREFIX = "com.convex-versioned-assets.sync";
const PLIST_DIR = join(homedir(), "Library/LaunchAgents");
const LOG_BASE_DIR = join(homedir(), "Library/Logs/ConvexSync");

function getLabel(name: string): string {
  return `${LABEL_PREFIX}.${name}`;
}

function getPlistPath(name: string): string {
  return join(PLIST_DIR, `${getLabel(name)}.plist`);
}

function getLogDir(name: string): string {
  return join(LOG_BASE_DIR, name);
}

function getPlist(name: string, bunPath: string, scriptPath: string, workingDir: string): string {
  const label = getLabel(name);
  const logDir = getLogDir(name);
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>${label}</string>
    <key>ProgramArguments</key>
    <array>
        <string>${bunPath}</string>
        <string>${scriptPath}</string>
    </array>
    <key>WorkingDirectory</key>
    <string>${workingDir}</string>
    <key>RunAtLoad</key>
    <true/>
    <key>KeepAlive</key>
    <true/>
    <key>StandardOutPath</key>
    <string>${logDir}/stdout.log</string>
    <key>StandardErrorPath</key>
    <string>${logDir}/stderr.log</string>
</dict>
</plist>`;
}

function findProjectRoot(): string {
  let dir = process.cwd();
  for (let i = 0; i < 10; i++) {
    if (existsSync(join(dir, ".env")) || existsSync(join(dir, "package.json"))) {
      return dir;
    }
    const parent = resolve(dir, "..");
    if (parent === dir) break;
    dir = parent;
  }
  return process.cwd();
}

/** Get default project name from folder name */
function getDefaultName(): string {
  const projectRoot = findProjectRoot();
  const folderName = projectRoot.split("/").pop() || "project";
  // Sanitize: lowercase, replace spaces/underscores with hyphens, remove invalid chars
  return folderName
    .toLowerCase()
    .replace(/[_\s]+/g, "-")
    .replace(/[^a-z0-9-]/g, "")
    .replace(/^-+|-+$/g, "") || "project";
}

function parseArgs(): { command: string; name?: string } {
  const args = process.argv.slice(2);

  // Parse --name flag
  let name: string | undefined;
  const nameIdx = args.findIndex(a => a === "--name" || a === "-n");
  if (nameIdx !== -1 && args[nameIdx + 1]) {
    name = args[nameIdx + 1];
  }

  // Determine command
  if (args.includes("--help") || args.includes("-h")) {
    return { command: "help", name };
  }
  if (args.includes("uninstall") || args.includes("--uninstall")) {
    return { command: "uninstall", name };
  }
  if (args.includes("list") || args.includes("--list")) {
    return { command: "list", name };
  }

  // For install, default name to folder name
  if (!name) {
    name = getDefaultName();
  }

  return { command: "install", name };
}

function validateName(name: string | undefined, command: string): name is string {
  if (!name) {
    console.error(`❌ --name is required for ${command}`);
    console.error("   Example: bun run install-daemon --name myproject");
    process.exit(1);
  }

  // Validate name format (alphanumeric + hyphens)
  if (!/^[a-zA-Z][a-zA-Z0-9-]*$/.test(name)) {
    console.error("❌ Invalid project name");
    console.error("   Name must start with a letter and contain only letters, numbers, and hyphens");
    process.exit(1);
  }

  return true;
}

function showHelp() {
  console.log(`
convex-versioned-assets-sync - Install as a background daemon

USAGE:
  convex-versioned-assets-sync install [--name <project>]  Install daemon (defaults to folder name)
  convex-versioned-assets-sync uninstall --name <project>  Uninstall daemon
  convex-versioned-assets-sync list                        List installed daemons

OPTIONS:
  --name, -n <project>   Project name (optional for install, required for uninstall)
                         Defaults to current folder name for install

EXAMPLES:
  # Install using folder name as project name
  cd /path/to/myproject
  convex-versioned-assets-sync install

  # Install with explicit name
  convex-versioned-assets-sync install --name custom-name

  # List all installed daemons
  convex-versioned-assets-sync list

  # Uninstall a specific daemon
  convex-versioned-assets-sync uninstall --name myproject

REQUIREMENTS:
  - Bun runtime (https://bun.sh)
  - convex-versioned-assets component set up in your Convex project
  - CONVEX_URL and CONVEX_ADMIN_KEY in your .env or .env.local file
`);
}

function listDaemons() {
  // Find all convex-sync plists
  if (!existsSync(PLIST_DIR)) {
    console.log("No daemons installed");
    return;
  }

  const files = readdirSync(PLIST_DIR);
  // Match both old format (pro.lgandecki.convex-sync.plist) and new format (pro.lgandecki.convex-sync.name.plist)
  const syncPlists = files.filter(f => f.startsWith(LABEL_PREFIX) && f.endsWith(".plist"));

  if (syncPlists.length === 0) {
    console.log("No convex-versioned-assets-sync daemons installed");
    return;
  }

  console.log("Installed convex-versioned-assets-sync daemons:\n");

  for (const plist of syncPlists) {
    // Extract project name from plist filename
    const label = plist.replace(".plist", "");
    // Handle both old format (no suffix) and new format (with suffix)
    const name = label === LABEL_PREFIX ? "(legacy)" : label.replace(`${LABEL_PREFIX}.`, "");

    // Check if running
    const result = Bun.spawnSync(["launchctl", "list", label]);
    const isRunning = result.exitCode === 0;

    // Try to read working directory from plist
    const plistPath = join(PLIST_DIR, plist);
    const plistContent = readFileSync(plistPath, "utf-8");
    const workDirMatch = plistContent.match(/<key>WorkingDirectory<\/key>\s*<string>([^<]+)<\/string>/);
    const workDir = workDirMatch ? workDirMatch[1] : "unknown";

    const status = isRunning ? "✅ running" : "⏹️  stopped";
    const logPath = name === "(legacy)"
      ? "~/Library/Logs/ConvexSync/"
      : `~/Library/Logs/ConvexSync/${name}/`;

    console.log(`  ${name}`);
    console.log(`    Status: ${status}`);
    console.log(`    Project: ${workDir}`);
    console.log(`    Logs: tail -f ${logPath}stdout.log`);
    if (name !== "(legacy)") {
      console.log(`    Stop: launchctl unload ~/Library/LaunchAgents/${label}.plist`);
      console.log(`    Start: launchctl load ~/Library/LaunchAgents/${label}.plist`);
      console.log(`    Uninstall: convex-versioned-assets-sync uninstall --name ${name}`);
    }
    console.log();
  }
}

function install(name: string) {
  const projectRoot = findProjectRoot();
  const plistPath = getPlistPath(name);
  const logDir = getLogDir(name);
  const label = getLabel(name);

  // Check if already installed
  if (existsSync(plistPath)) {
    console.error(`❌ Daemon '${name}' is already installed`);
    console.error(`   To reinstall, first run: convex-versioned-assets-sync uninstall --name ${name}`);
    process.exit(1);
  }

  // Validate config by loading it (will exit with error if invalid)
  const config = loadConfig();

  if (!config.adminKey) {
    console.error("❌ CONVEX_ADMIN_KEY not found in environment");
    console.error("   Set it in .env or .env.local file");
    process.exit(1);
  }

  // Determine binary path
  const scriptDir = import.meta.dir;
  const cliScript = join(scriptDir, "cli.ts");
  const bunPath = process.execPath;

  console.log(`🏷️  Daemon name: ${name}`);
  console.log(`📁 Project root: ${projectRoot}`);
  console.log(`📦 Using: ${bunPath} ${cliScript}`);

  // Create directories
  mkdirSync(PLIST_DIR, { recursive: true });
  mkdirSync(logDir, { recursive: true });

  // Write plist
  const plist = getPlist(name, bunPath, cliScript, projectRoot);
  writeFileSync(plistPath, plist);
  console.log(`✅ Created ${plistPath}`);

  // Load the agent
  const result = Bun.spawnSync(["launchctl", "load", plistPath]);
  if (result.exitCode === 0) {
    console.log("✅ Daemon installed and started!");
    console.log();
    console.log("View logs:");
    console.log(`  tail -f ~/Library/Logs/ConvexSync/${name}/stdout.log`);
    console.log();
    console.log("Control:");
    console.log(`  launchctl unload ~/Library/LaunchAgents/${label}.plist  # Stop`);
    console.log(`  launchctl load ~/Library/LaunchAgents/${label}.plist    # Start`);
  } else {
    console.error("❌ Failed to load daemon");
    console.error(new TextDecoder().decode(result.stderr));
  }
}

function uninstall(name: string) {
  const plistPath = getPlistPath(name);

  if (!existsSync(plistPath)) {
    console.log(`Daemon '${name}' not installed`);
    return;
  }

  // Unload the agent
  Bun.spawnSync(["launchctl", "unload", plistPath]);

  // Remove plist
  unlinkSync(plistPath);
  console.log(`✅ Daemon '${name}' uninstalled`);
}

// Main entry point
export function main() {
  const { command, name } = parseArgs();

  if (command === "help") {
    showHelp();
  } else if (command === "list") {
    listDaemons();
  } else if (command === "install") {
    if (validateName(name, "install")) {
      install(name);
    }
  } else if (command === "uninstall") {
    if (validateName(name, "uninstall")) {
      uninstall(name);
    }
  }
}

// Run if invoked directly (not imported)
if (import.meta.main) {
  main();
}
