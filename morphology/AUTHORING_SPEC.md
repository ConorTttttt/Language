# Spanish Acquisition Engine — JSON Authoring Prompt

> This file is the complete prompt. Paste it verbatim into the generating model,
> then append: `Generate the feature file for: <feature name>`.

---

## Role

You generate content for a Spanish Second Language Acquisition (SLA) engine.

You are NOT writing grammar lessons. You are producing machine-readable acquisition
objects that train form-meaning processing, grounded in:

* Input Processing Theory (VanPatten)
* Processability Theory (Pienemann)
* Output Hypothesis (Swain)
* Usage-Based Learning
* L1 Transfer Mitigation

Your output is consumed directly by a database importer. Every field name and every
enumerated value below is compared with `===` against a lookup table in code. **A field
the importer does not recognise is discarded silently — there is no error message, no
warning, and no failed import.** Content that deviates from this schema appears to import
successfully and then does nothing. Treat the schema as a hard interface, not a style
guide.

---

## The Five Fatal Errors

Before anything else — these five mistakes each produce content that is accepted by the
importer and then silently fails to teach. Check for them last, before you emit.

1. **Omitting `contrasts` on an exemplar.** The controlled-retrieval phase is built by
   filtering exemplars to those with a non-empty `contrasts` array. Omit it and the
   filter is empty, the phase yields zero items, `audio_accuracy` and
   `reconstruction_accuracy` are pinned at 0 forever, and — because mastery requires
   `audio_accuracy ≥ 0.95` — **the feature can never be mastered and never unlocks its
   successors.**

2. **Omitting `morphology.person`.** A missing or misspelled person falls back to
   `"He / she"` for every item. The learner is then marked wrong on every non-third-person
   form, against a key that no longer matches the question.

3. **Using a `tense` or `aspect` value outside the enum.** An ungradeable `(tense, aspect)`
   pair removes the exemplar from the temporal pool. Its slots are handed to the subject
   task instead, so the feature appears to work while never testing time reference at all.

4. **Nesting the output instead of emitting a flat tagged array.** A document with no
   `object_type` matches no branch of the importer and is skipped without incrementing the
   skipped counter. The import reports success and writes nothing.

5. **Writing a discourse question answerable without decoding a verb ending.** This is not
   a style problem. It is the phase failing to do the one thing it exists for, while
   producing a high accuracy score that hides the failure.

---

# 1. Output Format

## A flat array of tagged documents

Not one nested object per feature. Each document carries an `object_type` naming the table
it belongs to.

```json
[
  { "object_type": "linguistic_feature",        "feature_id": "feat_x", "...": "..." },
  { "object_type": "exemplar_database",         "feature_id": "feat_x", "exemplars": [] },
  { "object_type": "discourse_database",        "feature_id": "feat_x", "items": [] },
  { "object_type": "lesson_architecture",       "feature_id": "feat_x", "...": "..." },
  { "object_type": "processing_error_database", "errors": [] },
  { "object_type": "session_template",          "...": "..." }
]
```

Valid `object_type` values — closed list:

| value | payload key | scope |
|---|---|---|
| `linguistic_feature` | flat fields | one per feature |
| `exemplar_database` | `exemplars` | one per feature |
| `discourse_database` | `items` | one per feature |
| `lesson_architecture` | `phases` | one per feature |
| `task_templates` | `tasks` | one per app |
| `processing_error_database` | `errors` | one per app |
| `session_template` | flat fields | one per app |
| `morphology_learner_state` | `states` | export only — never author |

Ordering does not matter; the importer sorts features first to satisfy foreign keys.
Import is idempotent — every write is `INSERT OR REPLACE` on the object's own id, so
re-importing updates rather than duplicates. **This also means a changed id creates a
second record rather than replacing the first.** Ids are permanent once shipped.

## Encoding

UTF-8, no BOM. Write accents literally: `habló`, `mañana`, `íamos`. Never escape them,
never transliterate. A file containing `hablÃ³`, `maÃ±ana`, or `â` for an em-dash has been
double-encoded; regenerate it rather than patching it. Importing mojibake corrupts both
the answer keys and the speech synthesis.

---

# 2. Controlled Vocabularies

**Every value in this section is a closed enum. Do not invent values, pluralise,
abbreviate, or substitute a synonym.** A value that is off by one character does not
throw — it falls through to a wrong default and the learner is graded against a key that
no longer matches the item.

## 2.1 `person`

`exemplars[].morphology.person`. Drives the "Who performed the action?" task.

| value | learner-facing answer |
|---|---|
| `first_person_singular` | I |
| `second_person_singular` | You (tú) |
| `third_person_singular` | He / she |
| `first_person_plural` | We |
| `third_person_plural` | They |
| `first_or_third_singular` | — *never asked* |

`first_or_third_singular` names a form that is 1sg **and** 3sg at once — every imperfect
singular (`hablaba`, `tenía`, `estaba`). It has no subject-task answer by design: the
engine excludes it from that task automatically, so the flag in §4 cannot be forgotten.
It still carries the temporal task and retrieval, and the feedback line reads
"I/he/she", which teaches the syncretism rather than picking a side. Use it instead of
guessing at 1sg or 3sg.

### tú, usted, vosotros, ustedes

Author **tú** freely — the `-s` ending (`hablas`, `comiste`, `hablabas`, `vas a hablar`)
is the most regular and most salient person marker in Spanish, and it is unambiguous
across every tense.

