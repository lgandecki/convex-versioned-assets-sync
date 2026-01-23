#!/usr/bin/env bun
/**
 * Convex Versioned Assets Sync CLI
 *
 * A cross-platform tool that syncs Convex assets to a local folder in real-time.
 * Creates real files that work perfectly with CLI tools (grep, cat, etc).
 *
 * Commands:
 *   (no command)  - Run the sync daemon directly
 *   install       - Install as a background daemon (macOS launchd)
 *   uninstall     - Remove the background daemon
 *   list          - List installed daemons
 */

const args = process.argv.slice(2);
const command = args[0];

// Check if this is an install/list/uninstall command
if (command === "install" || command === "uninstall" || command === "list") {
  // Delegate to install.ts
  import("./install").then(({ main }) => main());
} else if (command === "run") {
  // Explicit run command starts the daemon
  runDaemon();
} else if (command === "--help" || command === "-h" || !command) {
  // Show help
  showHelp();
} else {
  console.error(`Unknown command: ${command}`);
  console.error('Run "convex-versioned-assets-sync --help" for usage');
  process.exit(1);
}

function showHelp() {
  console.log(`
convex-versioned-assets-sync - Real-time asset sync for Convex

COMMANDS:
  install [--name <name>]      Install as background daemon (uses folder name by default)
  uninstall --name <name>      Remove the background daemon
  list                         List installed daemons
  run [options]                Run sync in foreground (for testing)

RUN OPTIONS:
  -d, --sync-dir <path>        Directory to sync to (default: ./versioned-assets)
  -c, --concurrency <n>        Parallel downloads (default: 20)
  --reset                      Force full re-sync from scratch
  -v, --verbose                Verbose logging

CONFIGURATION:
  Set in .env or .env.local:
    CONVEX_URL=https://your-deployment.convex.cloud
    CONVEX_ADMIN_KEY=your-admin-key

EXAMPLES:
  convex-versioned-assets-sync install          # Install daemon for current folder
  convex-versioned-assets-sync list             # Show installed daemons
  convex-versioned-assets-sync run              # Run in foreground
  convex-versioned-assets-sync run --reset      # Re-sync everything
`);
}

async function runDaemon() {
  const { loadConfig } = await import("./config");
  const { SyncDaemon } = await import("./sync");

  console.log("═════════════════════════════════════════════════");
  console.log("  convex-versioned-assets-sync");
  console.log("  Real-time asset sync to local folder");
  console.log("═════════════════════════════════════════════════");
  console.log();

  // Load configuration
  const config = loadConfig();

  console.log(`🔗 Convex URL: ${config.convexUrl}`);
  console.log(`🔑 Admin key: ${config.adminKey ? "[configured]" : "[not set]"}`);
  console.log(`📁 Sync dir: ${config.syncDir}`);
  console.log(`⚡ Concurrency: ${config.concurrency}`);

  if (config.reset) {
    console.log("🔄 Reset mode - will do full re-sync");
  }

  console.log();

  // Create and start daemon
  const daemon = new SyncDaemon(config);

  // Handle graceful shutdown
  process.on("SIGINT", () => {
    console.log("\n🛑 Shutting down...");
    daemon.stop();
    process.exit(0);
  });

  process.on("SIGTERM", () => {
    daemon.stop();
    process.exit(0);
  });

  // Start
  daemon.start().catch((err) => {
    console.error("❌ Fatal error:", err);
    process.exit(1);
  });
}
