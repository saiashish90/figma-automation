// Main plugin code — runs in Figma's sandbox with access to the Figma API
// All external fetches go through a local CORS proxy (node proxy.mjs)

const PROXY_BASE = 'http://localhost:3456/fetch?url=';

figma.showUI(__html__, { width: 480, height: 600 });

// Types
interface NodeInfo {
  id: string;
  name: string;
  type: 'TEXT' | 'IMAGE';
}

interface NodeMapping {
  title: string;
  description: string;
  dateMonth: string;   // e.g. "MAR"
  dateDay: string;     // e.g. "28"
  dateDayName: string; // e.g. "SAT"
  venue: string;
  image: string;
  frame: string;
}

interface EventData {
  url: string;
  title: string;
  description: string;
  summary: string;
  startDate: string;
  endDate: string;
  venueName: string;
  city: string;
  imageUrl: string;
}

// ---- Scraping (done in main thread to avoid CORS) ----
async function scrapeEvent(url: string): Promise<EventData | null> {
  try {
    const proxyUrl = PROXY_BASE + encodeURIComponent(url);
    const resp = await fetch(proxyUrl);
    const html = await resp.text();

    // Parse JSON-LD from HTML using regex (no DOMParser in main thread)
    const jsonLdRegex = /<script[^>]+type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi;
    let match;
    while ((match = jsonLdRegex.exec(html)) !== null) {
      try {
        const data = JSON.parse(match[1].trim());
        const dataType = data['@type'];
        if (dataType === 'Event' || (Array.isArray(dataType) && dataType.indexOf('Event') >= 0)) {
          const location = data.location || {};
          const address = location.address || {};
          const imageUrl = Array.isArray(data.image) ? data.image[0] : (data.image || '');
          return {
            url: url,
            title: data.name || '',
            description: data.description || '',
            summary: '',
            startDate: data.startDate || '',
            endDate: data.endDate || '',
            venueName: location.name || '',
            city: address.addressLocality || '',
            imageUrl: imageUrl,
          };
        }
      } catch (_e) {
        // Not valid JSON, skip
      }
    }
    return null;
  } catch (err) {
    console.error('Failed to scrape ' + url, err);
    return null;
  }
}

async function scrapeEvents(urls: string[]) {
  const events: EventData[] = [];
  const errors: string[] = [];

  for (let i = 0; i < urls.length; i++) {
    const url = urls[i];
    figma.ui.postMessage({ type: 'scrape-progress', url: url, index: i, total: urls.length });
    const event = await scrapeEvent(url);
    if (event) {
      events.push(event);
    } else {
      errors.push(url);
    }
  }

  figma.ui.postMessage({ type: 'scrape-done', events: events, errors: errors });
}

// ---- Image download (done in main thread to avoid CORS) ----
async function downloadImage(imageUrl: string): Promise<number[] | null> {
  try {
    const proxyUrl = PROXY_BASE + encodeURIComponent(imageUrl);
    const resp = await fetch(proxyUrl);
    const buffer = await resp.arrayBuffer();
    return Array.from(new Uint8Array(buffer));
  } catch (err) {
    console.error('Failed to download image: ' + imageUrl, err);
    return null;
  }
}

// ---- Node discovery ----
function collectNodes(node: SceneNode, results: NodeInfo[]) {
  if (node.type === 'TEXT') {
    results.push({ id: node.id, name: node.name, type: 'TEXT' });
  } else if (
    node.type === 'RECTANGLE' ||
    node.type === 'ELLIPSE' ||
    node.type === 'FRAME' ||
    node.type === 'COMPONENT' ||
    node.type === 'INSTANCE'
  ) {
    const fills = (node as GeometryMixin).fills;
    if (Array.isArray(fills) && fills.some((f: Paint) => f.type === 'IMAGE')) {
      results.push({ id: node.id, name: node.name, type: 'IMAGE' });
    }
  }

  if ('children' in node) {
    for (const child of (node as ChildrenMixin).children) {
      collectNodes(child as SceneNode, results);
    }
  }
}

async function discoverNodes() {
  const page = figma.currentPage;
  let targetFrame: FrameNode | ComponentNode | InstanceNode | null = null;

  if (figma.currentPage.selection.length > 0) {
    const sel = figma.currentPage.selection[0];
    if (sel.type === 'FRAME' || sel.type === 'COMPONENT' || sel.type === 'INSTANCE') {
      targetFrame = sel;
    }
  }

  if (!targetFrame) {
    for (const child of page.children) {
      if (child.type === 'FRAME' || child.type === 'COMPONENT' || child.type === 'INSTANCE') {
        targetFrame = child;
        break;
      }
    }
  }

  if (!targetFrame) {
    figma.ui.postMessage({ type: 'error', message: 'No frame found. Please select a template frame.' });
    return;
  }

  const nodes: NodeInfo[] = [];
  collectNodes(targetFrame, nodes);

  // Also collect rectangles without image fills as potential image placeholders
  function collectPotentialImages(node: SceneNode, results: NodeInfo[]) {
    if (
      (node.type === 'RECTANGLE' || node.type === 'ELLIPSE') &&
      !results.some(function(n) { return n.id === node.id; })
    ) {
      results.push({ id: node.id, name: node.name, type: 'IMAGE' });
    }
    if ('children' in node) {
      for (const child of (node as ChildrenMixin).children) {
        collectPotentialImages(child as SceneNode, results);
      }
    }
  }
  collectPotentialImages(targetFrame, nodes);

  figma.ui.postMessage({
    type: 'node-list',
    nodes: nodes,
    frameId: targetFrame.id,
    frameName: targetFrame.name,
  });
}

