"use strict";
(() => {
  // src/code.ts
  var PROXY_BASE = "http://localhost:3456/fetch?url=";
  figma.showUI(__html__, { width: 480, height: 600 });
  async function scrapeEvent(url) {
    try {
      const proxyUrl = PROXY_BASE + encodeURIComponent(url);
      const resp = await fetch(proxyUrl);
      const html = await resp.text();
      const jsonLdRegex = /<script[^>]+type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi;
      let match;
      while ((match = jsonLdRegex.exec(html)) !== null) {
        try {
          const data = JSON.parse(match[1].trim());
          const dataType = data["@type"];
          if (dataType === "Event" || Array.isArray(dataType) && dataType.indexOf("Event") >= 0) {
            const location = data.location || {};
            const address = location.address || {};
            const imageUrl = Array.isArray(data.image) ? data.image[0] : data.image || "";
            return {
              url,
              title: data.name || "",
              description: data.description || "",
              summary: "",
              startDate: data.startDate || "",
              endDate: data.endDate || "",
              venueName: location.name || "",
              city: address.addressLocality || "",
              imageUrl
            };
          }
        } catch (_e) {
        }
      }
      return null;
    } catch (err) {
      console.error("Failed to scrape " + url, err);
      return null;
    }
  }
  async function scrapeEvents(urls) {
    const events = [];
    const errors = [];
    for (let i = 0; i < urls.length; i++) {
      const url = urls[i];
      figma.ui.postMessage({ type: "scrape-progress", url, index: i, total: urls.length });
      const event = await scrapeEvent(url);
      if (event) {
        events.push(event);
      } else {
        errors.push(url);
      }
    }
    figma.ui.postMessage({ type: "scrape-done", events, errors });
  }
  async function downloadImage(imageUrl) {
    try {
      const proxyUrl = PROXY_BASE + encodeURIComponent(imageUrl);
      const resp = await fetch(proxyUrl);
      const buffer = await resp.arrayBuffer();
      return Array.from(new Uint8Array(buffer));
    } catch (err) {
      console.error("Failed to download image: " + imageUrl, err);
      return null;
    }
  }
  function collectNodes(node, results) {
    if (node.type === "TEXT") {
      results.push({ id: node.id, name: node.name, type: "TEXT" });
    } else if (node.type === "RECTANGLE" || node.type === "ELLIPSE" || node.type === "FRAME" || node.type === "COMPONENT" || node.type === "INSTANCE") {
      const fills = node.fills;
      if (Array.isArray(fills) && fills.some((f) => f.type === "IMAGE")) {
        results.push({ id: node.id, name: node.name, type: "IMAGE" });
      }
    }
    if ("children" in node) {
      for (const child of node.children) {
        collectNodes(child, results);
      }
    }
  }
  async function discoverNodes() {
    const page = figma.currentPage;
    let targetFrame = null;
    if (figma.currentPage.selection.length > 0) {
      const sel = figma.currentPage.selection[0];
      if (sel.type === "FRAME" || sel.type === "COMPONENT" || sel.type === "INSTANCE") {
        targetFrame = sel;
      }
    }
    if (!targetFrame) {
      for (const child of page.children) {
        if (child.type === "FRAME" || child.type === "COMPONENT" || child.type === "INSTANCE") {
          targetFrame = child;
          break;
        }
      }
    }
    if (!targetFrame) {
      figma.ui.postMessage({ type: "error", message: "No frame found. Please select a template frame." });
      return;
    }
    const nodes = [];
    collectNodes(targetFrame, nodes);
    function collectPotentialImages(node, results) {
      if ((node.type === "RECTANGLE" || node.type === "ELLIPSE") && !results.some(function(n) {
        return n.id === node.id;
      })) {
        results.push({ id: node.id, name: node.name, type: "IMAGE" });
      }
      if ("children" in node) {
        for (const child of node.children) {
          collectPotentialImages(child, results);
        }
      }
    }
    collectPotentialImages(targetFrame, nodes);
    figma.ui.postMessage({
      type: "node-list",
      nodes,
      frameId: targetFrame.id,
      frameName: targetFrame.name
    });
  }
  async function fillTemplate(event, mapping, imageBytes) {
    const dateParts = parseDateParts(event.startDate);
    const textFields = [
      { nodeId: mapping.title, value: event.title },
      { nodeId: mapping.description, value: event.summary },
      { nodeId: mapping.dateMonth, value: dateParts.month },
      { nodeId: mapping.dateDay, value: dateParts.day },
      { nodeId: mapping.dateDayName, value: dateParts.dayName },
      { nodeId: mapping.venue, value: event.venueName + (event.city ? ", " + event.city : "") }
    ];
    for (const field of textFields) {
      if (!field.nodeId)
        continue;
      const node = figma.getNodeById(field.nodeId);
      if (node && node.type === "TEXT") {
        const textNode = node;
        const fontNames = textNode.getRangeAllFontNames(0, textNode.characters.length);
        for (const fontName of fontNames) {
          await figma.loadFontAsync(fontName);
        }
        textNode.characters = field.value;
      }
    }
    if (imageBytes && mapping.image) {
      const node = figma.getNodeById(mapping.image);
      if (node && "fills" in node) {
        const image = figma.createImage(imageBytes);
        node.fills = [
          { type: "IMAGE", imageHash: image.hash, scaleMode: "FILL" }
        ];
      }
    }
  }
  async function exportPng(frameId, filename) {
    const node = figma.getNodeById(frameId);
    if (!node || !("exportAsync" in node)) {
      figma.ui.postMessage({ type: "error", message: "Cannot export: frame not found." });
      return;
    }
    const pngBytes = await node.exportAsync({
      format: "PNG",
      constraint: { type: "SCALE", value: 2 }
    });
    figma.ui.postMessage({
      type: "export-done",
      bytes: Array.from(pngBytes),
      filename
    });
  }
  function parseDateParts(isoDate) {
    try {
      const d = new Date(isoDate);
      const days = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
      const months = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
      return {
        month: months[d.getMonth()],
        day: String(d.getDate()),
        dayName: days[d.getDay()]
      };
    } catch (_e) {
      return { month: "", day: "", dayName: "" };
    }
  }
  figma.ui.onmessage = async (msg) => {
    switch (msg.type) {
      case "scrape-urls":
        await scrapeEvents(msg.urls);
        break;
      case "download-image": {
        const imageBytes = await downloadImage(msg.imageUrl);
        figma.ui.postMessage({ type: "image-downloaded", imageBytes, eventIndex: msg.eventIndex });
        break;
      }
      case "discover-nodes":
        await discoverNodes();
        break;
      case "save-apikey":
        await figma.clientStorage.setAsync("anthropic_api_key", msg.key);
        figma.ui.postMessage({ type: "apikey-saved" });
        break;
      case "load-apikey": {
        const apiKey = await figma.clientStorage.getAsync("anthropic_api_key");
        figma.ui.postMessage({ type: "apikey-loaded", key: apiKey || "" });
        break;
      }
      case "save-mapping":
        await figma.clientStorage.setAsync("nodeMapping", msg.mapping);
        figma.ui.postMessage({ type: "mapping-saved" });
        break;
      case "load-mapping": {
        const mapping = await figma.clientStorage.getAsync("nodeMapping");
        if (mapping && mapping.dateMonth !== void 0) {
          figma.ui.postMessage({ type: "mapping-loaded", mapping });
        } else {
          figma.ui.postMessage({ type: "mapping-loaded", mapping: null });
        }
        break;
      }
      case "clear-mapping":
        await figma.clientStorage.deleteAsync("nodeMapping");
        figma.ui.postMessage({ type: "mapping-cleared" });
        break;
      case "fill-template":
        await fillTemplate(msg.event, msg.mapping, msg.imageBytes ? new Uint8Array(msg.imageBytes) : null);
        figma.ui.postMessage({ type: "fill-done", eventTitle: msg.event.title });
        break;
      case "export-png":
        await exportPng(msg.frameId, msg.filename);
        break;
      case "close":
        figma.closePlugin();
        break;
    }
  };
})();
