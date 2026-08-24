---
"@packall/web": patch
---

Fix two alignment faults in the runner's rail.

The actions bar is `sticky` to the foot of a column that has `py-6`, and sticky sticks to
the scrollport's content edge — so the bar stopped 24px short of the bottom and the artifact
list scrolled visibly through the strip underneath it.

The artifact panel's `clear` button sat on a different baseline from the count beside it.
Both boxes were centred; the button was drawn in the default sans at `text-sm` while
everything else on that rule is mono at `text-xs`, which put the two baselines 1.6px apart.