// ---- Template fill ----
async function fillTemplate(event: EventData, mapping: NodeMapping, imageBytes: Uint8Array | null) {
  const dateParts = parseDateParts(event.startDate);
  const textFields: { nodeId: string; value: string }[] = [
    { nodeId: mapping.title, value: event.title },
    { nodeId: mapping.description, value: event.summary },
    { nodeId: mapping.dateMonth, value: dateParts.month },
    { nodeId: mapping.dateDay, value: dateParts.day },
    { nodeId: mapping.dateDayName, value: dateParts.dayName },
    { nodeId: mapping.venue, value: event.venueName + (event.city ? ', ' + event.city : '') },
  ];

  for (const field of textFields) {
    if (!field.nodeId) continue;
    const node = figma.getNodeById(field.nodeId);
    if (node && node.type === 'TEXT') {
      const textNode = node as TextNode;
      const fontNames = textNode.getRangeAllFontNames(0, textNode.characters.length);
      for (const fontName of fontNames) {
        await figma.loadFontAsync(fontName);
      }
      textNode.characters = field.value;
    }
  }

  if (imageBytes && mapping.image) {
    const node = figma.getNodeById(mapping.image);
    if (node && 'fills' in node) {
      const image = figma.createImage(imageBytes);
      (node as GeometryMixin).fills = [
        { type: 'IMAGE', imageHash: image.hash, scaleMode: 'FILL' },
      ];
    }
  }
}

// ---- PNG export ----
async function exportPng(frameId: string, filename: string) {
  const node = figma.getNodeById(frameId);
  if (!node || !('exportAsync' in node)) {
    figma.ui.postMessage({ type: 'error', message: 'Cannot export: frame not found.' });
    return;
  }

  const pngBytes = await (node as FrameNode).exportAsync({
    format: 'PNG',
    constraint: { type: 'SCALE', value: 2 },
  });

  figma.ui.postMessage({
    type: 'export-done',
    bytes: Array.from(pngBytes),
    filename: filename,
  });
}

// ---- Date parsing into 3 parts ----
function parseDateParts(isoDate: string): { month: string; day: string; dayName: string } {
  try {
    const d = new Date(isoDate);
    const days = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
    const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
    return {
      month: months[d.getMonth()],
      day: String(d.getDate()),
      dayName: days[d.getDay()],
    };
  } catch (_e) {
    return { month: '', day: '', dayName: '' };
  }
}

// ---- Message handler ----
figma.ui.onmessage = async (msg: any) => {
  switch (msg.type) {
    case 'scrape-urls':
      await scrapeEvents(msg.urls);
      break;

    case 'download-image': {
      const imageBytes = await downloadImage(msg.imageUrl);
      figma.ui.postMessage({ type: 'image-downloaded', imageBytes: imageBytes, eventIndex: msg.eventIndex });
      break;
    }

    case 'discover-nodes':
      await discoverNodes();
      break;

    case 'save-apikey':
      await figma.clientStorage.setAsync('anthropic_api_key', msg.key);
      figma.ui.postMessage({ type: 'apikey-saved' });
      break;

    case 'load-apikey': {
      const apiKey = await figma.clientStorage.getAsync('anthropic_api_key');
      figma.ui.postMessage({ type: 'apikey-loaded', key: apiKey || '' });
      break;
    }

    case 'save-mapping':
      await figma.clientStorage.setAsync('nodeMapping', msg.mapping);
      figma.ui.postMessage({ type: 'mapping-saved' });
      break;

    case 'load-mapping': {
      const mapping = await figma.clientStorage.getAsync('nodeMapping');
      // Validate mapping has the new date fields, otherwise treat as no mapping
      if (mapping && mapping.dateMonth !== undefined) {
        figma.ui.postMessage({ type: 'mapping-loaded', mapping: mapping });
      } else {
        figma.ui.postMessage({ type: 'mapping-loaded', mapping: null });
      }
      break;
    }

    case 'clear-mapping':
      await figma.clientStorage.deleteAsync('nodeMapping');
      figma.ui.postMessage({ type: 'mapping-cleared' });
      break;

    case 'fill-template':
      await fillTemplate(msg.event, msg.mapping, msg.imageBytes ? new Uint8Array(msg.imageBytes) : null);
      figma.ui.postMessage({ type: 'fill-done', eventTitle: msg.event.title });
      break;

    case 'export-png':
      await exportPng(msg.frameId, msg.filename);
      break;

    case 'close':
      figma.closePlugin();
      break;
  }
};