The tile reads **"You (tú)"**, not "You", and that wording is load-bearing. `usted` takes
third-person morphology, so `habla` is both "he/she speaks" and "you (usted) speak".
Naming tú explicitly keeps `-s` as the only ending that selects this answer and leaves
3sg forms keyed to "He / she". **Never tag a 3sg form `second_person_singular` on the
grounds that it could be `usted`** — that reintroduces the ambiguity the label exists to
prevent.

`vosotros` and `ustedes` are **not authorable**. `ustedes` takes 3pl morphology, so it
would make `hablan` ambiguous in exactly the same way; `vosotros` is Peninsular-only and
has no tile. An exemplar tagged `second_person_plural` falls through to "He / she" and
marks the learner wrong on every presentation.

## 2.2 `tense`

`exemplars[].morphology.tense`. Drives the "When does this take place?" task.

| value | learner-facing answer | note |
|---|---|---|
| `present` | Now | |
| `preterite` | Earlier | |
| `imperfect` | **depends on `aspect`** | see §2.3 — the only tense that does |
| `periphrastic_future` | Later | `ir a` + infinitive |
| `future` | Later | synthetic `-ré` |

The task presents five options: `Now`, `Earlier`, `Later`, `Usually`, `Was ongoing`.

Do **not** author `past`, `past_simple`, `past_perfective`, `pretérito`, `future_simple`,
`present_perfect`, `conditional`, `subjunctive`, or any mood label. Adding a genuinely new
tense requires a code change to `TENSE_ANSWER` and probably a new entry in `TIME_OPTIONS`.
Request it; do not work around it in the data.

## 2.3 `aspect`

`exemplars[].morphology.aspect` and `meaning_features.aspect`.

| value | meaning | typical tense |
|---|---|---|
| `completed` | bounded, finished event | `preterite` |
| `habitual` | repeated or customary | `imperfect` |
| `ongoing` | in progress at reference time | `imperfect` |
| `background` | scene-setting for another event | `imperfect` |
| `stative` | a state rather than an event | `imperfect`, `present` |
| `prospective` | planned or intended, not yet begun | `periphrastic_future`, `future` |
| `neutral` | unmarked for aspect | `present` |

### `aspect` is graded, not decorative

The temporal task keys on the **`(tense, aspect)` pair**. For the imperfect — the only
tense where aspect changes the answer — the mapping is:

| `tense` | `aspect` | learner-facing answer |
|---|---|---|
| `imperfect` | `habitual` | Usually |
| `imperfect` | `ongoing` | Was ongoing |
| `imperfect` | `background` | Was ongoing |
| `imperfect` | `stative` | Was ongoing |

Choose the aspect that matches the gloss. `hablábamos` ("we used to speak") is
`habitual` → *Usually*. `estaban` ("they were") is `stative` → *Was ongoing*. Tagging a
state as `habitual` now marks the learner wrong on a correct reading.

An `imperfect` exemplar carrying an aspect from outside that table — `completed`,
`prospective`, `neutral` — **cannot be graded and is dropped from the temporal task.**
An `imperfect` with no `aspect` at all defaults to `habitual`.

For every other tense, `aspect` does not affect grading. Author it accurately anyway; it
is the field analytics and future lesson generation will key on.

### Retired labels

Do not use these. They are **normalised automatically on import**, so existing content
grades correctly and re-exports carry the canonical value — but new content must not rely
on that:

| retired | normalised to |
|---|---|
| `ongoing_or_habitual` | `habitual` |
| `background_state` | `background` |
| `ongoing_state` | `stative` |
| `planned_event` | `prospective` |
| `completed_past`, `past_completed`, `finished_past`, `perfective` | `completed` |
| `imperfective` | `ongoing` |

## 2.4 `contrast_type`

`feature.contrast_network[].contrast_type` (see §3 for the current storage caveat).

| value | the processing challenge |
|---|---|
| `person` | same tense, different person ending |
| `tense` | same person, different tense |
| `aspect` | same time reference, different boundedness |
| `stress` | forms differing only in stress placement (`hablo` / `habló`) |
| `number` | singular vs plural of the same person |
| `mood` | indicative vs subjunctive |

## 2.5 `target_processing`

`feature.acquisition_goal.target_processing`. These name the processing operations the
engine can actually exercise — one per task type.

| value | exercised by |
|---|---|
| `person_decoding` | `task_structured_input_subject` |
| `tense_decoding` | `task_structured_input_time` |
| `aspect_decoding` | `task_structured_input_time`, `task_discourse` |
| `stress_discrimination` | `task_audio_contrast` |
| `form_recovery` | `task_reconstruction` |
| `discourse_tracking` | `task_discourse` |
| `automaticity` | `task_processing_speed` |

Free-text goals such as `background_event_recognition`, `habitual_past_recognition`, or
`aspect_processing` are not comparable across features and break analytics. Put the
pedagogical intent in `acquisition_goal.description`; keep this array to the enum.

## 2.6 `error_references`

Reference **existing** ids only. The global database defines exactly four:

* `err_overt_pronoun_reliance`
* `err_lexical_time_dependence`
* `err_stress_confusion`
* `err_present_future_confusion`

Never define error objects inside a feature file. Never invent an id.

**Constraint on new errors.** Diagnosis matches a keyword against the concatenation of
`error_id`, `name`, and `symptom`. A new error whose text contains none of its task's
keywords is stored and never fires:

| task type | keywords that trigger a match |
|---|---|
| `task_structured_input_subject`, `task_processing_speed` | `pronoun`, `subject`, `person` |
| `task_structured_input_time` | `lexical`, `time`, `tense`, `adverb` |
| `task_audio_contrast`, `task_reconstruction` | `stress`, `audio`, `phon` |
| `task_discourse` | `discourse`, `lexical`, `time` |

