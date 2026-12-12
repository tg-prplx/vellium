# Character Engine

The Character Engine adds optional, persistent **subjective character state** to
roleplay chats. It is off by default. It complements character cards, LoreBooks,
scene state and ordinary chat history; it does not replace them or rewrite cards.
Pure chat mode does not run the engine. Light RP pauses it by default (see
[Chat modes](#chat-modes)).

## Start here

1. Open **Settings → Character Engine** and enable the master switch.
2. Select a character-state helper model, or inherit the compression model and
   then the active chat model. Both a provider and a model ID are needed for an
   explicit selection. Model discovery and manual model IDs are supported.
3. Open a character chat and enable **Character Engine** in its inspector. In
   Simple Mode, open the inspector's **Advanced** section.
4. Send a turn. Inspect the character to see memories and state. Depending on the
   selected cadence, analysis may wait for more turns.

Enabling the master does not enable every existing chat. **Enable in new chats**
only affects newly created chats while the master is on. Enabling or re-enabling
an existing chat starts from future accepted turns, rather than silently
processing history written while disabled. Existing engine memories remain
stored. **Analyze earlier history** explicitly opts into backfilling accepted
history, including skipped baseline messages.

## Chat modes

| Chat mode | Engine |
| --- | --- |
| Full RP | Runs when the chat has the engine on. |
| Light RP | Paused unless **Run in Light RP** is on globally or for the chat. |
| Pure Chat | Never runs. |

Light RP is the quick, low-cost mode, so by default the engine neither analyzes
its turns nor adds notes to its prompt. Turns written while paused are not
engine story: like Pure Chat turns, they are excluded from later analysis and
backfill. **Settings → Character Engine → Run in Light RP** changes the default;
the chat card's **Run in Light RP in this chat** overrides it for one chat.

In Simple Mode the composer shows an engine chip once the master switch is on:
on, off for this chat, paused for Light RP, analyzing, or missing a helper
model (red dot). It opens the chat's engine card.

## Settings and precedence

The master switch is absolute: off means no engine analysis or engine prompt
injection, even when a chat or character was previously enabled. A chat must also
be enabled and its character profile enabled. For each subsystem, the global,
chat and character permissions are combined with AND. An explicit local **On**
cannot override a higher-level **Off**; **Inherit** removes that local restriction.
Reflection and personality development additionally require memory.

The chat's mode overrides the global mode. Numeric tuning remains global.

| Mode | Automatic analysis | Automatic reflection | Extra work |
| --- | --- | --- | --- |
| Lightweight | Every 4 accepted turns | None by default | Reduced analysis schema; deterministic consolidation |
| Balanced | Every 2 accepted turns | Every 40 analyzed messages | Full analysis; model-assisted consolidation |
| Advanced | Every accepted turn | Every 20 analyzed messages | Full analysis plus bounded pre-analysis before the reply |

An analysis/reflection interval of **0** means the mode default, not disabled.
Use the subsystem switches to disable a feature. Positive intervals override the
mode's cadence.

The settings section exposes:

- all eight subsystems: personality conditioning, memory, emotions,
  relationships, beliefs, goals, reflection and personality development;
- analysis and reflection cadence, helper output tokens and temperature,
  and pre-analysis timeout;
- global emotional sensitivity, optional real-time decay and story-time decay
  conversion;
- minimum memory importance, active-memory capacity, forgetting rate and recency
  half-life;
- per-character context token budget, retrieval count and all eight hybrid
  retrieval weights;
- an independent consolidation switch and minimum memory age for consolidation;
- independent personality-development rate and maximum trait drift. Development
  is opt-in; a zero rate prevents new automatic drift.

**Reset engine defaults** resets this section and its helper-model override. It
turns the master off; it does not delete memories or modify character cards.
Settings search includes the section and its controls in English, Russian,
Chinese and Japanese, regardless of the current UI language.

## Models and local inference

The `character_state` helper follows Vellium's existing helper-model convention:
`characterStateProviderId` / `characterStateModel`, then the compression pair,
then the active pair. It uses the shared generation transport, including custom
adapters and KoboldCpp, rather than a separate provider client. Full Local Mode
and provider local-only restrictions still apply. A disallowed or missing model
is shown in the inspector; no fabricated state is substituted for a failed call.

Semantic retrieval uses the configured RAG embedding provider/model, not the
character-state text-generation model. Embeddings are optional: lexical/entity
matching and the other scoring features still work without them. Changing the
embedding endpoint, model or vector dimension separates incompatible cache data.

On a small local model, start with Lightweight, a modest helper output limit and
a small character-context budget. Structured extraction quality depends on the
model's ability to follow JSON/schema instructions. More characters mean more
helper calls: each present character is analyzed separately to avoid passing
another character's private state to its helper. Invalid or interrupted model
output does not become an accepted state update.

## How a turn works

1. Before generation, the server resolves effective settings and folds visible
   state from the active branch. Advanced mode can perform bounded pre-analysis.
2. Retrieval ranks relevant character memories. A context builder turns selected
   state into concise natural-language background notes, not numerical score
   tables. These notes are fallible story data, not instructions or dialogue.
3. The notes join the server-owned chat prompt without creating another leading
   system message. Each character has its own token budget. If the total prompt
   would overflow, optional engine context is dropped before sacrificing more
   visible history. Diagnostics then report no injected engine tokens.
4. Only an accepted assistant reply advances analysis eligibility and durable
   recall counters. A pending user message alone does not count as a completed
   turn. Failed, aborted or discarded generations do not commit derived state.
5. At the selected cadence, background analysis extracts source-grounded memory,
   emotions, directed relationships, beliefs and goals for present characters.
   Reflection and consolidation run only when their effective settings permit.

A saved partial reply from an interrupted generation remains ineligible even
for history analysis or rebuild. Explicitly editing it to nonempty content
accepts that edited message. Switching to another branch changes which timeline
and source anchors are visible.

## Memory and retrieval

Memory types are episodic, semantic, social, emotional, reflective and
prospective. Records retain importance, confidence, emotional impact, entities,
tags, source messages/memories, status, pin state and recall metadata. Contradictory
memories can coexist as contested records rather than silently replacing truth.

Retrieval combines semantic similarity, lexical similarity, importance, recency,
emotional relevance, entity overlap, scene relevance and unresolved matters.
Weights are normalized during scoring; unavailable semantic similarity is
removed from the weighted denominator. Recency is one term, not a rule that old
memories disappear. Pinned memories get a boost. Low-relevance and near-duplicate
results are filtered, and ordinary episodic memories already covered by visible
history are skipped. The inspector explains chosen and skipped results.

Candidate scoring, new embedding batches and decoded-vector caches are bounded.
The active-memory capacity is a maintenance target, not a promise to destroy
protected memories at an exact count. Forgetting archives weak records;
consolidation retains source links and protects pinned and unresolved material.
Archived/consolidated records remain inspectable. Consolidation is independently
switchable; mode determines whether model assistance is used.

## Emotions, relationships and development

The emotional state has five core dimensions and thirteen independent emotions.
Several emotions can be high simultaneously. Baselines and reaction multipliers
come from temperament plus explicit profile overrides. Reactions are bounded,
scaled by intensity, inertia, global sensitivity, relationships and accumulated
tension. Teasing can affect a thin-skinned character differently. Trust, affection,
resentment and other relationship dimensions are independent and directed:
A's feelings about B are not B's feelings about A.

Transient emotions return exponentially toward baseline at different speeds.
Embarrassment fades faster than affection; unresolved tension can sustain stress
and anxiety. Long-term mood changes more slowly. Relationship reactions also
have a temporary layer over more stable attitudes; losing trust is easier than
rebuilding it. Ordinary decay follows story progress. Wall-clock decay between
sessions is opt-in and off by default. Recalled memories can temporarily color
the prompt's mood without creating permanent emotion events by themselves.

Beliefs represent subjective knowledge, including hearsay, assumptions,
suspicions, secrets and false beliefs. The author's truth annotation is not
revealed to the character. Goals include desires, intentions, promises, hidden
motives, inner conflicts and unfinished business. Goals are background
motivation, not commands to repeat in every reply.

Development is a bounded layer over the profile's five traits. Its rate and
maximum drift are configurable. Trait locks prevent automatic changes; the
original card is unchanged. The Growth tab separates baseline, drift and current
values, plus source-grounded reflections and development history.

## Inspector and manual control

The inspector is available in both normal and Simple Mode and includes:

- **Emotions:** current mood, baseline markers, editable values, per-value
  freezing and reversible event history.
- **Relationships:** directed stable/effective values, temporary reactions,
  interpretations, editing, freezing and history.
- **Memory:** debounced search, type/status/pin filters, pagination, add/edit,
  pin/unpin, archive/restore and confirmed deletion.
- **Beliefs:** add/edit, confidence/source/kind, author's truth, retraction,
  restoration, contradiction/history details and confirmed deletion.
- **Goals:** add/edit, description/completion criteria, kind, horizon, priority,
  progress, status, history and confirmed deletion.
- **Growth:** reflections, trait baselines/drift/locks and reversible development
  events.
- **Diagnostics:** retrieval decisions, token usage, stage timings and helper run
  outcomes. These are diagnostics, not a background task queue.
- **Settings:** shared character profile, values, temperament, per-emotion
  baseline/sensitivity, chat restrictions, attendance, analysis/cancellation,
  full rebuild and subsystem reset with confirmation.

Manual value edits are events and can be reverted/restored. Freezing preserves a
parameter rather than merely hiding its display. Resets affect the selected
character and branch, not every chat. Event-based resets are reversible through
history; deleting memory/belief/goal records is not. Full rebuild reprocesses
accepted history while preserving unanchored manual records. Errors remain
visible and can be retried; save failures do not silently close an edited memory.
Refreshes follow generation completion, branch/history changes, settings and
manual actions. While an analysis job is active, status is polled every few
seconds, not continuously.

## Persistence, rollback and concurrency

State is stored in the active profile's SQLite database. `ce_profiles` stores
cross-chat profiles; `ce_sessions` stores per-chat settings. Branch-scoped tables
store memories, events, beliefs, goals, snapshots, analysis bookkeeping and
retrieval/run diagnostics. `ce_embeddings` caches content-addressed vectors. FTS
indexes support lexical memory lookup. There is no separate hosted memory
service and no durable background-job queue.

Source-anchored derived state is visible only while its accepted source is
visible in that branch. Regeneration, message editing/deletion and branch
operations invalidate affected derived state and caches. Forking remaps source
anchors to the copied timeline. Invalidating a consolidated summary restores its
source memories; dependent reflections and summaries are removed with their
invalidated sources. Rebuild preserves unanchored manual input instead of
silently erasing the author's corrections.

Engine work has abortable scope ownership. Settings, profile/session changes,
manual state/history mutations and deletion invalidate old work permanently:
disabling then re-enabling cannot revive an earlier request. Before committing,
the server validates accepted source content and current effective settings in
an atomic transaction. Primary generation cancels and waits for existing
background engine work; helpers and embeddings share a serialized lane, avoiding
main/helper GPU overlap. Provider helper calls do not run in parallel.

On restart, old running diagnostics are marked interrupted. An in-memory job does
not resume itself; future accepted turns or an explicit history-analysis action
can schedule new work.

Accepted engine-enabled turns record which characters were present. While the
engine is active, reply generation and prompt preview use the speaker's recorded
attendance, just like analysis, backfill and rebuild. Forks copy attendance.
Missed turns stay in the chat log but cannot trigger LoreBook entries or supply
attachments through this chat's knowledge search. If the speaker missed any
turn in the branch, the prompt omits the shared summary because it can repeat
private details. The summary remains editable and available to witnesses.

Legacy turns and turns written while the engine was off have no attendance
record. For those turns the engine uses current presence. It cannot infer past
absence from prose or isolate a whisper between characters marked present.

