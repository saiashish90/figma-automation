# Figma Automation — Urbanaut Banner Generator

Figma plugin to generate event banners from [urbanaut.app](https://urbanaut.app). It uses a local CORS proxy to fetch event pages and images (with WebP→PNG conversion for Figma), and can use the Claude API for summarisation.

## Prerequisites

- **Node.js** (v18+ recommended)
- **Figma** (desktop app or browser)
- **Anthropic API key** (optional, for AI summarisation) — set in the plugin UI; get a key at [console.anthropic.com](https://console.anthropic.com)

## Quick start

### 1. Install dependencies

From the project root:

```bash
cd figma-plugin
npm install
```

### 2. Run the CORS proxy

The plugin fetches urbanaut.app pages and images through a local proxy (required for CORS and for converting WebP to PNG). Start it and leave it running while you use the plugin.

**Easiest (Windows):** double-click `figma-plugin/start-proxy.bat`, or from a terminal:

```bash
cd figma-plugin
start-proxy.bat
```

**Or run Node directly:**

```bash
cd figma-plugin
node proxy.mjs
```

You should see:

```
CORS proxy running at http://localhost:3456
Images are auto-converted to PNG for Figma compatibility
```

Keep this terminal open whenever you use the plugin in Figma.

### 3. Build the plugin

From `figma-plugin`:

```bash
npm run build
```

For development with auto-rebuild on file changes:

```bash
npm run watch
```

Output is written to `figma-plugin/dist/` (`code.js` and `ui.html`).

### 4. Import the plugin in Figma

1. Open Figma (desktop or browser).
2. Go to **Plugins** → **Development** → **Import plugin from manifest…**
3. Select the **manifest** file:  
   `figma-plugin/manifest.json`  
   (Or choose the `figma-plugin` folder and pick `manifest.json` if your OS asks for a file.)
4. The plugin will appear under **Plugins** → **Development** → **Urbanaut Banner Generator**.

Run it from there. Ensure the proxy is still running at `http://localhost:3456` when you use the plugin.

**API key (optional):** If you use AI summarisation, set your Anthropic API key in the plugin UI when you first run it. The key is stored locally in Figma (client storage) and is only sent to Anthropic’s API; you can change it anytime via the “Change” link in the plugin panel.

## Layer mapping and remapping

The plugin fills a **template frame** in Figma with event data (title, description, date, venue, image). It needs to know which layer in your file corresponds to each field.

- **First run:** After you click **Generate Banners**, you’ll see **Map Template Layers**. Select the template frame in the Figma canvas, then in the plugin choose which layer is the title, which is the description, date (month / day / day name), venue, image, and the frame to duplicate. Click **Save Mapping & Continue**. This mapping is saved so the next time you generate, the same template is used automatically.

- **Remap Layers:** If you switch to a different template, rename layers, or want to point to different nodes, click **Remap Layers** (on the event selection step). That clears the saved mapping and opens the mapping step again so you can re-select which layers map to each field. Use **Refresh Nodes** in the mapping step if you’ve changed the selection or the frame structure.

## Project layout

| Path | Purpose |
|------|--------|
| `figma-plugin/` | Plugin source and build |
| `figma-plugin/manifest.json` | Figma plugin manifest (entry for “Import from manifest”) |
| `figma-plugin/src/code.ts` | Plugin main code (runs in Figma sandbox) |
| `figma-plugin/src/ui.ts` | UI logic (bundled into `dist/ui.html`) |
| `figma-plugin/proxy.mjs` | Local CORS proxy + WebP→PNG |
| `figma-plugin/start-proxy.bat` | Easiest way to start the proxy (Windows; double-click or run from terminal) |
| `figma-plugin/dist/` | Build output (after `npm run build`) |

## Scripts (in `figma-plugin`)

| Command | Description |
|--------|-------------|
| `npm run build` | One-off build → `dist/code.js`, `dist/ui.html` |
| `npm run watch` | Watch mode; rebuilds on change and keeps `dist/ui.html` in sync |

## Troubleshooting

- **“Missing ?url= parameter” / proxy errors**  
  Make sure the proxy is running (e.g. run `start-proxy.bat` or `node proxy.mjs` in `figma-plugin`), and that nothing else is using port 3456.

- **Plugin can’t load remote content**  
  Figma only allows the plugin to call the domains listed in `manifest.json`. For development, `http://localhost:3456` is in `devAllowedDomains`; production would need a deployed proxy URL if you use one.

- **Images not showing**  
  The proxy converts WebP to PNG. If images still fail, check the proxy terminal for errors and that the target image URL is reachable.

- **Build errors**  
  Run `npm install` in `figma-plugin` and try `npm run build` again. If you use `watch`, ensure no other process is holding `dist/` files open.