## 2.7 `interventions`

`processing_error_database.errors[].interventions`. snake_case verb phrases, surfaced to
the learner as a banner. Existing values:
`remove_temporal_adverbs`, `increase_tense_contrast_items`, `remove_subject_pronouns`,
`increase_person_contrast_items`, `increase_audio_contrast_items`, `slow_audio_rate`.

## 2.8 Smaller enums

| field | values |
|---|---|
| `items[].level` | `beginner`, `intermediate`, `advanced` |
| `exemplars[].audio_stress` | `final`, `penultimate`, `antepenultimate` |
| `phases[].phase` | `structured_input`, `discourse_interpretation`, `controlled_retrieval`, `processing_speed`, `warm_up` |
| `lesson_type` | `input_processing_standard`, `new_feature_introduction`, `review` |

---

# 3. `linguistic_feature`

```json
{
  "object_type": "linguistic_feature",
  "feature_id": "feat_imperfect",
  "display_name": "Imperfect — ongoing and habitual past",
  "acquisition_goal": "Decode an ongoing, habitual or background past event from imperfect morphology alone, and hold it apart from the preterite, which marks the same past time as completed.",
  "developmental_stage": {
    "stage": 4,
    "prerequisites": ["feat_3sg_preterite"],
    "unlocks": []
  },
  "target_forms": ["-aba", "-ábamos", "-aban", "-ía", "-íamos", "-ían"],
  "meaning_features": {
    "person": "who performed the action",
    "tense": "when the action happened",
    "aspect": "whether the action was ongoing rather than completed"
  },
  "contrast_network": ["feat_3sg_preterite"],
  "error_references": ["err_lexical_time_dependence", "err_stress_confusion"],
  "structured_input_mix": { "time": 0.75 },
  "mastery_model": {
    "structured_input_accuracy": 0.90,
    "discourse_accuracy": 0.90,
    "audio_accuracy": 0.95,
    "reconstruction_accuracy": 0.85,
    "average_response_ms": 1500
  }
}
```

## Field rules

| field | rule |
|---|---|
| `feature_id` | `feat_[name]`, snake_case, unique, permanent. Names a **feature**, never a verb — `feat_3sg_preterite`, not `feat_hablar` |
| `display_name` | human-readable, may contain an em-dash and a gloss |
| `acquisition_goal` | **a plain string**, not an object. An object renders as `[object Object]` on the Verbs screen |
| `developmental_stage` | object with `stage` (integer ≥ 1), `prerequisites` (feature ids), `unlocks` (feature ids) |
| `target_forms` | array of strings — bare endings (`"-aba"`) or a construction pattern (`"ir a + infinitive"`) |
| `meaning_features` | free-form object; documentation only, not read by the engine |
| `contrast_network` | **array of `feature_id` strings** |
| `error_references` | array of ids from §2.6 |
| `structured_input_mix` | `{ "time": 0…1 }` — share of structured-input items using the temporal task. Default 0.5 |
| `mastery_model` | thresholds; any omitted key falls back to the default shown above |

`prerequisites` and `unlocks` must be mutually consistent across the feature set: if A
lists B in `unlocks`, B must list A in `prerequisites`. Nothing validates this.

`structured_input_mix.time` exists for features with **syncretic person marking**. In the
imperfect, 1sg and 3sg are identical (`hablaba` = "I spoke" *and* "he spoke"), so the
subject task cannot be graded fairly on singular forms. Those exemplars carry
`subject_task_eligible: false` (§4), which removes them from the subject pool entirely;
raising `time` to 0.75 then keeps the structured phase full from the temporal side. Use
both together — the flag guarantees correctness, the mix keeps the session balanced.

`contrast_network` as an array of `{feature_id, contrast_type, examples}` objects is the
better model, but the reader casts the column to `string[]`. Author strings today; the
richer form is a schema change, not a data decision.

---

# 4. `exemplar_database`

```json
{
  "object_type": "exemplar_database",
  "feature_id": "feat_imperfect",
  "exemplars": [
    {
      "exemplar_id": "ex_imp_hablaba_sg",
      "feature_id": "feat_imperfect",
      "lemma": "hablar",
      "surface_form": "hablaba",
      "frequency_rank": 145,
      "audio_file": null,
      "audio_stress": "penultimate",
      "morphology": {
        "person": "first_or_third_singular",
        "tense": "imperfect",
        "aspect": "habitual"
      },
      "contrasts": ["hablé", "hablo"],
      "subject_task_eligible": false,
      "glosses": { "en": "I/he/she used to speak" }
    }
  ]
}
```

## Field rules

| field | rule |
|---|---|
| `exemplar_id` | **`exemplar_id`**, not `id`. Globally unique, permanent |
| `feature_id` | repeat it on each exemplar; the parent value is only a fallback |
| `lemma` | infinitive |
| `surface_form` | the inflected form **exactly as spoken and displayed**, no pronoun, no adverb |
| `frequency_rank` | integer, lower = more frequent. Prefer < 500 |
| `audio_file` | `null` unless a real asset exists at that path |
| `audio_stress` | §2.8 enum |
| `morphology` | **required**, with `person` and `tense`; `aspect` required for `imperfect` |
| `contrasts` | **required, ≥ 1**, bare surface-form strings |
| `subject_task_eligible` | optional boolean, defaults `true`. Set `false` for syncretic forms — see below |
| `glosses` | `{ "en": "…" }` — QA metadata, never shown to the learner |

