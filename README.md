# Form Palette Lab

A small in-browser tool for designing Pokémon form recolours for Cobblemon.

Open the Cobblemon jar (or a few PNGs), pick a species, and build a recolour out of simple rules that run
top to bottom, like layers. Each rule picks some pixels (by colour group, hue, saturation, brightness, or
"whatever's left") and does something to them (paint, colourise, gradient map, hue shift, glow, and more).
Presets include Dusk, Main / second / accent, Silver + glow, Hue rotation, Channel swap, and Negative.

- **Add-ons:** open Cobblemon plus any add-on mods, resource packs, or datapacks together. They're layered like
  in game, so add-on Pokémon show up in search and can use Cobblemon's models and animations.
- **Remembers your jars and rules** on that device, so they're ready when you come back. Untick "remember jars"
  to stop (and clear the saved copies).
- **Everything stays on your computer.** The jar is read inside your browser and never uploaded.
  This page contains no Cobblemon assets; each person opens their own jar.
- **See it in game:** "Add to pack", then "Download pack", gives you a resource pack. Put it in
  `.minecraft/resourcepacks`, turn it on, and normal (non-shiny) Pokémon of those species show your colours.
- **3D preview:** with the jar open, the Pokémon's real model is shown with your recolour on it, in any of its
  poses, with its animation. Drag to turn, scroll or pinch to zoom, and hold a button to compare with the original.
- **Where on the body:** rules can pick pixels by body part (head, ears, neck, body, arms, legs, tail, wings,
  fins, or words in the model's part names), by height on the model, or in stripes up the body. It's worked out
  from the 3D model, so it needs the Cobblemon jar.
- **Pin up to 5 other Pokémon** under the main 3D view to see how the same rules (and their own exceptions)
  look on them. Click a pinned Pokémon, or a name in the Exceptions list, to open it.
- **Works on phones** as well as computers.
- **Per-Pokémon exceptions:** switch "Editing" to "just <Pokémon>" (or "just <one form>", like one Furfrou trim) and any change (a tolerance, a colour, a
  rule turned off, or a rule of its own) applies to that Pokémon only. Saved in the same rules file.
- **Conditional colours:** any rule colour (and each gradient colour) can come from the Pokémon's primary or
  secondary type, egg group, generation, its own main colour, or the opposite of it, using editable colour
  tables. Types, egg groups, and generation are read from the species data in the jars (regional forms included).
- **Save rules** writes a small `.json` file you can load again later (or in the Python version of the lab).

Works in current Chrome, Edge, Firefox, and Safari. It's two files, `index.html` and `view3d.js`, with no build step and no libraries.
