# Native audio completion smoke tests

`scripts/validate-native-audio.py` imports the supplied npm tarball into an isolated n8n container and executes the actual audio node through n8n's workflow engine. This complements the mocked-context unit tests; it is not a live Picsart API or OAuth consent test.

Prerequisites: Python3, Docker, a candidate tarball, and an existing local Docker image with `n8n` on PATH and its modules at `/usr/local/lib/node_modules/n8n/node_modules`. The test does not install an image. Our verified runtime was n8n2.45.6; the output records the image digest, actual runtime version and tarball SHA-256.

Build and pack the candidate using the normal repository checks, then run each case with its own evidence output:

```sh
python3 scripts/validate-native-audio.py --archive /absolute/path/candidate.tgz --image YOUR_LOCAL_N8N_IMAGE --case completed --output /tmp/audio-completed.json
python3 scripts/validate-native-audio.py --archive /absolute/path/candidate.tgz --image YOUR_LOCAL_N8N_IMAGE --case mismatched --output /tmp/audio-mismatched.json
python3 scripts/validate-native-audio.py --archive /absolute/path/candidate.tgz --image YOUR_LOCAL_N8N_IMAGE --case failed --output /tmp/audio-failed.json
python3 scripts/validate-native-audio.py --archive /absolute/path/candidate.tgz --image YOUR_LOCAL_N8N_IMAGE --case missing-media --output /tmp/audio-missing-media.json
python3 scripts/validate-native-audio.py --archive /absolute/path/candidate.tgz --image YOUR_LOCAL_N8N_IMAGE --case service-unavailable --output /tmp/audio-service-unavailable.json
```

Every run uses a unique disposable container, temporary database, inactive workflow, synthetic OAuth credential and `--network none`. A test-only HTTPS adapter routes the expected Picsart host to a loopback fixture server. The packaged node, credential helper and polling code remain unchanged. The fixture URL is deliberately non-live. No real account, media, credit balance or environment secret is required. Cleanup runs even when assertions fail.

Assertions cover exactly one submission followed by two result reads, at least1.9seconds between polling requests, bearer/header injection from the synthetic credential, request parameter mapping, full-envelope preservation, final URL mapping and paired-item linkage. Negative cases must preserve the accepted task ID, suppress final URLs and instruct recovery without resubmission. The FAILED and missing-media envelopes are deliberate synthetic cases. The service-unavailable case returns HTTP 503 on the second result read and verifies that n8n preserves the accepted task ID without another submission. n8n normalizes the HTTP error to “Service unavailable”. After acceptance, the node replaces n8n's generic automatic-retry hint with saved-task recovery guidance; the native test asserts the unsafe hint is absent. The provider error classification remains visible.

These checks do not prove real token refresh, provider availability, provider-side task expiry or retention, video-node behavior, UI rendering, or public-package deployment. Run the other regression and live-validation checks separately. Do not point the test at a production database or supply production credentials.

## Normal stop-on-error behavior

Add `--stop-on-error` to a failure case to validate the default workflow failure path instead of continue-on-fail output. The test requires a nonzero execution exit, workflow error status, preserved task ID and recovery instructions in the error description, original item index, and no successful node output. It also verifies the same single submission/two result reads. The completed case cannot be used with this flag.

## Full polling limit

Use `--case pending-expiry` to exercise the unmodified production limit of 300 result reads with the real two-second polling delay. Allow about ten minutes; the harness grants the execution twelve minutes and the disposable container fifteen minutes. It does not shorten the node's timeout, replace its timer, or access the network.

The fixture remains IN_PROGRESS throughout. Assertions require exactly one POST and 300 GETs, at least 598 seconds between first and last result reads, at least 1.9 seconds between each pair of reads, no final media output, and a preserved task ID with explicit recovery instructions. The command exits only after the native execution has returned and these assertions pass. This proves polling-limit exhaustion against a synthetic service, not provider-side task retention or expiry.

## Unified video operations

The same isolated transport harness supports `--media video`. It executes the packaged PicsartGeneration `modelVideo` operation with Seedance2.5 parameters, OAuth,480p/draft=true and a synthetic completion URL. It checks the draft Drive options, request mapping, full-envelope/metadata preservation and completed media outputs. The package itself remains unmodified.

```sh
python3 scripts/validate-native-audio.py --media video --case completed --archive /absolute/path/candidate.tgz --output /tmp/video-completed.json
python3 scripts/validate-native-audio.py --media video --case service-unavailable --stop-on-error --archive /absolute/path/candidate.tgz --output /tmp/video-service-unavailable.json
python3 scripts/validate-native-audio.py --media video --case pending-expiry --poll-checks 2 --archive /absolute/path/candidate.tgz --output /tmp/video-expiry.json
```

`--poll-checks` exercises the new video's supported user-selected limit without patching the node. A two-check run proves that configured limit, not exhaustion of the default300-check limit. Audio still uses its fixed300-check production limit; the harness rejects a different value for audio. Video failures and task-ID mismatch are synthetic fixtures. These checks do not prove live generation, token refresh or provider availability.

The `submission-unavailable` case returns a synthetic HTTP 503 from POST before
any task ID reaches the node. Run it with both `--media audio` and `--media video`,
and with/without `--stop-on-error`. It verifies exactly one POST and no GET/retry,
unknown submission status (not a fabricated task ID), preserved provider error,
and guidance against duplicate generation. These are network-disabled fixture
checks, not evidence that a real provider accepted or charged a failed request.

The `transport-recovery` case destroys the socket on the second result GET.
Both node families must complete on the next GET, keep the two-second spacing,
and make exactly one POST. Production handling allows at most two transport
retries in total, counted within the configured result-check limit. Only
ECONNABORTED, ECONNRESET, ETIMEDOUT and EAI_AGAIN qualify; HTTP, authentication,
billing, rate-limit and certificate failures are not retried by this logic.

The audio-only `invalid-integer` case imports a Qwen speech node with seed0.5.
Run with and without `--stop-on-error`. The exact packaged node must reject the
input before any HTTP request, retain item attribution, and never report an
unknown submission or invent a task ID. The request log is initialized before
execution, so an empty log is checked explicitly rather than inferred from an
absent output. This fixture validates native input handling, not live generation.

The `oauth-refresh` case returns401 on the second model-result GET, then serves
a synthetic refresh-token response from the configured token endpoint. Run for
both audio and video. The production OAuth helper must perform exactly one
refresh, retry retrieval with the new bearer token, and complete the original
job without another generation POST. The disposable fixture's synthetic
credential is exported only inside that container to assert that both rotated
tokens and expiry were persisted; no real credentials are accessed or exported.
The evidence records the request sequence and persistence boolean. This tests
native refresh plumbing, not Picsart's live issuer, consent or client registration.

## Legacy generation delivery failure

`scripts/validate-native-legacy-recovery.py --archive PATH --output PATH` imports and executes five inactive legacy generation workflows (speech, sound, text-to-video, image-to-video and prompt image editing) in a disposable network-disabled n8n container. Only synthetic OAuth credentials are used. The mock service accepts one submission, returns completed media on one result GET, then returns503 for the credential-free media download. Each native workflow must fail with its accepted task ID and recovery warning, without a success output or duplicate submission. This checks native error wrapping and unauthenticated media delivery, not live provider behavior. Binary-storage failures remain unit-test coverage.
