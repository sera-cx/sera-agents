---
name: Sera
description: On-chain FX settlement for stablecoins, and Sera, the AI that moves money for you.
colors:
  sera-green: "#00D26A"
  sera-deep: "#1B7A3F"
  bright-green: "#00E676"
  mint: "#59E39A"
  black: "#000000"
  paper: "#FFFFFF"
  paper-warm: "#FAF7EE"
  rule: "#E5E7E0"
  ink: "#0B1426"
  ink-muted: "#455067"
  ink-subtle: "#9DA4B3"
  field-ink: "#06120C"
  field-card: "#08150E"
  signal: "#E35420"
typography:
  display:
    fontFamily: "IBM Plex Sans, ui-sans-serif, system-ui, sans-serif"
    fontWeight: 600
    letterSpacing: "-0.03em"
  body:
    fontFamily: "IBM Plex Sans, ui-sans-serif, system-ui, sans-serif"
    fontWeight: 400
  label:
    fontFamily: "IBM Plex Mono, ui-monospace, SFMono-Regular, Menlo, monospace"
    fontWeight: 500
    letterSpacing: "0.14em"
  numeric:
    fontFamily: "IBM Plex Mono, ui-monospace, SFMono-Regular, Menlo, monospace"
    fontWeight: 500
    fontFeature: "\"tnum\" 1"
  emphasis:
    fontFamily: "Instrument Serif, Georgia, serif"
    fontWeight: 400
  field-data:
    fontFamily: "Chivo Mono, IBM Plex Mono, ui-monospace, monospace"
    fontWeight: 800
    letterSpacing: "-0.02em"
  field-label:
    fontFamily: "Chivo Mono, IBM Plex Mono, ui-monospace, monospace"
    fontWeight: 700
    letterSpacing: "0.16em"
rounded:
  sm: "8px"
  md: "12px"
  lg: "14px"
  pill: "9999px"
components:
  button-primary:
    backgroundColor: "{colors.sera-green}"
    textColor: "{colors.field-ink}"
    rounded: "{rounded.pill}"
  button-primary-hover:
    backgroundColor: "{colors.sera-deep}"
    textColor: "{colors.paper}"
  card:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
  field-card:
    backgroundColor: "{colors.field-card}"
    textColor: "{colors.paper}"
    rounded: "{rounded.lg}"
---

# Design System: Sera

Source: the official brand kit at https://sera.cx/brand (Brand Kit v1, Style Guardrails PDF, Green Field guide v1.0). Logo files are in `brand/`. Where this file and the brand kit disagree, the brand kit wins. Product context is in `PRODUCT.md`.

## Overview

**Creative North Star: "Green is the field"**

Sera is money infrastructure that feels alive. Two surfaces carry the brand. The **product surface** is clean white paper with deep navy ink, hairline rules and Sera green for action and live signals. The **Green Field** is the house style for showing numbers: Sera green owns the whole background, near-black data cards float on it, and figures are white monospace.

The brand rejects the generic AI-tool look: cream paper with black text and a little green trim, blue or purple gradients, numbers set in body sans. If a screen could belong to any fintech, it isn't Sera yet.

