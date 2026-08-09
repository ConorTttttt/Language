# Running Gemma on-device in an Expo / React Native app

Instructions for integrating a local GGUF language model into an Expo app using
`llama.rn`. Written to be handed to a coding agent working on a different codebase.

Verified against: **Expo SDK 54**, **React Native 0.81**, **llama.rn 0.12.9**, Android,
Gemma E2B (4-bit GGUF). The traps in §5 are the reason this document exists — they cost
several debugging rounds and none of them fail loudly.

---

## 1. Constraints to establish before writing any code

**This cannot run in Expo Go.** `llama.rn` ships native C++ (llama.cpp). It needs a
custom development build.

**Adding it requires a native rebuild.** A dev client already installed on the phone has
no llama.cpp inside it; JavaScript hot-reload can never add a native library to an
installed APK. Budget one EAS build (~10–25 min) when llama.rn is added, and understand
that *every subsequent change to the JS is a plain reload with no rebuild*. Say this to
the user explicitly — otherwise they will assume every fix needs another 20-minute build.

**The model is a separate ~2–3 GB download.** Do not bundle weights into the app.

---

## 2. Installation

```bash
npm install llama.rn
```

Two things that will bite:

**On Windows, install from PowerShell, not Git Bash.** llama.rn's postinstall extracts a
tarball; the MSYS `tar` on the Git Bash PATH reads `C:\...` as a remote host and fails
with `Cannot connect to C: resolve failed`. Windows' bundled `tar` handles it.

**npm 11 blocks install scripts by default.** The postinstall downloads the native
artifacts (~9–11 MB per ABI). If it is blocked, the package installs with no native code
and the cloud build fails. Approve it so the setting is committed:

```bash
npm approve-scripts llama.rn --no-allow-scripts-pin
```

This writes `"allowScripts": { "llama.rn": true }` into `package.json`. That field is
load-bearing for CI/EAS — verify it is committed.

**Config plugin** — add to `app.json` `plugins`:

```json
["llama.rn", { "enableOpenCLAndHexagon": true }]
```

This declares `libOpenCL.so` / `libcdsprpc.so` as optional native libraries (GPU/NPU
paths on Qualcomm devices) and forces C++20 on iOS. Do **not** add `expo-build-properties`
unless something actually requires it.

---

## 3. Getting weights onto the device

**GGUF only.** llama.cpp cannot read `.task` or `.litertlm` — those are LiteRT bundles
for MediaPipe, a different runtime. If the user already runs Gemma in Google's AI Edge
Gallery, that copy is unusable twice over: wrong format, *and* it lives in that app's
private storage where Android sandboxing puts it out of reach. They must download a GGUF
separately.

Recommended flow: user downloads a GGUF on the phone's browser into Downloads, then picks
it once via `expo-document-picker`. Store the path; never re-pick.

### The content:// URI trap

Do **not** use `copyToCacheDirectory: false` and then `File.copy()`. The picker returns a
`content://` URI, and expo-file-system's `copy`/`move` both resolve an underlying
`java.io.File`, which a content URI does not have. It throws:

```
This method cannot be used with content URIs: content://com.android.providers.downloads.documents/...
```

Only the picker's own native code can read through the content resolver. Correct flow:

1. `getDocumentAsync({ type: '*/*', copyToCacheDirectory: true })` — the picker stages the
   file in your cache. `type` must be `*/*`; GGUF has no registered MIME type and would
   otherwise be greyed out.
2. **Move** (not copy) cache → documents. Both are on the app's internal volume, so the
   move is a rename: instant, and never holds two copies of 3 GB. Keep a copy fallback for
   devices that split those volumes.

### Sanity checks worth having

- **Reject anything under ~100 MB.** Users routinely save the Hugging Face LFS *pointer*
  file instead of the weights. Caught at import, this is a clear message; uncaught, it
  surfaces as an opaque "unable to load model" from native code much later.
- **Convert `file://` URIs to plain paths** before handing them to llama.cpp — it opens
  the file with the C library and does not understand URI schemes.

---

## 4. The runtime wrapper

Mirror whatever guarded-native-module pattern the codebase already uses. The essentials:

```ts
let native: LlamaModule | null = null;
try { native = require('llama.rn'); } catch { native = null; }
export const llmAvailable = native !== null;
```

This matters for two distinct cases: running in Expo Go, and running in a dev client
built *before* llama.rn was added. Both should degrade to a friendly screen, never a crash.

**Hold exactly one context.** Weights are most of the phone's spare RAM; a second context
gets OOM-killed before it finishes loading.

**Release on screen exit.** Android reclaims memory by killing backgrounded apps, and an
app holding 3 GB is first in line — which users experience as "it restarts whenever I
check a message".

**Context params used here:** `n_ctx: 2048`, `n_gpu_layers: 0`. Note `n_gpu_layers` is
iOS-only in llama.rn; on Android the OpenCL/Hexagon backends are selected natively.

---

## 5. llama.rn parameter traps — read this section before debugging anything

Every one of these fails silently. Symptoms look like "the model is bad" when the model is
fine and the configuration is wrong.

### 5.1 Thinking is ON by default

`enable_thinking` defaults to **true**. A reasoning-capable model will spend hundreds of
tokens deliberating before a one-line answer. This is usually the entire explanation for
"it's slow".

### 5.2 `reasoning_format: 'none'` does not mean "no reasoning"

From llama.cpp's `common.h`:

```
COMMON_REASONING_FORMAT_NONE      // leave it inline
COMMON_REASONING_FORMAT_AUTO      // extract into message.reasoning_content
```

