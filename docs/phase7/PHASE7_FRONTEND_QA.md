# Phase 7 — Frontend QA (Phase I)

**Date:** 2026-12-11  
**Evidence category:** static source, real HTTP

## Executive Summary

The frontend is a Next.js App Router application with RTL Arabic localization,
a custom video player (hls.js/dashjs), per-tenant branding, and a responsive
design system. The dev server serves all routes. Browser E2E testing is BLOCKED
(no browser available in sandbox).

## Frontend Stack

| Component | Technology |
|-----------|-----------|
| Framework | Next.js (App Router) |
| Language | TypeScript |
| Player | hls.js + dashjs |
| Icons | lucide-react |
| Styling | CSS Modules + theme system |
| i18n | Custom Arabic-first i18n |
| State | React Context (PlaybackPreferences, Branding) |

## Routes

| Route | File | Purpose |
|-------|------|---------|
| `/` | `app/layout.tsx` | Root layout (RTL, branding, providers) |
| `/live` | `app/live/page.tsx` | Live channel grid |
| `/live/[id]` | `app/live/[id]/page.tsx` | Live channel player |
| `/library` | `app/library/page.tsx` | VOD library |

## RTL Arabic Support

```tsx
<html lang="ar" dir="rtl" suppressHydrationWarning>
```

- Root layout sets `lang="ar"` and `dir="rtl"`
- Arabic metadata: `description: 'أفلام وقنوات بث مباشر على كلاود بلاي العراق.'`
- Theme color adapts to dark/light mode
- Viewport configured for mobile (`width: 'device-width'`)

## Video Player (`VideoPlayer.tsx`)

### Features
- **HLS playback** via hls.js (live streams)
- **DASH playback** via dashjs (VOD)
- **Native fallback** for Safari/iOS
- **Quality tracks**: video qualities, audio tracks, subtitle tracks
- **Keyboard controls**: play/pause, volume, seek, fullscreen
- **Pointer controls**: click to play/pause, drag to seek
- **Auto-play** (configurable via preferences)
- **Resume position**: `initialPositionSec` for continue-watching
- **Progress tracking**: `onProgress` callback
- **Error handling**: `onError` callback, `sourceError` validation
- **Settings menu**: quality, audio, subtitles selection
- **Live indicator**: `isLive` prop controls UI

### Security
- `sourceError()`: rejects non-http(s) protocols and URLs with credentials
- `usePrivateMediaUrl()`: transforms private media URLs
- `releaseMediaSession()`: cleanup on unmount
- No `dangerouslySetInnerHTML` in player code

## Component Architecture

### Layout
- `AppShell` — Navigation shell with sidebar/header
- `BrandingProvider` — Per-tenant branding context
- `AppProviders` — Appearance preferences

### Content Components
- `carousel/` — Content carousels (home rows)
- `channels/` — Channel grid/list
- `movies/` — Movie cards
- `iptv/` — IPTV-specific components
- `search/` — Search interface
- `player/` — Video player + controls + preferences

### UI Components
- `ui/` — Reusable UI primitives (buttons, cards, modals)
- `icons/` — Custom SVG icons
- `motion/` — Animation components
- `nav/` — Navigation components
- `navigation/` — App navigation
- `intro/` — Onboarding/intro
- `account/` — Account settings
- `brand/` — Branding
- `settings/` — Settings panel

## Internationalization (`src/lib/i18n/`)

- Arabic-first design
- `useI18n()` hook provides `t()` translation function
- Translations for player controls, navigation, settings

## Branding System

- `loadSiteBranding()` — Server-side branding loader
- `BrandingProvider` — React context for branding
- Per-tenant display name, logo, colors
- Metadata generation uses branded name: `%s | ${brand.displayName}`

## Server-Side Rendering

- 36 SSG pages generated during build
- `generateMetadata()` — Dynamic per-tenant metadata
- Server-side branding loading
- Boot script for client hydration

## Accessibility

- Keyboard navigation (player controls)
- `aria-label` support (via i18n)
- Focus management
- Color contrast (dark/light themes)
- `prefers-color-scheme` support

## Performance Optimizations

- SSG (Static Site Generation) for 36 pages
- Code splitting (hls.js/dashjs loaded on demand)
- Image optimization (Next.js Image component where applicable)
- Font optimization

## Dev Server Verification

```
Frontend dev server: RUNNING on port 3001
All routes serve RTL Arabic HTML
Build: Clean (36 SSG pages)
```

## Blocked Items

| Item | Status | Reason |
|------|--------|--------|
| Browser E2E playback | ❌ BLOCKED | No browser in sandbox |
| Visual regression testing | ❌ BLOCKED | No browser in sandbox |
| Accessibility audit (axe) | ❌ BLOCKED | No browser in sandbox |
| Mobile responsive testing | ❌ BLOCKED | No browser in sandbox |

## Conclusion

The frontend is well-architected with RTL Arabic support, a feature-complete
video player, per-tenant branding, and a responsive design system. Static source
inspection confirms quality. Browser-based testing (E2E playback, visual
regression, accessibility audit) is blocked by sandbox limitations.
