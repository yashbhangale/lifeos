# Icons

`icon.svg` and `maskable.svg` are the sources. Chrome installs a PWA from an SVG
icon, but Android's launcher and the install prompt look better with real PNGs,
so generate them once:

```bash
for s in 192 512; do rsvg-convert -w $s -h $s public/icons/icon.svg -o public/icons/icon-$s.png; done
rsvg-convert -w 512 -h 512 public/icons/maskable.svg -o public/icons/maskable-512.png
```

With ImageMagick instead of librsvg:

```bash
magick -background none public/icons/icon.svg -resize 192x192 public/icons/icon-192.png
magick -background none public/icons/icon.svg -resize 512x512 public/icons/icon-512.png
magick -background none public/icons/maskable.svg -resize 512x512 public/icons/maskable-512.png
```

The manifest lists the PNGs alongside the SVG. Until they exist the app still
installs — browsers skip icon entries they can't fetch — so this is optional
polish, not a blocker.