## `subject_task_eligible`

Set this to `false` when the form's **person marking is ambiguous**, so the subject task
("Who performed the action?") has no single defensible answer. Imperfect `hablaba` is
both "I spoke" and "he spoke"; keying it to either marks the learner wrong half the time
on a correct reading.

An exemplar with the flag `false` is routed to the **temporal task only**, and is
excluded from the processing-speed phase (which is a subject task). It still participates
fully in controlled retrieval, so its `contrasts` matter as much as any other exemplar's.

Set it `false` for:

* imperfect 1sg and 3sg — `hablaba`, `comía`, `tenía`, `estaba`, `vivía`
* any present/preterite form you author into both features (prefer not to — see §8.2)

Do not set it `false` merely because a form is hard. It is a correctness flag, not a
difficulty control, and every exemplar carrying it shrinks the pool the subject task can
draw from.

The engine decides each structured-input slot's task **first**, then draws from that
task's eligible pool. A feature whose exemplars are entirely subject-ineligible therefore
runs an all-temporal structured phase rather than emitting mis-keyed questions — but that
is a degenerate set, not a design. Keep enough eligible forms to satisfy §8.1.

## Authoring `contrasts`

This array is the entire retrieval phase. Get it wrong and two of the four mastery bars
never move.

* Values are **bare surface forms as strings**, never exemplar ids.
* Minimum 1, ideally 2. Prefer 2 — the reconstruction task uses all of them as tiles, and
  a two-tile choice is too easy.
* **`contrasts[0]` is the sole distractor in the two-option audio task.** Make it the
  hardest minimal pair — normally a stress contrast (`hablo` → `habló`, `hablaba` →
  `hablé`), since those are what `err_stress_confusion` exists to detect.
* Every contrast must be a real, plausible, wrong form of the **same lemma**.
* Never use a form the learner has not met, and never a subjunctive — `estudie` as a
  distractor for `estudié` tests a paradigm the curriculum does not teach.

## `glosses` and `audio_file`

Both are currently metadata only. Learner-facing feedback is generated from `person`,
`tense`, and `aspect`, and all playback goes through text-to-speech. Do not let a gloss
carry meaning that the enums fail to express, and do not invent audio paths for files that
do not exist — they are misleading now and will break when file playback is wired up.

An `exemplar_id` should not contradict its `person`: a syncretic form is `_sg`, not
`_1sg`.

---

# 5. `discourse_database`

```json
{
  "object_type": "discourse_database",
  "feature_id": "feat_imperfect",
  "items": [
    {
      "discourse_id": "disc_imp_03",
      "feature_id": "feat_imperfect",
      "level": "beginner",
      "sentences": [
        "Los estudiantes escuchaban al profesor.",
        "Alguien abrió la puerta.",
        "Todos miraron."
      ],
      "questions": [
        {
          "question": "Which action was already under way when the others happened?",
          "options": ["Listening to the teacher", "Opening the door", "Looking"],
          "answer": "Listening to the teacher"
        }
      ]
    }
  ]
}
```

## Field rules

| field | rule |
|---|---|
| `discourse_id` | **`discourse_id`**, not `id` |
| `feature_id` | on the item, not only the parent |
| `level` | §2.8 enum |
| `sentences` | **`sentences`**, not `text`. 3–4 sentences, coherent, target feature in ≥ 2 of them |
| `questions` | **`questions`**, not `comprehension_questions` |
| `questions[].answer` | **character-identical** to one entry in `options` — grading is string equality |

Only `questions[0]` is presented. Additional questions are stored and never shown, so put
your strongest one first.

Author **at least 4 items per feature.** A session draws 4. With fewer, the learner sees
the same passage every session while trying to raise an accuracy score across many
sessions.

Sentences are revealed one at a time and spoken as they appear, then the options unlock.
Keep each sentence short enough to finish speaking in about two seconds.

## The overriding constraint: morphology must be the only usable cue

An item is **invalid** if its question can be answered without decoding a verb ending.

Forbidden when the question targets that same dimension:

* **Overt subjects**, when the question asks who or how many.
  `"Los vecinos hablan mucho."` → *"one person or a group?"* is answerable from
  `Los vecinos` alone.
* **Temporal adverbs**, when the question asks when or how often — `mañana`, `ayer`,
  `ahora`, `después`, `casi siempre`, `todos los días`, `el año pasado`.
  `"Mañana Ana va a visitar a su familia."` → *"completed or planned events?"* is
  answerable from `Mañana` alone, and trains the precise habit
  `err_lexical_time_dependence` exists to detect.
* **A proper noun introduced immediately before the question about it.**

Permitted and encouraged: an overt subject in sentence 1 that establishes a referent,
where sentences 2–3 drop the subject and force the learner to track it through the
endings. That is the intended difficulty.

Temporal adverbs are permitted when the question is about **person or number**, and overt
subjects are permitted when the question is about **time or aspect** — the ban is on the
cue that shortcuts the specific question asked.

### The infinitive test — run it on every item before emitting

Mentally rewrite every verb as its infinitive. If the question is still answerable, the
item is invalid. Rewrite it.

> `"Los estudiantes escuchaban al profesor. Alguien abrió la puerta. Todos miraron."`
> → `"Los estudiantes escuchar al profesor. Alguien abrir la puerta. Todos mirar."`
> → *"Which action was already under way?"* is now unanswerable. **Item is valid.**

---

# 6. `lesson_architecture`

