# PR #11 reviewer fixes — 17 December 2026

Base: 3ee17c287e128ae8a9b9f60dca148f683e54b115.

- Highlights now uses `highlightSegments`, avoiding reinterpretation of the old `trimSegments.segment` object as an array during n8n parameter loading. Legacy saved workflows load, including disabled nodes. The previously broken segment definition is not silently executed: users must configure 2–10 segments in the new field before executing Highlights. Existing workflow JSON is not rewritten by this patch.
- Audio, AI Resize and unified video failure items carry the top-level n8n error marker, preserving their JSON recovery information and item pairing.
- Trim, Crop, Compress, Fit and legacy Text-to-Video convert mapped decimal strings before existing bounds validation. Empty text, booleans, arrays, objects, nondecimal strings and nonfinite values remain invalid. Optional absent sizing stays absent.
- Shared HTTP status extraction recognizes actual NodeApiError `httpCode` strings as well as transport status codes. All 16 affected polling loops retry early 404s within existing bounds/delays; processing recovery emits `not_found`. No POST resubmission is introduced.
- All four upload helper entry points delegate to one multipart implementation, rejecting control characters in names, filenames and content types, escaping quotes/backslashes and preserving binary bytes.

Validation: build and lint passed; 652 local/mock regressions passed. Tests use actual NodeApiError instances for early 404s across all affected polling paths and retrieval. Multipart attacks cover all four exports. Error marker regressions cover the three affected nodes. Mapped numeric strings reach numeric request bodies.

Packaged validation: the npm archive was loaded with n8n 2.45.6 in a disposable network-disabled container. Three compatibility checks passed using its installed n8n-workflow: legacy Highlights parameter loading, numeric input guards, actual NodeApiError status recognition. This is packaged/runtime compatibility evidence, not live Picsart output verification or a full engine routing execution. No paid requests, live workflows or account changes.

Publication: not published. Push to PR #11 preserves its normal review/CI requirements.

## Native error-output follow-up

Actual n8n 2.45.6 workflow execution revealed that `normalizeNodeErrors` replaces an error item's JSON with `{error: item.error.message}` before branch routing. The marker fix correctly routed errors, but recovery fields in JSON alone did not survive. Audio and unified video now include the saved task ID and recovery instructions in the top-level error message. AI Resize includes all accepted task receipts and a no-resubmission instruction there as well. Normal continue-on-fail JSON fields remain available when the runtime preserves them; error-branch consumers on 2.45.6 should use the retained error message.

`validate-native-error-routing.py` executes three inactive packaged-node workflows in an isolated network-disabled n8n 2.45.6 container with synthetic OAuth credentials and failed fixture jobs. All passed: Audio retrieval, AI Resize generation/polling, unified video retrieval. In each case the success branch did not execute, the failure branch executed, and its message retained the accepted task ID and no-resubmission instruction. Request counts were GET only for retrieval and exactly one POST plus polling for resize. No live requests or credits. The full 652-test regression suite, build and lint also passed after this follow-up.
