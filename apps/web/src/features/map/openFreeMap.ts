import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';

export const OPENFREEMAP_STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';

let workerConfigured = false;

export function ensureMapLibreWorker(): void {
  if (workerConfigured) return;
  workerConfigured = true;
  if (typeof window !== 'undefined' && maplibreWorkerUrl) {
    maplibregl.setWorkerUrl(maplibreWorkerUrl);
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function createCoffeeMarkerElement(selected: boolean, branchName: string): HTMLButtonElement {
  const bg = selected ? '#007A3D' : '#2C3A32';
  const size = selected ? 42 : 34;

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'coffee-ofm-pin';
  button.setAttribute('aria-label', branchName);
  button.style.cssText =
    'background:transparent;border:none;padding:0;margin:0;cursor:pointer;display:flex;flex-direction:column;align-items:center;';

  button.innerHTML = `
    <span style="
      width:${size}px;height:${size}px;border-radius:9999px;
      background:${bg};border:${selected ? 3 : 2}px solid #FFFFFF;
      box-shadow:0 3px 12px rgba(0,0,0,0.24);
      display:flex;align-items:center;justify-content:center;color:#FFFFFF;
      transition:transform 160ms ease, background-color 160ms ease;
    ">
      <svg width="${selected ? 20 : 16}" height="${selected ? 20 : 16}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M17 8h1a4 4 0 1 1 0 8h-1"/>
        <path d="M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4Z"/>
        <line x1="6" x2="6" y1="2" y2="4"/>
        <line x1="10" x2="10" y1="2" y2="4"/>
        <line x1="14" x2="14" y1="2" y2="4"/>
      </svg>
    </span>
    <span style="
      width:0;height:0;margin-top:-2px;
      border-left:6px solid transparent;
      border-right:6px solid transparent;
      border-top:9px solid ${bg};
    "></span>
  `;

  return button;
}

export function createUserMarkerElement(): HTMLDivElement {
  const el = document.createElement('div');
  el.className = 'user-ofm-pin';
  el.setAttribute('aria-label', 'Your location');
  el.style.cssText = `
    width:20px;height:20px;border-radius:9999px;
    background:#D96B1B;border:3px solid #FFFFFF;
    box-shadow:0 2px 8px rgba(0,0,0,0.28);
  `;
  return el;
}

export function createOrderPinElement(branchName: string): HTMLDivElement {
  const safeName = escapeHtml(branchName);
  const el = document.createElement('div');
  el.className = 'order-detail-branch-pin';
  el.style.cssText = 'display:flex;flex-direction:column;align-items:center;pointer-events:none;';
  el.innerHTML = `
    <div style="
      margin-bottom:5px;padding:3px 10px;border-radius:9999px;
      background:#FFFFFF;color:#161E19;
      font-size:11px;font-weight:700;white-space:nowrap;
      box-shadow:0 3px 10px rgba(0,0,0,0.16);
      border:1px solid rgba(24,32,27,0.08);
    ">${safeName}</div>
    <div style="
      position:relative;width:36px;height:36px;
      display:flex;align-items:center;justify-content:center;
    ">
      <div class="fp-map-pulse" style="
        position:absolute;inset:0;border-radius:9999px;
        background:rgba(0, 122, 61, 0.35);
      "></div>
      <div style="
        position:absolute;inset:2px;border-radius:9999px;
        background:rgba(0, 122, 61, 0.16);
      "></div>
      <div style="
        position:relative;
        width:22px;height:22px;border-radius:9999px;
        background:#FFFFFF;border:4px solid #007A3D;
        box-shadow:0 3px 10px rgba(0,0,0,0.24);
        display:flex;align-items:center;justify-content:center;
      ">
        <div style="width:6px;height:6px;border-radius:9999px;background:#007A3D;"></div>
      </div>
    </div>
  `;
  return el;
}

export function createBranchPopupHtml(name: string, district: string, address: string): string {
  return `<div style="font-family:var(--font-sans);min-width:170px;">
    <strong style="color:#007A3D;font-size:13px;">${escapeHtml(name)}</strong>
    <div style="font-size:11px;color:#6B7280;margin-top:2px;">${escapeHtml(district)}</div>
    <div style="font-size:12px;color:#374151;margin-top:2px;">${escapeHtml(address)}</div>
  </div>`;
}

export function createUserPopupHtml(label: string): string {
  return `<div style="font-family:var(--font-sans);font-size:12px;max-width:200px;color:#161E19;">
    <strong>Selected location</strong><br/>${escapeHtml(label)}
  </div>`;
}
