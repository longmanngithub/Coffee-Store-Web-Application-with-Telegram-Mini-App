import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { describe, expect, it } from 'vitest';
import { LegalPage } from '../src/features/legal/LegalPage.js';
import {
  createBranchPopupHtml,
  createCoffeeMarkerElement,
  createOrderPinElement,
  OPENFREEMAP_STYLE_URL
} from '../src/features/map/openFreeMap.js';
import { findNearestBranch } from '../src/features/map/geo.js';
import { PlatformProvider } from '../src/platform/context.js';
import { createWebAdapter } from '../src/platform/web.js';

function renderLegal(initialEntry: string) {
  return render(
    <PlatformProvider overrideAdapter={createWebAdapter()}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <Routes>
          <Route path="/legal/terms" element={<LegalPage kind="terms" />} />
          <Route path="/legal/privacy" element={<LegalPage kind="privacy" />} />
          <Route path="/legal/compliance" element={<LegalPage kind="compliance" />} />
        </Routes>
      </MemoryRouter>
    </PlatformProvider>
  );
}

describe('Legal & Compliance pages', () => {
  it('renders Terms of Service with payment and pickup clauses', () => {
    renderLegal('/legal/terms');
    expect(screen.getByRole('heading', { name: 'Terms of Service' })).toBeInTheDocument();
    expect(screen.getAllByText(/Stripe Sandbox \(test mode\)/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/CutLuy Bakong KHQR/i).length).toBeGreaterThanOrEqual(1);
  });

  it('renders Privacy Policy with OpenFreeMap and geolocation disclosures', () => {
    renderLegal('/legal/privacy');
    expect(screen.getByRole('heading', { name: 'Privacy Policy' })).toBeInTheDocument();
    expect(screen.getByText(/OpenFreeMap, OpenStreetMap/i)).toBeInTheDocument();
  });

  it('renders Compliance, Cookies & Allergens with allergen and MapLibre attributions', () => {
    renderLegal('/legal/compliance');
    expect(
      screen.getByRole('heading', { name: 'Compliance, Cookies & Allergens' })
    ).toBeInTheDocument();
    expect(screen.getByText(/Cookie & Storage Notice/i)).toBeInTheDocument();
    expect(screen.getByText(/Allergen & Dietary Notice/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'OpenFreeMap' })).toHaveAttribute(
      'href',
      'https://openfreemap.org'
    );
    expect(screen.getByRole('link', { name: 'MapLibre GL JS' })).toHaveAttribute(
      'href',
      'https://maplibre.org'
    );
  });
});

describe('OpenFreeMap helpers', () => {
  it('uses OpenFreeMap vector tile style URL and escapes marker/popup HTML', () => {
    expect(OPENFREEMAP_STYLE_URL).toBe('https://tiles.openfreemap.org/styles/liberty');

    const pin = createCoffeeMarkerElement(true, 'Kampot Coffee — BKK1');
    expect(pin.tagName).toBe('BUTTON');
    expect(pin.getAttribute('aria-label')).toBe('Kampot Coffee — BKK1');

    const orderPin = createOrderPinElement('<script>alert(1)</script>');
    expect(orderPin.innerHTML).not.toContain('<script>');
    expect(orderPin.innerHTML).toContain('&lt;script&gt;');

    const popupHtml = createBranchPopupHtml('BKK1', 'Chamkarmon', 'St 302 <Phnom Penh>');
    expect(popupHtml).toContain('&lt;Phnom Penh&gt;');
  });

  it('picks the nearest open branch to the user coordinates', () => {
    const branches = [
      { id: 'closed-very-close', latitude: 11.582, longitude: 104.898, isOpen: false },
      { id: 'open-tk', latitude: 11.5803, longitude: 104.8998, isOpen: true },
      { id: 'open-bkk1', latitude: 11.552, longitude: 104.925, isOpen: true }
    ];
    const nearest = findNearestBranch(branches, { lat: 11.581, lng: 104.899 });
    expect(nearest?.branch.id).toBe('open-tk');
  });
});