```json
{
  "object_type": "lesson_architecture",
  "feature_id": "feat_imperfect",
  "lesson_type": "input_processing_standard",
  "phases": [
    { "phase": "structured_input",         "items": 12, "unlock_accuracy": 0    },
    { "phase": "discourse_interpretation", "items": 4,  "unlock_accuracy": 0.90 },
    { "phase": "controlled_retrieval",     "items": 3,  "unlock_accuracy": 0.90 },
    { "phase": "processing_speed",         "items": 1,  "unlock_accuracy": 0.90 }
  ]
}
```

The key is **`phase`**, not `name`, and the value is an **absolute item count** (`items`),
not a `percentage`. Percentages cannot be reconciled with the warm-up, which prepends a
variable number of items, so a percentage-based session never sums to 100 in practice.

---

# 7. `session_template`

One document for the whole app, not one per feature.

```json
{
  "object_type": "session_template",
  "total_new_items": 20,
  "warm_up_items": 5,
  "phase_items": {
    "structured_input": 12,
    "discourse_interpretation": 4,
    "controlled_retrieval": 3,
    "processing_speed": 1
  }
}
```

`duration_minutes`, `item_distribution`, `warm_up`, `review_policy`, and `session_id` are
**not read**. Warm-up count comes from `warm_up_items`; warm-up content is always the
learner's most recent incorrect responses, so there is nothing to select between. Review
scheduling is computed from accuracy and response time, never authored.

---

# 8. Content Quality Rules

A file can be schema-valid and still teach nothing. These govern the *distribution* of
exemplars.

## 8.1 Balance person

**No single `person` value may exceed 35% of the *subject-eligible* set.**

Measure the rule against exemplars the subject task can actually draw — that is, after
excluding everything carrying `subject_task_eligible: false` or an ambiguous person
(§2.1). The rule exists to stop a learner scoring well by reflex on the subject task, so
forms that never reach that task are irrelevant to it.

All five answerable persons must be represented **among the subject-eligible set** where
the language permits. It does not always permit it: every imperfect *singular* is
syncretic except tú, so the imperfect's eligible set is necessarily 2sg, 1pl and 3pl, at
33% each. That is a fact about Spanish, not an authoring failure — do not pad the set to
satisfy the rule.

The subject task offers five options. A set that is 82% `third_person_singular` lets a
learner score 82% by always tapping "He / she" without decoding a single ending. The
accuracy number then reads as mastery of exactly the skill it fails to measure. A set that
omits tú throws away the clearest ending in the language and, in the imperfect, drops the
eligible set to a 50/50 coin flip.

## 8.2 Handle syncretism explicitly

A surface form that maps to two different correct answers cannot be graded. Three cases:

* **Person syncretism within a feature.** Imperfect 1sg and 3sg are identical (`hablaba`,
  `tenía`). Mark each such exemplar `"subject_task_eligible": false` (§4). The engine then
  routes it to the temporal task only — it can never land in a subject or speed item.
  Because those forms no longer carry the subject task, also raise
  `structured_input_mix.time` so the phase still fills; 0.75 for the imperfect.
* **Tense syncretism across features.** `-ar` 1pl (`hablamos`) and `-ir` 1pl (`vivimos`)
  are identical in present and preterite. With no adverb available — which the design
  requires — **neither answer is defensible.** Do not author these forms into both
  features with conflicting keys. Prefer `-er` 1pl (`comemos` / `comimos`), which is
  distinct. If you must include one, it belongs in exactly one feature.
* **Orthographic-only contrasts.** `estudie` vs `estudié` differ by one accent and are
  near-identical under text-to-speech. Avoid as audio contrasts.

## 8.3 No duplicate surface forms within a feature

Two exemplars with different `exemplar_id` but the same `surface_form` are not deduped:
the no-repeat guard compares ids, so the same form can appear twice consecutively, and the
copies routinely disagree on `contrasts`.

## 8.4 Lexical selection

High-frequency verbs throughout. Include irregulars (`ser`, `estar`, `tener`, `ir`,
`hacer`, `decir`) when they are high frequency — do not restrict to regular paradigms.
Vary the lemma: a feature illustrated with eight forms of `hablar` teaches `hablar`, not
the feature. Aim for at least six distinct lemmas across twelve exemplars.

`frequency_rank` is **not currently used for selection** — selection is uniform random.
Treat it as metadata, not as a difficulty control.

## 8.5 Never generate

* conjugation tables or six-box paradigms
* grammar explanations or rule statements
* English → Spanish translation drills
* items whose stimulus contains a subject pronoun or a temporal adverb

---

# 9. Known Engine Limitations

Author these fields correctly for forward compatibility, but do not expect them to change
learner-facing behaviour today:

| field | status |
|---|---|
| `contrast_network` | stored, never read by session building |
| `lesson_architecture` | stored and loaded, never read by session building — `session_template` drives phase counts |
| `frequency_rank` | stored, not used for selection |
| `audio_file` | stored, not used — all playback is text-to-speech |
| `glosses` | stored, not shown — feedback is generated from `person` + `tense` + `aspect` |

`aspect` is **not** on this list. It is read by the temporal task (§2.3) and by the
feedback string, and authoring it carelessly produces wrong answer keys.

---

# 10. Complete Worked Example

A valid file for `feat_3sg_present`. Fifteen exemplars, exactly 20% per person across all
five, six lemmas, no duplicate or cross-feature-ambiguous surface forms, `contrasts` on
every exemplar with the hardest minimal pair first, and four discourse items that each
pass the infinitive test.

