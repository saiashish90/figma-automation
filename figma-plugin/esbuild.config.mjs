import esbuild from 'esbuild';
import fs from 'fs';
import path from 'path';

const isWatch = process.argv.includes('--watch');

// Build the main plugin code (code.ts → dist/code.js)
// Target es2017 for Figma's sandbox which doesn't support bare catch {}
const codeConfig = {
  entryPoints: ['src/code.ts'],
  bundle: true,
  outfile: 'dist/code.js',
  target: 'es2017',
  format: 'iife',
};

// Build the UI script (ui.ts → dist/ui.bundle.js), then inline into ui.html
const uiConfig = {
  entryPoints: ['src/ui.ts'],
  bundle: true,
  outfile: 'dist/ui.bundle.js',
  target: 'es2020',
  format: 'iife',
};

async function build() {
  await esbuild.build(codeConfig);
  await esbuild.build(uiConfig);

  // Read the HTML template and inline the bundled JS
  const html = fs.readFileSync('src/ui.html', 'utf8');
  const js = fs.readFileSync('dist/ui.bundle.js', 'utf8');
  const finalHtml = html.replace('<!-- INLINE_SCRIPT -->', `<script>${js}</script>`);
  fs.writeFileSync('dist/ui.html', finalHtml);

  // Clean up intermediate bundle
  fs.unlinkSync('dist/ui.bundle.js');

  console.log('Build complete!');
}

if (isWatch) {
  const ctx1 = await esbuild.context(codeConfig);
  const ctx2 = await esbuild.context(uiConfig);
  await ctx1.watch();
  await ctx2.watch();
  console.log('Watching for changes...');

  // Rebuild HTML on ui changes
  const rebuildHtml = () => {
    try {
      const html = fs.readFileSync('src/ui.html', 'utf8');
      const js = fs.readFileSync('dist/ui.bundle.js', 'utf8');
      const finalHtml = html.replace('<!-- INLINE_SCRIPT -->', `<script>${js}</script>`);
      fs.writeFileSync('dist/ui.html', finalHtml);
    } catch {}
  };
  fs.watch('src/ui.html', rebuildHtml);
  fs.watch('dist/ui.bundle.js', rebuildHtml);
} else {
  await build();
}
