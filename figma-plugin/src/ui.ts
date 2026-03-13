// ============================================================
// Urbanaut Banner Generator — UI Logic
// Scraping & image downloads are delegated to the main thread
// (code.ts) to avoid CORS issues. Claude API calls stay here
// since Anthropic supports browser access headers.
// ============================================================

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

interface NodeInfo {
  id: string;
  name: string;
  type: 'TEXT' | 'IMAGE';
}

interface NodeMapping {
  title: string;
  description: string;
  dateMonth: string;
  dateDay: string;
  dateDayName: string;
  venue: string;
  image: string;
  frame: string;
}

// ---- State ----
let scrapedEvents: EventData[] = [];
let selectedEvents: EventData[] = [];
let discoveredNodes: NodeInfo[] = [];
let currentFrameId = '';
let currentMapping: NodeMapping | null = null;
let downloadLinks: { filename: string; url: string }[] = [];
let cachedApiKey = '';

// ---- DOM Helpers ----
const $ = function(id: string) { return document.getElementById(id)!; };

function showStep(step: string) {
  var steps = ['step-urls', 'step-select', 'step-mapping', 'step-progress', 'step-done'];
  for (var i = 0; i < steps.length; i++) {
    var el = $(steps[i]);
    if (steps[i] === 'step-' + step) {
      el.classList.remove('hidden');
    } else {
      el.classList.add('hidden');
    }
  }
}

function showStatus(msg: string, type: 'info' | 'error' | 'success') {
  var el = $('global-status');
  el.className = 'status ' + type;
  el.textContent = msg;
  el.classList.remove('hidden');
  if (type !== 'error') {
    setTimeout(function() { el.classList.add('hidden'); }, 5000);
  }
}

function addProgressMessage(msg: string) {
  var div = document.createElement('div');
  div.className = 'status info';
  div.textContent = msg;
  $('status-messages').appendChild(div);
}

// ---- API Key ----
function getApiKey(): string {
  var input = $('apikey-input') as HTMLInputElement;
  var inputVal = input.value.trim();
  if (inputVal) { cachedApiKey = inputVal; }
  return cachedApiKey;
}

function updateApiKeyUI() {
  if (cachedApiKey) {
    $('step-apikey').classList.add('hidden');
    $('apikey-saved').classList.remove('hidden');
  } else {
    $('step-apikey').classList.remove('hidden');
    $('apikey-saved').classList.add('hidden');
  }
}

// Request saved key on startup
parent.postMessage({ pluginMessage: { type: 'load-apikey' } }, '*');

// ---- Scraping (delegated to main thread) ----
function handleScrapeEvents() {
  var urlsText = ($('urls-input') as HTMLTextAreaElement).value.trim();
  if (!urlsText) {
    showStatus('Please paste at least one URL.', 'error');
    return;
  }

  var lines = urlsText.split('\n');
  var urls: string[] = [];
  for (var i = 0; i < lines.length; i++) {
    var u = lines[i].trim();
    if (u.indexOf('http') === 0) { urls.push(u); }
  }

  if (urls.length === 0) {
    showStatus('No valid URLs found.', 'error');
    return;
  }

  var btn = $('btn-scrape') as HTMLButtonElement;
  btn.disabled = true;
  btn.textContent = 'Scraping...';

  // Send URLs to main thread for scraping
  parent.postMessage({ pluginMessage: { type: 'scrape-urls', urls: urls } }, '*');
}

function renderEventCards() {
  var container = $('events-list');
  container.innerHTML = '';

  for (var i = 0; i < scrapedEvents.length; i++) {
    var event = scrapedEvents[i];
    var card = document.createElement('div');
    card.className = 'event-card';

    var dateStr = formatDateShort(event.startDate);
    card.innerHTML =
      '<input type="checkbox" checked data-index="' + i + '" />' +
      '<div class="info">' +
        '<div class="title">' + escapeHtml(event.title) + '</div>' +
        '<div class="meta">' + escapeHtml(dateStr) + ' &middot; ' + escapeHtml(event.venueName) + '</div>' +
      '</div>';
    container.appendChild(card);
  }
}

