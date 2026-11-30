# Form Palette Lab

A small in-browser tool for designing Pokémon form recolours for Cobblemon.

Open the Cobblemon jar (or a few PNGs), pick a species, and build a recolour out of simple rules that run
top to bottom, like layers. Each rule picks some pixels (by colour group, hue, saturation, brightness, or
"whatever's left") and does something to them (paint, colourise, gradient map, hue shift, glow, and more).
Presets include Dusk, Main / second / accent, Silver + glow, Hue rotation, Channel swap, and Negative.

- **Everything stays on your computer.** The jar is read inside your browser and never uploaded.
  This page contains no Cobblemon assets; each person opens their own jar.
- **See it in game:** "Add to pack", then "Download pack", gives you a resource pack. Put it in
  `.minecraft/resourcepacks`, turn it on, and normal (non-shiny) Pokémon of those species show your colours.
- **Save rules** writes a small `.json` file you can load again later (or in the Python version of the lab).

Works in current Chrome, Edge, Firefox, and Safari. It's a single `index.html` with no build step.
