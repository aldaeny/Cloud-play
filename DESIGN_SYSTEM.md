# DESIGN SYSTEM

**Date:** 2026-12-11  
**Status:** IMPLEMENTED — verified via source inspection

---

## Design Tokens

### Source: `packages/ui-tokens/tokens.json` → `apps/web/src/styles/tokens.generated.css`

The design system uses a token pipeline: raw values defined in JSON, compiled to CSS custom properties, mapped to semantic variables in `theme.css`.

### Color Palette

#### Dark Theme (Default)
| Token | Value | Usage |
|-------|-------|-------|
| `--cp-dark-canvas` | `#08090d` | Page background |
| `--cp-dark-canvas-raised` | elevated surface | Cards, panels |
| `--cp-dark-text-primary` | `#f9f9fb` | Primary text |
| `--cp-dark-text-secondary` | muted | Secondary text |
| `--cp-dark-accent` | magenta | Primary accent |
| `--cp-dark-accent-strong` | deeper magenta | Hover/active |
| `--cp-dark-glass-1` | translucent | Glass material fill |
| `--cp-dark-glass-rim` | subtle white | Borders |
| `--cp-dark-success` | green | Success states |
| `--cp-dark-warning` | amber | Warning states |
| `--cp-dark-danger` | red | Error states |

#### Light Theme
- Same semantic mapping with light-appropriate values
- Applied via `html[data-theme='light']`

### Typography
| Token | Value |
|-------|-------|
| `--cp-font-sans` | `'IBM Plex Sans Arabic', 'Segoe UI', Tahoma, Arial, sans-serif'` |
| `--cp-leading-body` | `1.7` (LTR), `1.8` (RTL) |
| `--cp-leading-heading` | `1.3` |

### Spacing
- Uses `clamp()` for fluid spacing
- Grid gaps: 12px, 18px, 20px, 32px
- Section padding: `clamp(25px, 4vw, 44px)`

### Border Radius
- Cards: 7px, 10px, 12px, 18px
- Buttons: 5px, 50px (pill)
- Input: implicit

### Shadows
- `--cp-elev-1`: Subtle elevation
- `--cp-elev-2`: Raised surface
- `--cp-elev-3`: Floating element
- Box shadows: `0 28px 65px #000b` (posters), `0 12px 32px #0008` (panels)

### Blur (Material)
| Token | Value |
|-------|-------|
| `--cp-blur-thin` | thin glass |
| `--cp-blur-regular` | standard glass |
| `--cp-blur-thick` | thick glass |
| `--cp-blur-saturate` | saturation boost |

---

## Component Library

### Buttons
- `.outline-button`: Transparent with border, gradient on hover
- `.media-play`: Primary play button with gradient
- `.iptv-load`: Load more button
- `.cp-reel-link`: Inline link button

### Cards
- `.collection-card`: Movie/content card with image, overlay, caption
- `.browse-card`: Browse category card
- `.home-highlight-card`: Home page highlight card
- `.cp-reel-card`: Carousel card with 3D perspective

### Navigation
- `.main-nav`: Primary navigation bar
- `.nav-active`: Active route indicator (gradient underline)
- `.header-inner`: Sticky header with glass background
- `.search`: Search input with pill shape

### Player
- `VideoPlayer.tsx`: Full custom player component
- Controls: Play/pause, volume, fullscreen, settings, seek
- Track selection: Quality, audio, subtitles
- Status states: loading, ready, playing, paused, buffering, blocked, error

### Layout
- `.shell`: Max-width container `min(1390px, calc(100% - 112px))`
- `.site`: Root container with ambient gradient background
- `.hero`: Two-column hero section with carousel
- `.collection-grid`: Responsive grid `repeat(3, minmax(0, 1fr))`

---

## Material System

### Liquid Glass
```css
--cp-material-thin: blur(var(--cp-blur-thin)) saturate(var(--cp-blur-saturate));
--cp-material: blur(var(--cp-blur-regular)) saturate(var(--cp-blur-saturate));
--cp-material-thick: blur(var(--cp-blur-thick)) saturate(var(--cp-blur-saturate));
```

### Sheen (Surface Highlight)
```css
--cp-sheen: linear-gradient(165deg, rgba(255,255,255,0.10) 0%, rgba(255,255,255,0.02) 38%, rgba(255,255,255,0.05) 100%);
```

### Rim Gradient (Border Highlight)
```css
--cp-rim-gradient: linear-gradient(140deg, rgba(255,255,255,0.30), rgba(255,255,255,0.06) 40%, ...);
```

### Aurora (Brand Gradient)
```css
--cp-aurora: linear-gradient(120deg, #6f9cff 0%, #a074ff 48%, #ff6aa8 100%);
```

---

## Animation

### Defined Keyframes
- `cp-fade-in`: Opacity 0→1, 0.18s
- `cp-pop-in`: translateY + scale, 0.22s cubic-bezier
- `cp-live-pulse`: Opacity pulse, 1.4s infinite

### Motion Preferences
- `@media(prefers-reduced-motion: reduce)`: Disables transitions
- `.motion-off` class: User-controlled motion disable
- `.no-glow` class: Disables glow effects

---

## Tailwind Integration

Tailwind is **scoped** to prevent collisions with the hand-written CSS:
- `prefix: 'tw-'`: All generated classes prefixed
- `preflight: false`: No base reset (app's own reset stays)
- `important: '.cp-tw'`: Utilities only win inside the scoped subtree
- `content`: Only channel/player components are scanned

---

## Status: IMPLEMENTED

The design system is comprehensive and well-architected. It provides consistent tokens, materials, and components. However, visual regression testing (screenshots at multiple viewport sizes) could not be performed due to the lack of a browser in the sandbox.