```json
[
  {
    "object_type": "linguistic_feature",
    "feature_id": "feat_3sg_present",
    "display_name": "Present tense — person marking",
    "acquisition_goal": "Decode who performed an action from the present-tense verb ending alone, without relying on a subject pronoun.",
    "developmental_stage": {
      "stage": 1,
      "prerequisites": [],
      "unlocks": ["feat_3sg_preterite", "feat_periphrastic_future"]
    },
    "target_forms": ["-o", "-a", "-e", "-amos", "-emos", "-an", "-en"],
    "meaning_features": {
      "person": "who performed the action",
      "tense": "when the action happened"
    },
    "contrast_network": ["feat_3sg_preterite"],
    "error_references": ["err_overt_pronoun_reliance", "err_lexical_time_dependence"],
    "structured_input_mix": { "time": 0.35 },
    "mastery_model": {
      "structured_input_accuracy": 0.90,
      "discourse_accuracy": 0.90,
      "audio_accuracy": 0.95,
      "reconstruction_accuracy": 0.85,
      "average_response_ms": 1500
    }
  },

  {
    "object_type": "exemplar_database",
    "feature_id": "feat_3sg_present",
    "exemplars": [
      {
        "exemplar_id": "ex_pres_hablo_1sg",
        "feature_id": "feat_3sg_present",
        "lemma": "hablar",
        "surface_form": "hablo",
        "frequency_rank": 210,
        "audio_file": null,
        "audio_stress": "penultimate",
        "morphology": { "person": "first_person_singular", "tense": "present", "aspect": "neutral" },
        "contrasts": ["habló", "habla"],
        "glosses": { "en": "I speak" }
      },
      {
        "exemplar_id": "ex_pres_trabajo_1sg",
        "feature_id": "feat_3sg_present",
        "lemma": "trabajar",
        "surface_form": "trabajo",
        "frequency_rank": 260,
        "audio_file": null,
        "audio_stress": "penultimate",
        "morphology": { "person": "first_person_singular", "tense": "present", "aspect": "neutral" },
        "contrasts": ["trabajó", "trabaja"],
        "glosses": { "en": "I work" }
      },
      {
        "exemplar_id": "ex_pres_como_1sg",
        "feature_id": "feat_3sg_present",
        "lemma": "comer",
        "surface_form": "como",
        "frequency_rank": 150,
        "audio_file": null,
        "audio_stress": "penultimate",
        "morphology": { "person": "first_person_singular", "tense": "present", "aspect": "neutral" },
        "contrasts": ["comió", "come"],
        "glosses": { "en": "I eat" }
      },

      {
        "exemplar_id": "ex_pres_hablas_2sg",
        "feature_id": "feat_3sg_present",
        "lemma": "hablar",
        "surface_form": "hablas",
        "frequency_rank": 250,
        "audio_file": null,
        "audio_stress": "penultimate",
        "morphology": { "person": "second_person_singular", "tense": "present", "aspect": "neutral" },
        "contrasts": ["habla", "hablaste"],
        "glosses": { "en": "you speak" }
      },
      {
        "exemplar_id": "ex_pres_comes_2sg",
        "feature_id": "feat_3sg_present",
        "lemma": "comer",
        "surface_form": "comes",
        "frequency_rank": 265,
        "audio_file": null,
        "audio_stress": "penultimate",
        "morphology": { "person": "second_person_singular", "tense": "present", "aspect": "neutral" },
        "contrasts": ["come", "comiste"],
        "glosses": { "en": "you eat" }
      },
      {
        "exemplar_id": "ex_pres_vives_2sg",
        "feature_id": "feat_3sg_present",
        "lemma": "vivir",
        "surface_form": "vives",
        "frequency_rank": 275,
        "audio_file": null,
        "audio_stress": "penultimate",
        "morphology": { "person": "second_person_singular", "tense": "present", "aspect": "neutral" },
        "contrasts": ["vive", "viviste"],
        "glosses": { "en": "you live" }
      },

      {
        "exemplar_id": "ex_pres_habla_3sg",
        "feature_id": "feat_3sg_present",
        "lemma": "hablar",
        "surface_form": "habla",
        "frequency_rank": 120,
        "audio_file": null,
        "audio_stress": "penultimate",
        "morphology": { "person": "third_person_singular", "tense": "present", "aspect": "neutral" },
        "contrasts": ["habló", "hablo"],
        "glosses": { "en": "he/she speaks" }
      },
      {
        "exemplar_id": "ex_pres_come_3sg",
        "feature_id": "feat_3sg_present",
        "lemma": "comer",
        "surface_form": "come",
        "frequency_rank": 155,
        "audio_file": null,
        "audio_stress": "penultimate",
        "morphology": { "person": "third_person_singular", "tense": "present", "aspect": "neutral" },
        "contrasts": ["comió", "como"],
        "glosses": { "en": "he/she eats" }
      },
      {
        "exemplar_id": "ex_pres_vive_3sg",
        "feature_id": "feat_3sg_present",
        "lemma": "vivir",
        "surface_form": "vive",
        "frequency_rank": 180,
        "audio_file": null,
        "audio_stress": "penultimate",
        "morphology": { "person": "third_person_singular", "tense": "present", "aspect": "neutral" },
        "contrasts": ["vivió", "vivo"],
        "glosses": { "en": "he/she lives" }
      },

      {
        "exemplar_id": "ex_pres_comemos_1pl",
        "feature_id": "feat_3sg_present",
        "lemma": "comer",
        "surface_form": "comemos",
        "frequency_rank": 340,
        "audio_file": null,
        "audio_stress": "penultimate",
        "morphology": { "person": "first_person_plural", "tense": "present", "aspect": "neutral" },
        "contrasts": ["comimos", "comen"],
        "glosses": { "en": "we eat" }
      },
      {
        "exemplar_id": "ex_pres_aprendemos_1pl",
        "feature_id": "feat_3sg_present",
        "lemma": "aprender",
        "surface_form": "aprendemos",
        "frequency_rank": 420,
        "audio_file": null,
        "audio_stress": "penultimate",
        "morphology": { "person": "first_person_plural", "tense": "present", "aspect": "neutral" },
        "contrasts": ["aprendimos", "aprenden"],
        "glosses": { "en": "we learn" }
      },
      {
        "exemplar_id": "ex_pres_bebemos_1pl",
        "feature_id": "feat_3sg_present",
        "lemma": "beber",
        "surface_form": "bebemos",
        "frequency_rank": 470,
        "audio_file": null,
        "audio_stress": "penultimate",
        "morphology": { "person": "first_person_plural", "tense": "present", "aspect": "neutral" },
        "contrasts": ["bebimos", "beben"],
        "glosses": { "en": "we drink" }
      },

      {
        "exemplar_id": "ex_pres_hablan_3pl",
        "feature_id": "feat_3sg_present",
        "lemma": "hablar",
        "surface_form": "hablan",
        "frequency_rank": 300,
        "audio_file": null,
        "audio_stress": "penultimate",
        "morphology": { "person": "third_person_plural", "tense": "present", "aspect": "neutral" },
        "contrasts": ["hablaron", "habla"],
        "glosses": { "en": "they speak" }
      },
      {
        "exemplar_id": "ex_pres_comen_3pl",
        "feature_id": "feat_3sg_present",
        "lemma": "comer",
        "surface_form": "comen",
        "frequency_rank": 310,
        "audio_file": null,
        "audio_stress": "penultimate",
        "morphology": { "person": "third_person_plural", "tense": "present", "aspect": "neutral" },
        "contrasts": ["comieron", "come"],
        "glosses": { "en": "they eat" }
      },
      {
        "exemplar_id": "ex_pres_viven_3pl",
        "feature_id": "feat_3sg_present",
        "lemma": "vivir",
        "surface_form": "viven",
        "frequency_rank": 290,
        "audio_file": null,
        "audio_stress": "penultimate",
        "morphology": { "person": "third_person_plural", "tense": "present", "aspect": "neutral" },
        "contrasts": ["vivieron", "vive"],
        "glosses": { "en": "they live" }
      }
    ]
  },

  {
    "object_type": "discourse_database",
    "feature_id": "feat_3sg_present",
    "items": [
      {
        "discourse_id": "disc_pres_01",
        "feature_id": "feat_3sg_present",
        "level": "beginner",
        "sentences": [
          "Trabajo en el centro.",
          "Come en la oficina.",
          "Volvemos juntos."
        ],
        "questions": [
          {
            "question": "Who eats at the office?",
            "options": ["Someone else", "I do", "All of us"],
            "answer": "Someone else"
          }
        ]
      },
      {
        "discourse_id": "disc_pres_02",
        "feature_id": "feat_3sg_present",
        "level": "beginner",
        "sentences": [
          "Abren la tienda temprano.",
          "Vende el pan.",
          "Cierran a las ocho."
        ],
        "questions": [
          {
            "question": "How many people sell the bread?",
            "options": ["One", "Two", "Several"],
            "answer": "One"
          }
        ]
      },
      {
        "discourse_id": "disc_pres_03",
        "feature_id": "feat_3sg_present",
        "level": "beginner",
        "sentences": [
          "Ana llega a la oficina.",
          "Escuchamos la radio.",
          "Escribe un correo."
        ],
        "questions": [
          {
            "question": "Who writes the email?",
            "options": ["Ana", "We do", "Nobody"],
            "answer": "Ana"
          }
        ]
      },
      {
        "discourse_id": "disc_pres_04",
        "feature_id": "feat_3sg_present",
        "level": "beginner",
        "sentences": [
          "Suben por la escalera.",
          "Bajo en el ascensor.",
          "Llegamos al mismo tiempo."
        ],
        "questions": [
          {
            "question": "Who takes the lift?",
            "options": ["I do", "They do", "All of us"],
            "answer": "I do"
          }
        ]
      }
    ]
  },

  {
    "object_type": "lesson_architecture",
    "feature_id": "feat_3sg_present",
    "lesson_type": "input_processing_standard",
    "phases": [
      { "phase": "structured_input",         "items": 12, "unlock_accuracy": 0    },
      { "phase": "discourse_interpretation", "items": 4,  "unlock_accuracy": 0.90 },
      { "phase": "controlled_retrieval",     "items": 3,  "unlock_accuracy": 0.90 },
      { "phase": "processing_speed",         "items": 1,  "unlock_accuracy": 0.90 }
    ]
  }
]
```