`none` means *do not separate it* — the deliberation stays inline in the content stream
and gets rendered as if it were the answer. **Use `'auto'`.** The header comment even says
"in most cases, use COMMON_REASONING_FORMAT_AUTO".

### 5.3 The token callback will render reasoning if you let it

A naive `data.content ?? data.token` falls back to the raw token whenever `content` is
undefined — which, during reasoning, is precisely the thinking text. Skip those deltas:

```ts
(data) => {
  if (data.reasoning_content) return;      // deliberation is not output
  const piece = data.content ?? data.token;
  if (!piece) return;
  ...
}
```

Measure time-to-first-token *after* this guard, so the metric reflects what the user waits
for rather than when the model started thinking to itself.

### 5.4 Jinja may be mandatory, and it silently overrides your parameters

Turning jinja off fails outright for Gemma:

> this custom template is not supported, try using jinja

So jinja must stay on. But inside the jinja path, llama.rn assigns template values **after**
yours:

```js
if (typeof jinjaResult.thinking_forced_open === 'boolean') nativeParams.thinking_forced_open = ...
if (jinjaResult.grammar) nativeParams.grammar = jinjaResult.grammar;
...
if (params.response_format && !nativeParams.grammar) { /* your json_schema */ }
```

Two consequences:

- **`thinking_forced_open` from the template beats your `enable_thinking: false`.**
- **`response_format` is dropped entirely if the template set a grammar** — no warning, no
  error, just an unconstrained model.

And critically: **the reasoning block is emitted before any grammar applies.** Even a
correctly-applied JSON schema cannot prevent thinking prose, because the grammar governs
only the content section that follows the block.

### 5.5 `thinking_budget_tokens` is the lever that actually works

It is never overwritten by the template, and the native side pairs it with the
`thinking_end_tag` **the template itself supplies** — so you do not need to know the
model's tag in advance. A budget of zero force-closes the reasoning block immediately.

Working configuration:

```ts
jinja:                  true,
enable_thinking:        false,
chat_template_kwargs:   { enable_thinking: false },
thinking_budget_tokens: 0,
reasoning_format:       'auto',
```

Note `thinking_budget_tokens` only activates when `>= 0` **and** a non-empty
`thinking_end_tag` is present — which the jinja path provides automatically.

### 5.6 Verify the grammar is actually applied

Because `response_format` can be dropped invisibly, add a runtime indicator rather than
assuming. Constrained output always opens with `{`:

```ts
setStructured(result.text.trim().startsWith('{'));
```

Surface that in a debug HUD. It is the difference between "the model is unreliable" and
"the schema never ran". **This project ended with the indicator in place but the outcome
unconfirmed** — the thinking budget fixed the visible symptom, so whether the grammar
applies here is still open. Check it in your app rather than assuming either way.

---

## 6. Defensive output parsing

Assume every constraint can fail, because they can and they do.

**Parse partial JSON while streaming.** Constrained output arrives as
`{"reply": "Buenos día` mid-stream. Waiting for valid JSON blanks the screen for the whole
turn. Write a tolerant reader that walks the string handling escaped quotes, `\n`,
`\uXXXX`, and a dangling trailing backslash. Hand-roll it — a regex that stops at the first
`"` truncates any reply containing a quote.

**Return empty rather than raw JSON.** If the text starts with `{` but the field has not
arrived yet, show nothing. Otherwise `{"reply"` flashes on screen at the start of every turn.

**Strip thinking tags as a last resort.** If a template emits `<think>` inline anyway: a
*closed* block means discard it and keep what follows; an *unclosed* block means everything
so far is deliberation, so show nothing yet.

**Fall back to plain text.** If the model ignores the schema entirely, the screen must still
work.

All of this is pure string logic — test it in Node with a table of cases (complete JSON,
partial mid-word, escaped quote, partial escape, dangling backslash, unicode escape,
thinking-tag variants, non-JSON). It is the cheapest testing in the whole integration and
it caught real bugs here.

---

## 7. Performance instrumentation

Put a debug HUD on screen, not in a log. The interesting behaviour is thermal.

Track: **cold model load** (usually the worst number), **time to first token**, **decode
tok/s** (prefer llama.cpp's `timings.predicted_per_second` over wall-clock, which includes
prompt processing and flatters nothing), **prompt tokens**, and whether output was
grammar-constrained.

Run ten turns back to back and compare turn 1 with turn 10. On-device inference throttles
hard after a few minutes; a single cold benchmark will look fine and tell you nothing.

Keep `n_predict` tight (~96 for a conversational turn). Every history turn is reprocessed
each request, so cap replayed history — it is the main thing between a fast first reply and
a slow tenth one.

---

## 8. Ship it behind a flag

Model off by default, with the pre-existing experience as the fallback path. A device that
turns out to be too slow should be a toggle away from the old behaviour, not a revert. It
also lets you ship the feature disabled while iterating.

---

## 9. Suggested order of work

1. **Validate quality before writing code.** Have the user run the intended system prompt
   by hand in whatever chat app already runs the model on their phone. Fifteen minutes, and
   it answers "is this model good enough?" before a single build.
2. Install llama.rn, config plugin, `allowScripts`. One EAS dev-client build.
3. Model picker + copy + persisted path.
4. Runtime wrapper with the §5 parameters and the §6 parsing.
5. Feature UI, debug HUD, feature flag.
6. Measure on the real device. Emulator numbers are meaningless here.
