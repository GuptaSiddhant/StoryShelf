---
"@storyshelf/app": patch
"@storyshelf/core": patch
---

Changed: the review page swaps only the comparison on a click or verdict, fast on large builds (#1492)

Selecting a snapshot (a filmstrip item, previous/next, `j`/`k`) now swaps `#review-canvas` in place, plus the filmstrip sections it left and entered, out of band. It no longer reloads and re-renders the whole page. An approve or reject swaps the next snapshot the same way, plus the header and the filmstrip's counts. The split loader reads the snapshot list as a summary and only the touched sections in full (new `SnapshotModel.listByIds`). Past 150 filmstrip items, only the selected component's section lists its snapshots, and the others load when opened. A reload, a deep link or a click without JavaScript still gets the whole page on the same snapshot. At 4,450 snapshots a click went from about 0.9 s and 1.6 MB of HTML to about 40 ms and 44 KB.

Schema: none
