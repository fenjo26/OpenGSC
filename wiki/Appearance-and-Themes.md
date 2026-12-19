# Appearance and Themes

**Settings → Preferences → Appearance** changes how OpenGSC looks: the theme, day or night, the colours of the four Search Console metrics, and a colour-blind safe palette. Every change applies to the whole app at once — no reload, no save button.

The choice is stored in the browser, like the language. Each device and each browser keeps its own look, and teammates are not affected.

![Settings → Preferences → Appearance](https://raw.githubusercontent.com/fenjo26/OpenGSC/main/screenshot/settings-appearance-themes.png)

## Themes

Ten themes, each with a **light and a dark half**. The theme picks the colour scheme — background, cards, buttons, the header and the colours of the charts; the mode (below) picks which half you see. Switching day and night never throws your theme away — Orbitra at night is Orbitra's graphite, not the default dark.

| Theme | Light half | Dark half |
|---|---|---|
| **OpenGSC** | Apple-style parchment, action blue | Pure black, bright blue (the default) |
| **Orbitra** | Orbitra's own: light grey, coral accent | Graphite, coral accent |
| **Cobalt** | Signal blue on white | Signal blue on deep black |
| **Indigo** | Violet-blue on a clean light canvas | Violet-blue on deep indigo |
| **Canary** | Ink-black buttons on white | Canary yellow on warm charcoal |
| **Parchment** | Warm cream, ink-black buttons | Ink-black canvas, cream accents |
| **Forest** | Deep green and mint | Pine night, emerald accent |
| **Neon** | Ink-black text, vivid lime | Absolute black, lime |
| **Terminal** | Green ink on printout paper | Phosphor green with scanlines and a CRT vignette |
| **Aurora** | Icy sky with a soft drifting glow | Cold light drifting over deep navy, a glow under the header |

The themes come from [Orbitra](https://github.com/fenjo26/Orbitra.link), the traffic tracker from the same author. Terminal and Aurora carry an effect of their own (marked *effects* in the picker); Aurora's drift stops when the system asks for reduced motion.

![Every theme on a site chart, light half and dark half](https://raw.githubusercontent.com/fenjo26/OpenGSC/main/screenshot/themes-gallery.jpg)

On themes with a light accent — Canary at night, Neon, Parchment at night — text on buttons turns dark automatically, so it stays readable.

## Mode: dark, light or auto

| Mode | What you see |
|---|---|
| **Dark** | The dark half of the theme, always |
| **Light** | The light half, always |
| **Auto** | Follows the operating system and switches live — when macOS or Windows turns dark in the evening, OpenGSC does too, without a reload |

The 🌙 switch in the profile menu sets Dark or Light directly and leaves Auto; pick Auto again in Settings to go back. A fresh install starts in Dark.

## Metric palette

The four Search Console metrics — clicks, impressions, CTR, average position — have the same colour on every screen: dashboard cards, site charts, Bing / Yandex views, candles, table headers. Growth and decline (the ▲ / ▼ changes, candle colours, rank moves) have a colour pair of their own.

- **Theme colours** (default) — each theme has its own four: clicks take the theme's accent, as in Orbitra (coral in Orbitra, phosphor green in Terminal, canary yellow in Canary at night), and the other three are chosen to sit with it. The OpenGSC theme keeps blue, purple, green and amber. Growth stays green and decline red in every theme.
- **Colour-blind safe** — the Okabe–Ito palette, which stays distinguishable under protanopia, deuteranopia and tritanopia. Growth turns blue and decline vermillion (green against red is exactly the pair red-green colour blindness cannot tell apart), and the CTR and position lines get their own dash pattern, so no line is told apart by colour alone.

![The colour-blind safe palette](https://raw.githubusercontent.com/fenjo26/OpenGSC/main/screenshot/settings-appearance-colorblind.png)

### Your own colours

**Metric colours** lets you pick any colour for any metric — from the swatches or any colour at all. Your pick replaces the theme's colour everywhere and stays when you switch themes. **Reset to palette** brings the theme's colours back; choosing a palette also clears your picks. The colour-blind safe palette wins over every theme's own colours.

## Preview and "View as"

The preview on the right shows metric cards and a chart in your current settings. **View as** simulates how it reads with protanopia, deuteranopia, tritanopia or no colour vision at all. Only the preview is filtered — your settings stay as they are.

This is the quickest way to see why the colour-blind palette exists: in the standard palette seen with deuteranopia, clicks and impressions merge into one blue and growth and decline into one yellow.

![The standard palette seen with deuteranopia](https://raw.githubusercontent.com/fenjo26/OpenGSC/main/screenshot/settings-appearance-deuteranopia-preview.png)

## Notes

- Client reports and share links keep their own branding (Settings → Preferences → report branding); the theme only changes your own screen.
- The settings live in `localStorage` (`theme` and `opengsc_appearance`). Clearing site data brings back the defaults.
