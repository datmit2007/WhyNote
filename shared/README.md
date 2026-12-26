# Cross-device contract

A .wnote is a ZIP containing UTF-8 page.json (version 1) and media/<file>. Preserve unknown fields. Page ID survives renames. Item IDs are unique within a page. For older notes establish one common snapshot before independent edits. Migrate missing IDs on read and persist with the next normal save.

Use logical units from the top-left of the writing surface, x right and y down. Exclude the title area. One unit equals one CSS pixel at Windows 100%. Store unscaled coordinates. The writing guides are at x = 41 and 1156.4. Ink paths are local to item origin. Preserve layer order, text baselines and wrap offsets (UTF-16). Keep editable paths alongside any platform-specific ink cache.

## Proposed LAN exchange

1. Pair devices explicitly. Use authenticated encrypted local connections. Exchange page ID and last mutually acknowledged revision when the page opens or a peer returns.
2. With a shared revision, exchange JSON patches from delta(). put carries complete changed objects, remove carries IDs. Send order only for changed stacking and paper only if edited. Request missing media separately by immutable file ID.
3. Validate payloads and size limits before merging. Stage media and the merged page together. Write atomically before acknowledging a new shared revision. Retain unacknowledged local edits across disconnects.
4. On a conflict or missing common base keep both copies for reconciliation. Never resolve by device clock. On first pairing transfer a complete snapshot to an empty peer.

sync.mjs is a reference for merging two snapshots. Discovery, pairing, networking and durable revision tracking are pending. Run `node shared/sync.test.mjs` with Node 24.