// ---- Claude Summarisation (stays in UI — Anthropic supports browser access) ----
async function summariseDescription(description: string, title: string): Promise<string> {
  var apiKey = getApiKey();
  if (!apiKey) { throw new Error('No Anthropic API key set.'); }

  var response = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true',
    },
    body: JSON.stringify({
      model: 'claude-sonnet-4-20250514',
      max_tokens: 150,
      system: 'Explain the offering of this event that\'s ticketed on Urbanaut to its audience in a straightforward way and in one single line. Don\'t mention Urbanaut, but make the statement sound like it\'s Urbanaut\'s recommendation. Do not include the event title, date, or venue — those are shown separately.',
      messages: [{ role: 'user', content: 'Event: "' + title + '"\n\nDescription:\n' + description }],
    }),
  });

  if (!response.ok) {
    var errText = await response.text();
    throw new Error('Claude API error: ' + response.status + ' — ' + errText);
  }

  var data = await response.json();
  var text = data.content && data.content[0] && data.content[0].text;
  return text || description.slice(0, 150) + '...';
}

// ---- Generation Flow ----
function handleGenerateBanners() {
  var checkboxes = document.querySelectorAll('#events-list input[type="checkbox"]');
  selectedEvents = [];
  for (var i = 0; i < checkboxes.length; i++) {
    var cb = checkboxes[i] as HTMLInputElement;
    if (cb.checked) {
      var idx = parseInt(cb.getAttribute('data-index') || '0');
      selectedEvents.push(scrapedEvents[idx]);
    }
  }

  if (selectedEvents.length === 0) {
    showStatus('Please select at least one event.', 'error');
    return;
  }

  if (!getApiKey()) {
    showStatus('Please enter your Anthropic API key.', 'error');
    return;
  }

  // Check if we have a saved mapping
  parent.postMessage({ pluginMessage: { type: 'load-mapping' } }, '*');
}

async function proceedWithGeneration() {
  showStep('progress');
  $('status-messages').innerHTML = '';
  downloadLinks = [];

  for (var i = 0; i < selectedEvents.length; i++) {
    var event = selectedEvents[i];
    $('progress-text').textContent = 'Processing ' + (i + 1) + ' of ' + selectedEvents.length + ': ' + event.title;

    // Step 1: Summarise
    addProgressMessage('Summarising "' + event.title + '"...');
    try {
      event.summary = await summariseDescription(event.description, event.title);
      addProgressMessage('Summary: "' + event.summary + '"');
    } catch (err: any) {
      addProgressMessage('Summary failed: ' + (err.message || err) + '. Using truncated description.');
      event.summary = event.description.slice(0, 120) + '...';
    }

    // Step 2: Download image via main thread
    addProgressMessage('Downloading event image...');
    parent.postMessage({
      pluginMessage: { type: 'download-image', imageUrl: event.imageUrl, eventIndex: i }
    }, '*');
    var imgResult: any = await waitForMessage('image-downloaded');
    var imageBytes: number[] | null = imgResult.imageBytes;
    if (!imageBytes) {
      addProgressMessage('Image download failed. Skipping image.');
    }

    // Step 3: Fill template
    addProgressMessage('Filling template...');
    parent.postMessage({
      pluginMessage: {
        type: 'fill-template',
        event: event,
        mapping: currentMapping,
        imageBytes: imageBytes,
      },
    }, '*');
    await waitForMessage('fill-done');
    addProgressMessage('Template filled for "' + event.title + '". You can now adjust and export manually in Figma.');
  }

  showStep('done');
}

// ---- Message Handling ----
var messageResolvers: { [key: string]: (data: any) => void } = {};

function waitForMessage(type: string): Promise<any> {
  return new Promise(function(resolve) {
    messageResolvers[type] = resolve;
  });
}

