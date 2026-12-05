---
"@storyshelf/runner": patch
---

Fixed: Chromium captures no longer keep stale pixels when a web font swaps in late

Chromium now launches with `--disable-partial-raster`, so a screenshot's pixels all come from the final frame. Before, when a story's text was painted in a fallback font and the web font arrived afterwards, a pixel just outside the re-rastered area could keep the fallback glyph's colour fringe (with LCD text). Two fresh captures of the same story could then differ by a few pixels, depending on timing. A baseline taken from such a capture may differ once after upgrading.
