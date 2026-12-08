# AGENTS.md — CreacionesMelvinWeb

## Web & PWA Performance Standards (Modern Web Guidance)

Whenever modifying frontend code (HTML, CSS, JS/TS, components, or assets), follow these rules to keep mobile Core Web Vitals in the **Good** threshold (`LCP <= 2.5s`, `CLS <= 0.1`, `INP <= 200ms`):

### Images & LCP
- Render the primary above-the-fold hero/LCP `<img>` with a static `src` in HTML (do not inject it via JS after `DOMContentLoaded`).
- Set `fetchpriority="high"` exclusively on the single LCP image; set `fetchpriority="low"` on non-critical above-the-fold images (e.g., avatars, badges) and `loading="lazy"` on all below-the-fold images.
- Always declare explicit `width` and `height` attributes (or CSS `aspect-ratio`) on every `<img>` to prevent layout shifts.
- Serve compressed, right-sized image formats (WebP/AVIF or optimized JPEG) instead of uncompressed PNGs.

### CSS, Fonts & Icons
- Never use render-blocking CSS `@import` chains; bundle styles or load them with direct `<link>` tags.
- Remove unused fonts and subset icon fonts (e.g., pass `&icon_names=...` for Material Symbols so only used icons are downloaded).
- Prevent font-swap layout shifts using `font-size-adjust: from-font` on web font rules.
- Constrain icon font elements to a fixed box (`width: 1em; height: 1em; overflow: hidden`) so unstyled ligature text never expands headers or toolbars before the font loads.

### Rendering, Interactivity & PWA Safety
- For heavy below-the-fold lists or sections, apply `content-visibility: auto` paired with `contain-intrinsic-size`, and verify keyboard `Tab` navigation still reaches off-screen controls.
- Keep UI interactions responsive (`INP <= 200ms`) by avoiding long synchronous tasks on the main thread during click/tap handlers.
- Do not break PWA essentials (Service Worker registration/caching strategy, `manifest.json`, offline fallbacks, or mobile touch ergonomics) when applying optimizations.

### Verification
- If the `modern-web-guidance` and `chrome-devtools` skills/tools are available, consult `modern-web-guidance` for performance fixes and verify UI changes with a mobile performance trace before finishing.