window.onmessage = function(event) {
  var msg = event.data.pluginMessage;
  if (!msg) return;

  switch (msg.type) {
    case 'apikey-loaded':
      cachedApiKey = msg.key || '';
      if (cachedApiKey) {
        ($('apikey-input') as HTMLInputElement).value = cachedApiKey;
      }
      updateApiKeyUI();
      break;

    case 'apikey-saved':
      showStatus('API key saved!', 'success');
      updateApiKeyUI();
      break;

    case 'scrape-progress':
      showStatus('Scraping: ' + msg.url.split('/').pop() + ' (' + (msg.index + 1) + '/' + msg.total + ')...', 'info');
      break;

    case 'scrape-done': {
      var btn = $('btn-scrape') as HTMLButtonElement;
      btn.disabled = false;
      btn.textContent = 'Scrape Events';

      scrapedEvents = msg.events;
      if (msg.errors.length > 0) {
        showStatus('Could not scrape: ' + msg.errors.join(', '), 'error');
      }
      if (scrapedEvents.length === 0) {
        showStatus('No events found. Check the URLs.', 'error');
        break;
      }
      renderEventCards();
      showStep('select');
      showStatus('Found ' + scrapedEvents.length + ' event(s).', 'success');
      break;
    }

    case 'image-downloaded':
      if (messageResolvers['image-downloaded']) {
        messageResolvers['image-downloaded'](msg);
        delete messageResolvers['image-downloaded'];
      }
      break;

    case 'node-list':
      discoveredNodes = msg.nodes;
      currentFrameId = msg.frameId;
      renderMappingUI(msg.frameName);
      showStep('mapping');
      break;

    case 'mapping-loaded':
      if (msg.mapping) {
        currentMapping = msg.mapping;
        proceedWithGeneration();
      } else {
        parent.postMessage({ pluginMessage: { type: 'discover-nodes' } }, '*');
      }
      break;

    case 'mapping-saved':
      showStatus('Mapping saved!', 'success');
      proceedWithGeneration();
      break;

    case 'mapping-cleared':
      showStatus('Mapping cleared.', 'info');
      break;

    case 'fill-done':
      addProgressMessage('Filled template for "' + msg.eventTitle + '".');
      if (messageResolvers['fill-done']) {
        messageResolvers['fill-done'](msg);
        delete messageResolvers['fill-done'];
      }
      break;

    case 'export-done': {
      var bytes = new Uint8Array(msg.bytes);
      var blob = new Blob([bytes], { type: 'image/png' });
      var url = URL.createObjectURL(blob);
      downloadLinks.push({ filename: msg.filename, url: url });
      addProgressMessage('Exported: ' + msg.filename);

      var a = document.createElement('a');
      a.href = url;
      a.download = msg.filename;
      a.click();

      if (messageResolvers['export-done']) {
        messageResolvers['export-done'](msg);
        delete messageResolvers['export-done'];
      }
      break;
    }

    case 'error':
      showStatus(msg.message, 'error');
      break;
  }
};

// ---- Node Mapping UI ----
function renderMappingUI(frameName: string) {
  var container = $('mapping-fields');
  var fields = ['title', 'description', 'dateMonth', 'dateDay', 'dateDayName', 'venue', 'image'];
  var textNodes: NodeInfo[] = [];
  var imageNodes: NodeInfo[] = [];
  for (var i = 0; i < discoveredNodes.length; i++) {
    if (discoveredNodes[i].type === 'TEXT') textNodes.push(discoveredNodes[i]);
    else imageNodes.push(discoveredNodes[i]);
  }

  container.innerHTML = '<p style="font-size: 12px; margin-bottom: 8px;">Template frame: <strong>' + escapeHtml(frameName) + '</strong></p>';

  for (var i = 0; i < fields.length; i++) {
    var field = fields[i];
    var isImage = field === 'image';
    var nodes = isImage ? imageNodes : textNodes;
    var row = document.createElement('div');
    row.className = 'mapping-row';

    // Friendly labels for the mapping fields
    var labelMap: { [key: string]: string } = {
      'title': 'Title',
      'description': 'Description',
      'dateMonth': 'Month (MAR)',
      'dateDay': 'Day (28)',
      'dateDayName': 'Day name (SAT)',
      'venue': 'Venue',
      'image': 'Image',
    };

    var optionsHtml = '<option value="">— None —</option>';
    for (var j = 0; j < nodes.length; j++) {
      optionsHtml += '<option value="' + nodes[j].id + '">' + escapeHtml(nodes[j].name) + ' (' + nodes[j].type + ')</option>';
    }

    row.innerHTML =
      '<label>' + (labelMap[field] || capitalize(field)) + '</label>' +
      '<select id="map-' + field + '">' + optionsHtml + '</select>';
    container.appendChild(row);
  }
}

