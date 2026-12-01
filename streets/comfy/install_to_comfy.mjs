#!/usr/bin/env node
/**
 * Symlinks `streets/comfy` into a local ComfyUI installation's `custom_nodes/`
 * directory as `blender_works_town`, and copies starter workflows into
 * `<ComfyUI>/user/default/workflows/` so they appear in ComfyUI's Workflows sidebar.
 *
 * Usage:
 *   npm run comfy:link -- /path/to/ComfyUI
 *   COMFYUI_PATH=/path/to/ComfyUI npm run comfy:link
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const COMFY_PACK_DIR = path.dirname(__filename);
const EXT_BUNDLE = path.join(COMFY_PACK_DIR, 'dist', 'town-extension.js');
const WORKFLOWS_SRC_DIR = path.join(COMFY_PACK_DIR, 'workflows');

const argPath = process.argv.slice(2).find((a) => !a.startsWith('-'));
const home = os.homedir();

const candidates = [
  argPath ? path.resolve(argPath) : null,
  process.env.COMFYUI_PATH ? path.resolve(process.env.COMFYUI_PATH) : null,
  path.join(home, 'repos', 'others', 'ComfyUI'),
  path.join(home, 'ComfyUI'),
  path.join(home, 'repos', 'ComfyUI'),
  '/Applications/ComfyUI.app/Contents/Resources/ComfyUI',
].filter(Boolean);

function resolveCustomNodesDir(inputPath) {
  if (!fs.existsSync(inputPath)) return null;
  if (path.basename(inputPath) === 'custom_nodes' && fs.statSync(inputPath).isDirectory()) {
    return inputPath;
  }
  const sub = path.join(inputPath, 'custom_nodes');
  if (fs.existsSync(sub) && fs.statSync(sub).isDirectory()) {
    return sub;
  }
  return null;
}

let customNodesDir = null;
for (const c of candidates) {
  const found = resolveCustomNodesDir(c);
  if (found) {
    customNodesDir = found;
    break;
  }
}

if (!customNodesDir) {
  console.error('[comfy:link] Could not auto-locate ComfyUI/custom_nodes.');
  console.error('Pass your ComfyUI directory explicitly:');
  console.error('  npm run comfy:link -- /path/to/ComfyUI');
  process.exit(1);
}

if (!fs.existsSync(EXT_BUNDLE)) {
  console.warn('[comfy:link] Warning: dist/town-extension.js not found yet. Run `npm run comfy:build` first.');
}

const linkPath = path.join(customNodesDir, 'blender_works_town');
try {
  const stat = fs.lstatSync(linkPath);
  if (stat.isSymbolicLink()) {
    fs.unlinkSync(linkPath);
  } else {
    console.error(`[comfy:link] Refusing to overwrite non-symlink directory: ${linkPath}`);
    process.exit(1);
  }
} catch {
  // Does not exist yet
}

fs.symlinkSync(COMFY_PACK_DIR, linkPath, 'dir');
console.log(`[comfy:link] Linked custom node pack:\n  ${linkPath} -> ${COMFY_PACK_DIR}`);

// Also stage starter workflow JSONs into <ComfyUI>/user/default/workflows/ for 1-click sidebar opening.
const comfyRoot = path.dirname(customNodesDir);
const userWorkflowsDir = path.join(comfyRoot, 'user', 'default', 'workflows');
if (fs.existsSync(WORKFLOWS_SRC_DIR)) {
  fs.mkdirSync(userWorkflowsDir, { recursive: true });
  for (const file of fs.readdirSync(WORKFLOWS_SRC_DIR)) {
    if (!file.endsWith('.json')) continue;
    const src = path.join(WORKFLOWS_SRC_DIR, file);
    const dst = path.join(userWorkflowsDir, file);
    fs.copyFileSync(src, dst);
    console.log(`[comfy:link] Installed starter workflow:\n  ${dst}`);
  }
}
