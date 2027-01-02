---
"@storyshelf/core": patch
---

Fixed: an attempt-log write that fails is reported by the run that wrote it

Log lines of a running capture are written in the background. A failed write is now kept and thrown by
the run itself when it ends, and the lines after it are skipped.
