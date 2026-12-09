# inline-css benchmark

App Router fixture used to measure `experimental.inlineCss`:

- static routes (`/`, `/products`, `/blog`, `/about`) and dynamic routes (`/products/[id]`, `/dynamic-classes`)
- root layout with global CSS + Tailwind v3, nested layout (`(shop)`) with a CSS module
- CSS modules shared between routes (`card`), client component with state styles (`counter`)
- `next/dynamic` component (`chart`), Suspense streamed server component (`reviews`)
- `loading.tsx` / `error.tsx` CSS, media/container queries, `:hover`/`:focus-visible`, keyframes
- a global stylesheet imported by a page (`order.css`) to verify cascade order
- class names that only exist at runtime (`/dynamic-classes`: CMS data read with `fs`,
  string concatenation) to verify the deferred full stylesheet

Every CSS file gets a unique `outline-color` on `.check`, so the runner can verify
with `getComputedStyle` that each element is styled, both on first load and after
client navigation.

## Run

```sh
# uses packages/next/dist of this repo
node scripts/run.mjs --label D                 # inlineCss: true (all optimizations)
node scripts/run.mjs --label A --inline 0      # inlineCss: false
node scripts/run.mjs --label dev --dev         # next dev: style/navigation checks only

# switch single optimizations off (environment variables of `next build` and `next start`)
NEXT_INLINE_CSS_PRUNE_MODULES=0 NEXT_INLINE_CSS_RENDERED_SUBSET=0 node scripts/run.mjs --label C

# another `next` build: copy this folder somewhere, link its node_modules/next
# (plus react, react-dom, tailwindcss, postcss, typescript) to that build, then
node scripts/run.mjs --label B --app /path/to/copy

node scripts/compare.mjs A B C D               # -> results/report.md
```

`node scripts/generate-css.mjs` regenerates the CSS files.

## Checking any app

`scripts/check-app.mjs` works against any running app (`next build && next start`):

```sh
node scripts/check-app.mjs --url http://localhost:3000 --routes / /products /blog
```

It reports inline CSS size, filtered stylesheets, CSS text leaking into Flight/RSC data,
duplicate stylesheets, console/hydration errors and "first paint misses" (classes
in the DOM that only the full, deferred stylesheet styles).

Measured by `run.mjs` per route: HTML (raw/gzip/brotli), inline `<style>` bytes,
inlined Flight data (`self.__next_f`) and how much CSS text it contains, RSC
navigation/prefetch payloads, CSS received vs. CSS that belongs to other routes,
stylesheet and CSS script transfers recorded by Chrome DevTools Protocol,
CSS coverage, FCP/LCP medians, and startup long-task blocking from FCP through
the network-idle sample. It also checks styles with and without JavaScript, duplicate
stylesheets and console errors (incl. hydration) during client navigation.
FCP/LCP are measured against a local `next start` and are only useful for relative
comparison.