**Key Characteristics:**
- IBM Plex Sans for all words, IBM Plex Mono for every number, label and code.
- Sera green (#00D26A) is the one brand colour. Navy ink, not black, for text.
- Instrument Serif appears only as italic emphasis, never on data.
- The only non-green colour is Signal (#E35420), used almost never.

## Colors

One green family, held by a deep navy ink and pure white.

### Primary
- **Sera Green** (#00D26A, oklch(0.745 0.185 155)): brand primary, primary actions, live signals, the Green Field background.
- **Sera Deep** (#1B7A3F, oklch(0.58 0.175 155)): hover and pressed states, depth, lowest chart segment.
- **Bright Green** (#00E676): tickers, highlights and "alive" accents on dark cards.
- **Mint** (#59E39A): tertiary chart accent, a lighter note inside the green family.

### Neutral
- **Paper** (#FFFFFF): page background.
- **Paper Warm** (#FAF7EE): cream editorial surface for long-form reading only. Never a stat-card background.
- **Rule** (#E5E7E0): hairline borders and dividers.
- **Ink** (#0B1426): primary text, deep navy.
- **Ink Muted** (#455067): secondary text.
- **Ink Subtle** (#9DA4B3): tertiary text, placeholders. Not for body copy on white (fails contrast).
- **Field Ink** (#06120C): text and logo on green; the darkest tone.
- **Field Card** (#08150E): data-card surface floating on the green field.
- **Black** (#000000): logo variants only.

### Alert
- **Signal** (#E35420): alerts and "don't" markers only. The one non-green.

### Named Rules
**The Green Field Rule.** When showing Sera's numbers to the outside world (social cards, launch graphics, metric screens), green fills the background edge to edge. Green is never demoted to a thin accent or border there.

**The No Off-Brand Hue Rule.** No blues, purples or off-brand gradients. Status colours other than green use Signal sparingly.

**The White-on-Green Rule.** Text on Sera green is Field Ink, not white (white on #00D26A fails contrast).

## Typography

**Sans:** IBM Plex Sans for display headlines, body copy and all UI. **Mono:** IBM Plex Mono for eyebrows, numerics, labels and code. **Emphasis:** Instrument Serif, italic only, applied through the global `<i>`/`<em>` rule. On Green Field graphics, Chivo Mono is the spec for data and labels.

### Hierarchy
- **Display** (IBM Plex Sans, tight tracking around -3%): headlines.
- **Body** (IBM Plex Sans 400): all copy, sentence case, short.
- **Label** (IBM Plex Mono, UPPERCASE, +14 to 20% tracking): eyebrows, section labels, field labels.
- **Numeric** (IBM Plex Mono, tabular figures): every amount, rate, balance and percentage.
- **Field Data** (Chivo Mono 800, -2% tracking, white on Field Card): headline figures on Green Field.

### Named Rules
**The Mono Number Rule.** Every figure, ticker, amount and label is monospace. Numbers never sit in the body sans.

**The Serif Restraint Rule.** Instrument Serif is italic emphasis only. Never on a stat card, button or number.

## Shapes

Observed on sera.cx (not in the brand kit): 8px small controls, 12px cards (`rounded-xl`), 14px larger panels, pill for buttons, chips and avatars.

## Components

The brand kit does not define UI components. These are a starting point built from its tokens; refine them with `/impeccable document` once Sera AI web ships.

- **Primary button:** pill, Sera Green fill, Field Ink label; hover Sera Deep with white label.
- **Card:** white, 12px radius, 1px Rule border, Ink text.
- **Data card (signature):** Field Card on Sera Green, one white mono figure per card, at most two supporting stats, slim footer bar, single-colour wordmark in the footer.
- **Mark tile:** the favicon and app icon; always Sera green, never recoloured.

## Do's and Don'ts

### Do:
- **Do** use the logo variant that best contrasts with the surface: green on white, green on black, black on white, white on black.
- **Do** respect logo clearspace.
- **Do** let green own the background on Green Field graphics, with near-black cards and white figures.
- **Do** keep every figure, ticker and label in mono.
- **Do** keep one mono number per data card, two supporting stats at most.

### Don't:
- **Don't** stretch, squish, outline or drop-shadow the logo.
- **Don't** recolour the logo outside black, white and Sera green, or set the wordmark in flat black.
- **Don't** place green-on-green or white-on-light logos, or the two-tone logo on green.
- **Don't** put data on cream paper with black text (the generic AI-tool look).
- **Don't** introduce blues, purples or off-brand gradients.
- **Don't** crowd a card with three or more stats or a paragraph.
- **Don't** use a serif on a stat card.
