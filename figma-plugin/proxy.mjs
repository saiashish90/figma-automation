// Simple local CORS proxy for the Figma plugin to fetch urbanaut.app pages
// Also converts WebP images to PNG (Figma doesn't support WebP)
// Run: node proxy.mjs
// Listens on http://localhost:3456

import http from 'http';
import https from 'https';
import sharp from 'sharp';

const PORT = 3456;

function fetchUrl(url) {
  return new Promise((resolve, reject) => {
    const mod = url.startsWith('https') ? https : http;
    mod.get(url, { headers: { 'User-Agent': 'Mozilla/5.0' } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        return fetchUrl(res.headers.location).then(resolve).catch(reject);
      }
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve({ buffer: Buffer.concat(chunks), contentType: res.headers['content-type'] || '' }));
      res.on('error', reject);
    }).on('error', reject);
  });
}

function isImageUrl(url, contentType) {
  return contentType.startsWith('image/') ||
    /\.(webp|png|jpg|jpeg|gif|svg)(\?|$)/i.test(url);
}

const server = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', '*');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const parsed = new URL(req.url, 'http://localhost');
  const targetUrl = parsed.searchParams.get('url');

  if (!targetUrl) {
    res.writeHead(400, { 'Content-Type': 'text/plain' });
    res.end('Missing ?url= parameter');
    return;
  }

  try {
    console.log('Proxying:', targetUrl);
    const { buffer, contentType } = await fetchUrl(targetUrl);

    // If it's an image, convert to PNG for Figma compatibility
    if (isImageUrl(targetUrl, contentType)) {
      console.log('Converting image to PNG...');
      const pngBuffer = await sharp(buffer).png().toBuffer();
      res.setHeader('Content-Type', 'image/png');
      res.writeHead(200);
      res.end(pngBuffer);
    } else {
      res.setHeader('Content-Type', contentType || 'text/html; charset=utf-8');
      res.writeHead(200);
      res.end(buffer);
    }
  } catch (err) {
    console.error('Proxy error:', err.message);
    res.writeHead(500, { 'Content-Type': 'text/plain' });
    res.end('Proxy error: ' + err.message);
  }
});

server.listen(PORT, () => {
  console.log('CORS proxy running at http://localhost:' + PORT);
  console.log('Images are auto-converted to PNG for Figma compatibility');
});
