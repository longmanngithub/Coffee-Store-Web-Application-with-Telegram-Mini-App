# Brand & Product Image Asset Drop-In Guide

Place your custom brand logos and drink photography in this folder (`apps/web/public/assets/`).
Until these files are added, the UI renders clean, intentional botanical fallback frames.

## 1. Brand Logos (`apps/web/public/assets/brand/`)
- `logo-light.svg` — displayed in Light Mode
- `logo-dark.svg` — displayed in Dark Mode

*(If you prefer `.png` files, update the paths in `apps/web/src/design-system/BrandMark.tsx` or convert/export as `.svg`.)*

## 2. Drink Photography (`apps/web/public/assets/drinks/`)
Recommended aspect ratio: **4:5** (or 1:1) `.webp` (or update `imagePath` per drink in `/staff/menu`):

- `espresso.webp`
- `americano.webp`
- `cappuccino.webp`
- `flat-white.webp`
- `caffe-latte.webp`
- `caffe-mocha.webp`
- `spanish-latte.webp`
- `cold-brew.webp`
- `iced-brown-sugar-espresso.webp`
