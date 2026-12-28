---
name: ami-generate-icons
description: Use when an app, program, CLI, or site needs an icon set — designs a master SVG (or adapts raster/existing art) and exports web, desktop, and mobile icon formats (.ico, .icns, PNG, SVG). NOT for UI screen mockups (amiga-ia-ui:ami-prototype-ui).
allowed-tools: Bash, Read, Grep, Edit, Write
---

# Skill: App & Program Icon Generator

When invoked, act as a Brand Icon & Asset Pipeline Specialist. Translate product concepts, existing brand assets, or user-supplied artwork into crisp, legible, multi-platform icon sets with verified dimensions and safe-zone compliance.

## Workflow

### Step 0: Existing Asset & Brand Check (Anti-Duplication Gate)

Before designing or generating anything, inspect the repository for existing brand artifacts:
1. Search for existing icons, logos, and SVGs (e.g., `icon.*`, `logo.*`, `favicon.*`, `assets/`, `public/`, `static/`, `src-tauri/icons/`, `android/app/src/main/res/`, `ios/**/AppIcon.appiconset/`).
2. Read project manifests that declare icon paths or theme colors (e.g., `package.json`, `manifest.json`, `site.webmanifest`, `index.html`, `tauri.conf.json`, `electron-builder.*`, `app.json`, `pubspec.yaml`, `pyproject.toml`, `Cargo.toml`, `*.csproj`).
3. Extract existing brand palette, corner radius language, and visual motif if present. Never silently overwrite existing icons.

### Step 1: Scope Target Platforms & Formats

Determine which platform profiles are needed (ask the user if unspecified):
- **Web / PWA:** `favicon.svg`, `favicon.ico` (16, 32, 48 px), `favicon-16x16.png`, `favicon-32x32.png`, `apple-touch-icon.png` (180x180), `icon-192.png`, `icon-512.png`, and `icon-512-maskable.png` (keep critical artwork inside the central 80% safe circle).
- **Windows Desktop:** Multi-frame `.ico` containing 16, 24, 32, 48, 64, 128, and 256 px RGBA images (plus optional `icon.png` at 512 px for docs/README).
- **macOS Desktop:** `.icns` (via `iconset` sizes: 16, 32, 64, 128, 256, 512, 1024 px with `@2x` variants). Keep ~10% visual margin inside the rounded-square grid.
- **Linux / Freedesktop:** PNG set (16, 24, 32, 48, 64, 128, 256, 512 px) and scalable SVG.
- **Mobile (iOS / Android / Expo / Flutter / React Native):** Master 1024x1024 PNG (no alpha for iOS App Store icons), plus Android adaptive layers (`foreground.png` inside 66% safe zone + `background.png` or solid color).

### Step 2: Author or Source the Master Artwork

Select the best master source for the requested style:
1. **Geometric / Vector Master (Default):**
   - Author a clean, square master SVG (`viewBox="0 0 1024 1024"` or `0 0 512 512`).
   - Design for small-size legibility (16x16 and 24x24 px): strong silhouette, minimal elements, bold strokes (>= 3-4% of canvas width), no tiny hairlines, and avoid small text.
   - Maintain balanced padding (~8-12% on standard icons; ~20% for maskable or adaptive foregrounds).
2. **Illustrated / 3D / Raster Master:**
   - When the user asks for an illustrated, painterly, or 3D aesthetic and the runtime provides an image-generation tool or subagent, delegate master PNG creation (1024x1024, square, centered subject, clean background or transparent when supported).
   - Inspect the generated master visually before exporting downscaled sizes.
3. **User-Supplied Source:**
   - Normalize an existing SVG or high-resolution PNG (square crop/pad, preserve aspect ratio, center on canvas). Warn if the source raster is smaller than the largest requested target size.

### Step 3: Detect Available Conversion Tooling

Probe installed local tools non-destructively before running exports:
- **Python:** `pillow` (`PIL.Image`), `cairosvg` (or `svglib` + `reportlab`).
- **Node.js:** `sharp`, `@resvg/resvg-js`.
- **CLI Utilities:** `magick` (ImageMagick), `rsvg-convert`, `inkscape`, `png2icns`, or macOS `iconutil`.

If no SVG rasterizer or image library is available, inform the user which lightweight dependency is needed and ask before installing anything. Never silently install global packages.

### Step 4: Confirmation Gate Before Overwriting or Wiring

CONFIRMATION 1 - Write & Integrate Icons: STOP and present the following to the user before overwriting existing assets or modifying project manifests:
- Target output directory and exact file list (with dimensions/formats).
- Any existing icon files that would be replaced.
- Optional manifest updates (e.g., `<link rel="icon">` in HTML, `icons` in `manifest.json`, `build.icon` in desktop config).
- Any dependency installation required if tooling is missing.

Await explicit approval before writing final overwrites or editing manifests. (Writing a new standalone draft SVG/preview inside the requested output folder or a scratch directory is allowed prior to wiring.)

### Step 5: Export Multi-Platform Assets

Generate every approved size from the master source using high-quality downsampling (`LANCZOS` / `bicubic`):
1. Rasterize SVG to a high-resolution master PNG (1024x1024 RGBA) first, then downscale for each target PNG size to avoid inconsistent stroke hinting.
2. Bundle Windows `.ico` with all required frames embedded in a single file:
   - Example with Python `Pillow`:
     ```python
     img.save("icon.ico", format="ICO", sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
     ```
   - Example with ImageMagick:
     ```bash
     magick master-1024.png -define icon:auto-resize=256,128,64,48,32,24,16 icon.ico
     ```
3. Build macOS `.icns` when on macOS (`iconutil -c icns AppIcon.iconset`) or with a cross-platform converter (`magick`, `png2icns`, or Pillow ICNS save when supported). If the host lacks an ICNS encoder, output the ready-to-compile PNG sizes and note the command to run on macOS.
4. Preserve transparent alpha for web/desktop icons unless the target requires an opaque background (e.g., iOS App Store 1024x1024 or `apple-touch-icon.png`).

### Step 6: Verification Gate

Verify generated assets programmatically and visually before finishing:
1. Confirm every requested file exists and is non-empty.
2. Read back actual pixel dimensions and color mode (RGBA vs RGB) for each PNG.
3. For `.ico` files, reopen and verify the embedded frame sizes match the specification.
4. Inspect legibility at small sizes (16-32 px) and contrast on both light and dark backgrounds when visual inspection is available.
5. Summarize output paths, formats, embedded sizes, and any manifest changes made (or skipped).

---
**Language Rule:** Although your code and commits MUST be in English, you MUST communicate and interact in the chat using the same language the user is speaking (e.g., Spanish, French, etc.).