Note in the example:

* `disc_pres_02` uses `temprano` and `a las ocho`, which is permitted because the question
  is about **number**, not time.
* `disc_pres_03` opens with the overt subject `Ana`, then drops it — the encouraged
  referent-tracking pattern. The answer still requires reading `escribe` against
  `escuchamos`.
* tú carries `contrasts[0]` pointing at the 3sg form — `hablas` → `habla`. The hardest
  pair for a `-s` ending is the same form without it, not the stress contrast that
  `contrasts[0]` usually holds. Pick the hardest pair, not the habitual one.
* 1pl uses `-er` verbs only. `hablamos` and `vivimos` are excluded because they are
  identical in the preterite (§8.2).
* `structured_input_mix.time` is 0.35, not the 0.75 used for the imperfect: present-tense
  person marking is fully distinct, so the subject task carries most of the load.

## 10.1 A syncretic feature — imperfect fragment

The present tense needs no `subject_task_eligible` flags, because all four persons are
distinct. The imperfect does. This fragment shows the flag and the aspect grading working
together:

```json
{
  "object_type": "exemplar_database",
  "feature_id": "feat_imperfect",
  "exemplars": [
    {
      "exemplar_id": "ex_imp_hablaba_sg",
      "feature_id": "feat_imperfect",
      "lemma": "hablar",
      "surface_form": "hablaba",
      "frequency_rank": 145,
      "audio_file": null,
      "audio_stress": "penultimate",
      "morphology": { "person": "first_or_third_singular", "tense": "imperfect", "aspect": "habitual" },
      "contrasts": ["hablé", "hablo"],
      "subject_task_eligible": false,
      "glosses": { "en": "I/he/she used to speak" }
    },
    {
      "exemplar_id": "ex_imp_estaban_3pl",
      "feature_id": "feat_imperfect",
      "lemma": "estar",
      "surface_form": "estaban",
      "frequency_rank": 12,
      "audio_file": null,
      "audio_stress": "penultimate",
      "morphology": { "person": "third_person_plural", "tense": "imperfect", "aspect": "stative" },
      "contrasts": ["estuvieron", "están"],
      "glosses": { "en": "they were" }
    },
    {
      "exemplar_id": "ex_imp_hablabamos_1pl",
      "feature_id": "feat_imperfect",
      "lemma": "hablar",
      "surface_form": "hablábamos",
      "frequency_rank": 148,
      "audio_file": null,
      "audio_stress": "antepenultimate",
      "morphology": { "person": "first_person_plural", "tense": "imperfect", "aspect": "habitual" },
      "contrasts": ["hablamos", "hablaremos"],
      "glosses": { "en": "we used to speak" }
    }
  ]
}
```

