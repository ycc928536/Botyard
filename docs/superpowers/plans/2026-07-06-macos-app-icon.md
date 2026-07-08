# macOS App Icon Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the Tauri desktop app icon with the provided bot icon image.

**Architecture:** Use the supplied PNG as the source asset, normalize it to a 1024x1024 PNG, and generate Tauri bundle icons for macOS and other targets. Update the Tauri bundle icon list so the packager can pick platform-specific resources.

**Tech Stack:** Tauri 2, macOS `sips`, macOS `iconutil`, existing `src-tauri/tauri.conf.json`.

---

### Task 1: Generate Icon Assets

**Files:**
- Modify: `src-tauri/icons/icon.png`
- Create: `src-tauri/icons/32x32.png`
- Create: `src-tauri/icons/128x128.png`
- Create: `src-tauri/icons/128x128@2x.png`
- Create: `src-tauri/icons/icon.icns`
- Create: `src-tauri/icons/icon.ico`

- [ ] **Step 1: Confirm source image metadata**

Run:

```bash
file '/Users/matrixy/Downloads/ChatGPT Image 2026年7月6日 10_56_09.png'
```

Expected: Reports a square PNG image.

- [ ] **Step 2: Generate normalized PNG sizes**

Run a small local script that uses `sips` to generate the Tauri icon PNG sizes from the source image.

Expected: `src-tauri/icons/icon.png` is 1024x1024 and the smaller PNGs exist.

- [ ] **Step 3: Generate macOS `.icns`**

Create an iconset with these files:

```text
icon_16x16.png
icon_16x16@2x.png
icon_32x32.png
icon_32x32@2x.png
icon_128x128.png
icon_128x128@2x.png
icon_256x256.png
icon_256x256@2x.png
icon_512x512.png
icon_512x512@2x.png
```

Run:

```bash
iconutil -c icns /tmp/claude-code-desktop-icon.iconset -o src-tauri/icons/icon.icns
```

Expected: `src-tauri/icons/icon.icns` exists.

- [ ] **Step 4: Generate Windows `.ico`**

Use `sips` to generate `src-tauri/icons/icon.ico`.

Expected: `src-tauri/icons/icon.ico` exists.

### Task 2: Update Tauri Configuration

**Files:**
- Modify: `src-tauri/tauri.conf.json`

- [ ] **Step 1: Replace single icon entry with full Tauri icon list**

Change:

```json
"icon": ["icons/icon.png"]
```

To:

```json
"icon": [
  "icons/32x32.png",
  "icons/128x128.png",
  "icons/128x128@2x.png",
  "icons/icon.icns",
  "icons/icon.ico",
  "icons/icon.png"
]
```

- [ ] **Step 2: Validate JSON**

Run:

```bash
python3 -m json.tool src-tauri/tauri.conf.json
```

Expected: Valid JSON is printed without errors.

### Task 3: Verify Result

**Files:**
- Inspect: `src-tauri/icons/*`
- Inspect: `src-tauri/tauri.conf.json`

- [ ] **Step 1: Confirm generated files**

Run:

```bash
file src-tauri/icons/32x32.png src-tauri/icons/128x128.png src-tauri/icons/128x128@2x.png src-tauri/icons/icon.png src-tauri/icons/icon.icns src-tauri/icons/icon.ico
```

Expected: All files are present and report as image/icon files.

- [ ] **Step 2: Run Tauri configuration check**

Run:

```bash
cargo check --manifest-path src-tauri/Cargo.toml
```

Expected: Rust/Tauri project checks successfully or reports unrelated pre-existing compile issues.