function handleSaveMapping() {
  var getVal = function(id: string) {
    var el = document.getElementById(id) as HTMLSelectElement;
    return el ? el.value : '';
  };

  var mapping: NodeMapping = {
    title: getVal('map-title'),
    description: getVal('map-description'),
    dateMonth: getVal('map-dateMonth'),
    dateDay: getVal('map-dateDay'),
    dateDayName: getVal('map-dateDayName'),
    venue: getVal('map-venue'),
    image: getVal('map-image'),
    frame: currentFrameId,
  };

  if (!mapping.title && !mapping.description) {
    showStatus('Please map at least the Title or Description field.', 'error');
    return;
  }

  currentMapping = mapping;
  parent.postMessage({ pluginMessage: { type: 'save-mapping', mapping: mapping } }, '*');
}

// ---- Download Links ----
function renderDownloadLinks() {
  var container = $('download-links');
  container.innerHTML = '';
  for (var i = 0; i < downloadLinks.length; i++) {
    var link = downloadLinks[i];
    var a = document.createElement('a');
    a.className = 'download-link';
    a.href = link.url;
    a.download = link.filename;
    a.textContent = 'Download: ' + link.filename;
    container.appendChild(a);
  }
}

// ---- Utilities ----
function formatDateShort(isoDate: string): string {
  try {
    var d = new Date(isoDate);
    return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
  } catch (_e) {
    return isoDate;
  }
}

function escapeHtml(str: string): string {
  var div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

function capitalize(str: string): string {
  return str.charAt(0).toUpperCase() + str.slice(1);
}

function sanitizeFilename(str: string): string {
  return str
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60);
}

// ---- Wire up event listeners ----
$('btn-toggle-key').addEventListener('click', function() {
  var input = $('apikey-input') as HTMLInputElement;
  input.type = input.type === 'password' ? 'text' : 'password';
});

$('btn-save-key').addEventListener('click', function() {
  var key = ($('apikey-input') as HTMLInputElement).value.trim();
  if (key) {
    cachedApiKey = key;
    parent.postMessage({ pluginMessage: { type: 'save-apikey', key: key } }, '*');
  } else {
    showStatus('Please enter a valid API key.', 'error');
  }
});

$('btn-change-key').addEventListener('click', function(e) {
  e.preventDefault();
  $('step-apikey').classList.remove('hidden');
  $('apikey-saved').classList.add('hidden');
});

$('btn-remap').addEventListener('click', function() {
  // Clear saved mapping and go to mapping UI
  parent.postMessage({ pluginMessage: { type: 'clear-mapping' } }, '*');
  currentMapping = null;
  parent.postMessage({ pluginMessage: { type: 'discover-nodes' } }, '*');
});
$('btn-scrape').addEventListener('click', function() { handleScrapeEvents(); });
$('btn-generate').addEventListener('click', function() { handleGenerateBanners(); });
$('btn-back').addEventListener('click', function() { showStep('urls'); });
$('btn-save-mapping').addEventListener('click', function() { handleSaveMapping(); });
$('btn-refresh-nodes').addEventListener('click', function() {
  parent.postMessage({ pluginMessage: { type: 'discover-nodes' } }, '*');
});
$('btn-start-over').addEventListener('click', function() {
  scrapedEvents = [];
  selectedEvents = [];
  downloadLinks = [];
  ($('urls-input') as HTMLTextAreaElement).value = '';
  $('events-list').innerHTML = '';
  $('download-links').innerHTML = '';
  showStep('urls');
});
$('btn-close').addEventListener('click', function() {
  parent.postMessage({ pluginMessage: { type: 'close' } }, '*');
});
