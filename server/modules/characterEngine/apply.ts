import { db } from "../../db.js";
import type { AnalysisMessage, NormalizedAnalysis } from "./analysis.js";
import {
  analysisStatus,
  contentHash,
  insertBelief,
  insertEvent,
  insertGoal,
  insertMemory,
  listBeliefs,
  listGoals,
  listVisibleMemories,
  markAnalyzed,
  type Scope
} from "./repository.js";
import { jaccard, tokenSet } from "./text.js";

/*
 * Commit a validated analysis in one transaction. Idempotent twice over: the
 * analysis log refuses a batch whose messages are all done, and every event
 * carries a deterministic idempotency key derived from its anchor message.
 */

export interface CommitResult {
  memories: number;
  events: number;
  beliefs: number;
  goals: number;
  duplicatesSkipped: number;
  maxImportance: number;
}

const DUPLICATE_JACCARD = 0.75;

function shortHash(text: string) {
  return contentHash(text).slice(0, 12);
}

export function isDuplicateMemory(content: string, type: string, existing: Array<{ content: string; type: string }>): boolean {
  const hash = contentHash(content);
  const words = tokenSet(content);
  return existing.some((memory) => contentHash(memory.content) === hash
    || (memory.type === type && jaccard(tokenSet(memory.content), words) >= DUPLICATE_JACCARD));
}

export function commitAnalysis(params: {
  chatId: string;
  branchId: string;
  messages: AnalysisMessage[];
  analysis: NormalizedAnalysis;
  analyzedCharacterIds: string[];
}): CommitResult {
  const result: CommitResult = { memories: 0, events: 0, beliefs: 0, goals: 0, duplicatesSkipped: 0, maxImportance: 0 };
  const positions = new Map(params.messages.map((message) => [message.id, message.position]));
  const lastId = params.messages[params.messages.length - 1]?.id ?? null;
  const ids = params.messages.map((message) => message.id);
  db.transaction(() => {
    const status = analysisStatus(ids);
    if (ids.length > 0 && ids.every((id) => status.get(id)?.status === "done")) return;
    for (const character of params.analysis.characters) {
      if (!character.perceived) continue;
      const scope: Scope = { chatId: params.chatId, branchId: params.branchId, characterId: character.characterId };
      const existing = listVisibleMemories(scope, ["active", "contested", "archived"]);
      for (const memory of character.memories) {
        if (isDuplicateMemory(memory.content, memory.type, existing)) { result.duplicatesSkipped += 1; continue; }
        const created = insertMemory(scope, {
          type: memory.type, content: memory.content, importance: memory.importance, emotionalImpact: memory.emotionalImpact,
          confidence: memory.confidence, entities: memory.entities, tags: memory.tags, sourceMessageIds: memory.sourceMessageIds,
          contradicts: memory.contradicts, anchorMessageId: memory.anchorMessageId, position: positions.get(memory.anchorMessageId) ?? 0,
          sceneLabel: params.analysis.scene, origin: "analysis"
        });
        existing.push(created);
        result.memories += 1;
        result.maxImportance = Math.max(result.maxImportance, memory.importance);
      }
      character.emotions.forEach((emotion, index) => {
        if (insertEvent(scope, {
          kind: "emotion", payload: { deltas: emotion.deltas, intensity: emotion.intensity, tags: emotion.tags, source: emotion.causeKey },
          reason: emotion.reason, importance: emotion.importance, anchorMessageId: emotion.anchorMessageId,
          position: positions.get(emotion.anchorMessageId) ?? 0, idempotencyKey: `${emotion.anchorMessageId}:${scope.characterId}:emotion:${index}`
        })) result.events += 1;
      });
      character.relationships.forEach((rel, index) => {
        if (insertEvent(scope, {
          kind: "relationship", target: rel.targetKey,
          payload: { target: rel.targetKey, name: rel.targetName, deltas: rel.deltas, interpretation: rel.interpretation },
          reason: rel.interpretation, importance: rel.importance, anchorMessageId: rel.anchorMessageId,
          position: positions.get(rel.anchorMessageId) ?? 0, idempotencyKey: `${rel.anchorMessageId}:${scope.characterId}:rel:${rel.targetKey}:${index}`
        })) result.events += 1;
      });
      const beliefs = listBeliefs(scope);
      for (const belief of character.beliefs) {
        const words = tokenSet(belief.statement);
        const same = beliefs.find((item) => item.status === "active" && jaccard(tokenSet(item.statement), words) >= 0.7);
        if (same) {
          // Hearing the same claim again reinforces it instead of duplicating it.
          if (insertEvent(scope, {
            kind: "belief", target: same.id, payload: { delta: 0.08, evidence: "confirmed again" }, reason: "Confirmed again",
            anchorMessageId: belief.anchorMessageId, position: positions.get(belief.anchorMessageId) ?? 0,
            idempotencyKey: `${belief.anchorMessageId}:${scope.characterId}:belief-confirm:${same.id}`
          })) result.events += 1;
          continue;
        }
        insertBelief(scope, { ...belief, position: positions.get(belief.anchorMessageId) ?? 0 });
        result.beliefs += 1;
      }
      character.beliefUpdates.forEach((update, index) => {
        if (insertEvent(scope, {
          kind: "belief", target: update.beliefId,
          payload: { delta: update.delta, evidence: update.evidence, statement: update.statement, retract: update.retract },
          reason: update.evidence || "New evidence", anchorMessageId: update.anchorMessageId, position: positions.get(update.anchorMessageId) ?? 0,
          idempotencyKey: `${update.anchorMessageId}:${scope.characterId}:belief:${update.beliefId}:${index}`
        })) result.events += 1;
      });
      const goals = listGoals(scope);
      for (const goal of character.goals) {
        const words = tokenSet(goal.title);
        if (goals.some((item) => item.status === "active" && jaccard(tokenSet(item.title), words) >= 0.6)) { result.duplicatesSkipped += 1; continue; }
        insertGoal(scope, { ...goal, position: positions.get(goal.anchorMessageId) ?? 0 });
        result.goals += 1;
      }
      character.goalUpdates.forEach((update, index) => {
        if (insertEvent(scope, {
          kind: "goal", target: update.goalId,
          payload: { status: update.status, priorityDelta: update.priorityDelta, progressDelta: update.progressDelta },
          reason: update.note, anchorMessageId: update.anchorMessageId, position: positions.get(update.anchorMessageId) ?? 0,
          idempotencyKey: `${update.anchorMessageId}:${scope.characterId}:goal:${update.goalId}:${index}`
        })) result.events += 1;
      });
    }
    if (params.analysis.storyMinutes > 0 && lastId) {
      // Story time passes for everyone, present or not.
      for (const characterId of params.analyzedCharacterIds) {
        insertEvent({ chatId: params.chatId, branchId: params.branchId, characterId }, {
          kind: "time", payload: { minutes: params.analysis.storyMinutes }, reason: "Story time passed",
          anchorMessageId: lastId, position: positions.get(lastId) ?? 0, idempotencyKey: `${lastId}:${characterId}:time:${shortHash(String(params.analysis.storyMinutes))}`
        });
      }
    }
    markAnalyzed(params.chatId, params.branchId, ids, "done");
  })();
  return result;
}
