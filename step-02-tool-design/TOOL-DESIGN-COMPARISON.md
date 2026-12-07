# Delete tool: bad vs good

The bad example is an inert mock in `src/examples/bad-delete.ts`; it has no KV access and is never imported or registered by the server. The real tool is `delete_note` in `src/index.ts`.

| Aspect | Bad example | Good server tool | Why the good design helps |
| --- | --- | --- | --- |
| Name | `do_it` | `delete_note` | Matches a sales rep's request to delete a note and names the action and object. |
| Description | Absent | Permanently deletes one note by ID; points to `list_notes` and `get_note`; excludes edits and bulk deletion. | Helps the model distinguish deletion from reading, editing or browsing. |
| Input schema | `z.object({ value: z.string() })`; accepts empty text or arbitrary strings. | `z.object({ id: idSchema })`; required UUID with a parameter description. | Tells the model which value to supply and rejects malformed IDs before storage access. |
| Annotations | Absent | `readOnlyHint: false`, `destructiveHint: true`, `openWorldHint: false`. | Helps hosts recognize a destructive write within the notes system; these hints do not enforce permission checks. |
| Error message | `isError: true`, text: `Failed`. | Missing note: "No note has that ID (...)"; suggests `list_notes` and retrying with the right ID. Invalid ID: explains that a UUID from `list_notes` is needed. | Gives the model a concrete way to recover instead of guessing or repeating the same failure. |

For "delete the note about Ali," the good contract makes the action clear and explains how to find the ID when it is unknown. The vague example offers no clue about what it deletes or what `value` means.

Clear names and descriptions reduce selection ambiguity; precise schemas reduce bad arguments, and useful errors support a corrected retry. These are design reasons to expect more correct calls, not a measured success-rate claim; compare both designs in a separate, non-destructive evaluation to measure the difference.