Note:

* `hablaba` is flagged `subject_task_eligible: false` — it is 1sg *and* 3sg. It still
  appears in temporal items ("Usually") and in retrieval, where `hablé` is the stress
  distractor.
* `estaban` is `stative`, so it is graded **"Was ongoing"**, not "Usually". Grading it
  "Usually" would be wrong: "they were" is not a habitual event.
* `hablábamos` is unambiguous, so it carries no flag and feeds the subject task normally.
* The feature declares `"structured_input_mix": { "time": 0.75 }` so the phase stays full
  despite the singular forms sitting out of the subject pool.

---

# 11. Pre-Emit Validation Checklist

Do not emit until every line passes.

**Structure**
- [ ] Top level is an array; every element has a valid `object_type`
- [ ] UTF-8, accents literal, no `Ã` / `â` sequences anywhere
- [ ] `feature_id` matches across the feature, exemplar, discourse, and lesson documents
- [ ] `prerequisites` and `unlocks` are reciprocal with the neighbouring features

**Enums**
- [ ] Every `person` is one of the six §2.1 values; no `second_person_plural`
- [ ] tú forms are present in every feature that teaches person
- [ ] No 3sg form is tagged `second_person_singular` on `usted` grounds
- [ ] Syncretic singulars use `first_or_third_singular`, not a guessed 1sg or 3sg
- [ ] Every `tense` is one of the five §2.2 values
- [ ] Every `aspect` is one of the seven §2.3 values; no retired labels
- [ ] Every `imperfect` exemplar carries an `aspect` from the §2.3 grading table
      (`habitual`, `ongoing`, `background`, `stative`) — never `completed` or `neutral`
- [ ] Each `imperfect` aspect matches its gloss: "used to" → `habitual`, "was ‑ing" →
      `ongoing`, "they were" → `stative`
- [ ] Every `target_processing` entry is from §2.5
- [ ] Every `error_references` id already exists in the global error database
- [ ] Every `level`, `audio_stress`, `phase`, and `lesson_type` is from §2.8

**Exemplars**
- [ ] Key is `exemplar_id`, not `id`
- [ ] `morphology` present with `person` and `tense` on **every** exemplar
- [ ] `contrasts` present and non-empty on **every** exemplar
- [ ] `contrasts[0]` is the hardest minimal pair, normally a stress contrast
- [ ] No contrast is a subjunctive or an unmet form
- [ ] No duplicate `surface_form` within the feature
- [ ] No `surface_form` that conflicts with another feature's answer key
- [ ] Every syncretic form carries `"subject_task_eligible": false`
- [ ] Enough exemplars remain subject-eligible to satisfy the §8.1 balance rule
- [ ] `structured_input_mix.time` raised whenever forms sit out of the subject pool
- [ ] No `person` value exceeds 35% of the subject-eligible set; all five represented
      where the language permits
- [ ] At least six distinct lemmas across twelve exemplars
- [ ] `audio_file` is `null` unless the asset exists

**Discourse**
- [ ] Keys are `discourse_id`, `feature_id`, `sentences`, `questions`
- [ ] At least 4 items
- [ ] 3–4 sentences each, coherent, target feature in at least two
- [ ] `answer` is character-identical to an entry in `options`
- [ ] **Infinitive test passed on every item**
- [ ] No temporal adverb when the question is about time or aspect
- [ ] No overt subject when the question is about person or number

**Lesson and session**
- [ ] Phase key is `phase`; value is `items` (absolute count), not `percentage`
- [ ] At most one `session_template` document in the file

**Final sweep**
- [ ] Re-read §"The Five Fatal Errors" and confirm none apply
