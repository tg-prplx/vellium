import type Database from "better-sqlite3";

const SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS app_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS novels (id TEXT PRIMARY KEY, title TEXT NOT NULL, payload TEXT NOT NULL, reading_cursor TEXT, revision INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS accounts (
    id TEXT PRIMARY KEY,
    password_hash TEXT NOT NULL,
    recovery_hash TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS settings (
    id INTEGER PRIMARY KEY CHECK(id = 1),
    payload TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS providers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    base_url TEXT NOT NULL,
    api_key_cipher TEXT NOT NULL,
    proxy_url TEXT,
    full_local_only INTEGER NOT NULL DEFAULT 0,
    provider_type TEXT NOT NULL DEFAULT 'openai',
    adapter_id TEXT,
    manual_models TEXT NOT NULL DEFAULT '[]',
    llama_cpp_management_enabled INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS chats (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    lorebook_ids TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS branches (
    id TEXT PRIMARY KEY,
    chat_id TEXT NOT NULL,
    name TEXT NOT NULL,
    parent_message_id TEXT,
    context_config TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    chat_id TEXT NOT NULL,
    branch_id TEXT NOT NULL,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    token_count INTEGER NOT NULL,
    parent_id TEXT,
    deleted INTEGER NOT NULL DEFAULT 0,
    ce_eligible INTEGER NOT NULL DEFAULT 1,
    ce_participants TEXT,
    generation_started_at TEXT,
    generation_completed_at TEXT,
    generation_duration_ms INTEGER,
    generation_stats TEXT,
    token_count_source TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS characters (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    card_json TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS inochi2d_avatars (
    character_id TEXT PRIMARY KEY,
    asset_id TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL DEFAULT '',
    filename TEXT NOT NULL DEFAULT 'avatar.inp',
    metadata_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (character_id) REFERENCES characters(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS lorebooks (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    entries_json TEXT NOT NULL DEFAULT '[]',
    source_character_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS rp_presets (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    payload TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS rp_scene_state (
    chat_id TEXT PRIMARY KEY,
    payload TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS rp_memory_entries (
    id TEXT PRIMARY KEY,
    chat_id TEXT NOT NULL,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS writer_projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    character_ids TEXT NOT NULL DEFAULT '[]',
    notes_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS writer_chapters (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    title TEXT NOT NULL,
    position INTEGER NOT NULL,
    settings_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS writer_scenes (
    id TEXT PRIMARY KEY,
    chapter_id TEXT NOT NULL,
    title TEXT NOT NULL,
    content TEXT NOT NULL,
    goals TEXT NOT NULL,
    conflicts TEXT NOT NULL,
    outcomes TEXT NOT NULL,
    character_id TEXT,
    chat_id TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS writer_beats (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    payload TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS writer_consistency_reports (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    payload TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS writer_exports (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    export_type TEXT NOT NULL,
    output_path TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS writer_chapter_summaries (
    chapter_id TEXT PRIMARY KEY,
    content_hash TEXT NOT NULL,
    summary TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS writer_project_summaries (
    project_id TEXT PRIMARY KEY,
    content_hash TEXT NOT NULL,
    summary TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS writer_summary_lenses (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    name TEXT NOT NULL,
    scope TEXT NOT NULL,
    target_id TEXT,
    prompt TEXT NOT NULL,
    output TEXT NOT NULL DEFAULT '',
    source_hash TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS prompt_blocks (
    id TEXT PRIMARY KEY,
    chat_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    ordering INTEGER NOT NULL,
    content TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS user_personas (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    personality TEXT NOT NULL DEFAULT '',
    scenario TEXT NOT NULL DEFAULT '',
    is_default INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS rag_collections (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    scope TEXT NOT NULL DEFAULT 'global',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS rag_documents (
    id TEXT PRIMARY KEY,
    collection_id TEXT NOT NULL,
    title TEXT NOT NULL,
    source_type TEXT NOT NULL DEFAULT 'manual',
    source_id TEXT,
    content_hash TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'indexed_lexical',
    metadata_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (collection_id) REFERENCES rag_collections(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS rag_chunks (
    id TEXT PRIMARY KEY,
    collection_id TEXT NOT NULL,
    document_id TEXT NOT NULL,
    chunk_index INTEGER NOT NULL,
    content TEXT NOT NULL,
    token_count INTEGER NOT NULL DEFAULT 0,
    metadata_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    FOREIGN KEY (collection_id) REFERENCES rag_collections(id) ON DELETE CASCADE,
    FOREIGN KEY (document_id) REFERENCES rag_documents(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS rag_vectors (
    chunk_id TEXT NOT NULL,
    model_key TEXT NOT NULL,
    dim INTEGER NOT NULL,
    vector_blob BLOB NOT NULL,
    norm REAL NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    PRIMARY KEY (chunk_id, model_key),
    FOREIGN KEY (chunk_id) REFERENCES rag_chunks(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS chat_rag_bindings (
    chat_id TEXT PRIMARY KEY,
    enabled INTEGER NOT NULL DEFAULT 0,
    collection_ids TEXT NOT NULL DEFAULT '[]',
    updated_at TEXT NOT NULL,
    FOREIGN KEY (chat_id) REFERENCES chats(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS writer_rag_bindings (
    project_id TEXT PRIMARY KEY,
    enabled INTEGER NOT NULL DEFAULT 0,
    collection_ids TEXT NOT NULL DEFAULT '[]',
    updated_at TEXT NOT NULL,
    FOREIGN KEY (project_id) REFERENCES writer_projects(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS agent_threads (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    system_prompt TEXT NOT NULL DEFAULT '',
    developer_prompt TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'idle',
    mode TEXT NOT NULL DEFAULT 'build',
    hero_character_id TEXT,
    workspace_root TEXT NOT NULL DEFAULT '',
    memory_summary TEXT NOT NULL DEFAULT '',
    memory_updated_at TEXT,
    provider_id TEXT,
    model_id TEXT,
    tool_mode TEXT NOT NULL DEFAULT 'enabled',
    max_iterations INTEGER NOT NULL DEFAULT 6,
    max_subagents INTEGER NOT NULL DEFAULT 2,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS agent_skills (
    id TEXT PRIMARY KEY,
    thread_id TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    instructions TEXT NOT NULL DEFAULT '',
    enabled INTEGER NOT NULL DEFAULT 1,
    ordering INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (thread_id) REFERENCES agent_threads(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS agent_messages (
    id TEXT PRIMARY KEY,
    thread_id TEXT NOT NULL,
    run_id TEXT,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    metadata_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    FOREIGN KEY (thread_id) REFERENCES agent_threads(id) ON DELETE CASCADE,
    FOREIGN KEY (run_id) REFERENCES agent_runs(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS agent_runs (
    id TEXT PRIMARY KEY,
    thread_id TEXT NOT NULL,
    parent_run_id TEXT,
    title TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'running',
    depth INTEGER NOT NULL DEFAULT 0,
    summary TEXT NOT NULL DEFAULT '',
    started_at TEXT NOT NULL,
    completed_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (thread_id) REFERENCES agent_threads(id) ON DELETE CASCADE,
    FOREIGN KEY (parent_run_id) REFERENCES agent_runs(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS agent_events (
    id TEXT PRIMARY KEY,
    thread_id TEXT NOT NULL,
    run_id TEXT NOT NULL,
    parent_event_id TEXT,
    event_type TEXT NOT NULL,
    title TEXT NOT NULL DEFAULT '',
    content TEXT NOT NULL DEFAULT '',
    payload_json TEXT NOT NULL DEFAULT '{}',
    ordering INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    FOREIGN KEY (thread_id) REFERENCES agent_threads(id) ON DELETE CASCADE,
    FOREIGN KEY (run_id) REFERENCES agent_runs(id) ON DELETE CASCADE,
    FOREIGN KEY (parent_event_id) REFERENCES agent_events(id) ON DELETE SET NULL
  );
  CREATE TABLE IF NOT EXISTS ce_profiles (
    character_id TEXT PRIMARY KEY,
    config_json TEXT NOT NULL DEFAULT '{}',
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS ce_sessions (
    chat_id TEXT PRIMARY KEY,
    config_json TEXT NOT NULL DEFAULT '{}',
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS ce_memories (
    id TEXT PRIMARY KEY,
    chat_id TEXT NOT NULL,
    branch_id TEXT NOT NULL,
    character_id TEXT NOT NULL,
    type TEXT NOT NULL,
    content TEXT NOT NULL,
    content_hash TEXT NOT NULL,
    importance REAL NOT NULL DEFAULT 0.5,
    emotional_impact REAL NOT NULL DEFAULT 0,
    confidence REAL NOT NULL DEFAULT 0.9,
    entities_json TEXT NOT NULL DEFAULT '[]',
    tags_json TEXT NOT NULL DEFAULT '[]',
    source_message_ids_json TEXT NOT NULL DEFAULT '[]',
    source_memory_ids_json TEXT NOT NULL DEFAULT '[]',
    contradicts_json TEXT NOT NULL DEFAULT '[]',
    anchor_message_id TEXT,
    position INTEGER NOT NULL DEFAULT 0,
    scene_label TEXT NOT NULL DEFAULT '',
    origin TEXT NOT NULL DEFAULT 'analysis',
    status TEXT NOT NULL DEFAULT 'active',
    pinned INTEGER NOT NULL DEFAULT 0,
    resolved INTEGER NOT NULL DEFAULT 0,
    consolidated_into TEXT,
    recall_count INTEGER NOT NULL DEFAULT 0,
    last_recalled_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS ce_embeddings (
    content_hash TEXT NOT NULL,
    model_key TEXT NOT NULL,
    dim INTEGER NOT NULL,
    vector_blob BLOB NOT NULL,
    norm REAL NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    PRIMARY KEY (content_hash, model_key)
  );

  CREATE TABLE IF NOT EXISTS ce_events (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    id TEXT NOT NULL UNIQUE,
    chat_id TEXT NOT NULL,
    branch_id TEXT NOT NULL,
    character_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    target TEXT NOT NULL DEFAULT '',
    payload_json TEXT NOT NULL DEFAULT '{}',
    reason TEXT NOT NULL DEFAULT '',
    importance REAL NOT NULL DEFAULT 0,
    anchor_message_id TEXT,
    position INTEGER NOT NULL DEFAULT 0,
    idempotency_key TEXT NOT NULL UNIQUE,
    reverted INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS ce_beliefs (
    id TEXT PRIMARY KEY,
    chat_id TEXT NOT NULL,
    branch_id TEXT NOT NULL,
    character_id TEXT NOT NULL,
    subject TEXT NOT NULL DEFAULT '',
    statement TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'observed',
    confidence REAL NOT NULL DEFAULT 0.7,
    source TEXT NOT NULL DEFAULT '',
    entities_json TEXT NOT NULL DEFAULT '[]',
    truth TEXT NOT NULL DEFAULT 'unknown',
    status TEXT NOT NULL DEFAULT 'active',
    anchor_message_id TEXT,
    position INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS ce_goals (
    id TEXT PRIMARY KEY,
    chat_id TEXT NOT NULL,
    branch_id TEXT NOT NULL,
    character_id TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL DEFAULT 'intention',
    horizon TEXT NOT NULL DEFAULT 'short',
    priority REAL NOT NULL DEFAULT 0.5,
    status TEXT NOT NULL DEFAULT 'active',
    completion_criteria TEXT NOT NULL DEFAULT '',
    anchor_message_id TEXT,
    position INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS ce_snapshots (
    chat_id TEXT NOT NULL,
    branch_id TEXT NOT NULL,
    character_id TEXT NOT NULL,
    position INTEGER NOT NULL,
    fingerprint TEXT NOT NULL,
    state_json TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    PRIMARY KEY (chat_id, branch_id, character_id)
  );

  CREATE TABLE IF NOT EXISTS ce_analysis_log (
    message_id TEXT PRIMARY KEY,
    chat_id TEXT NOT NULL,
    branch_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'done',
    attempts INTEGER NOT NULL DEFAULT 0,
    content_hash TEXT NOT NULL DEFAULT '',
    reflected INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS ce_runs (
    id TEXT PRIMARY KEY,
    chat_id TEXT NOT NULL,
    branch_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    status TEXT NOT NULL,
    detail TEXT NOT NULL DEFAULT '',
    stages_json TEXT NOT NULL DEFAULT '{}',
    started_at TEXT NOT NULL,
    duration_ms INTEGER
  );

  CREATE TABLE IF NOT EXISTS ce_retrievals (
    message_id TEXT PRIMARY KEY,
    chat_id TEXT NOT NULL,
    branch_id TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
`;

export function applySchema(db: Database.Database) {
  db.exec(SCHEMA_SQL);
}

export function applySchemaIndexes(db: Database.Database) {
  try {
    db.exec("CREATE INDEX IF NOT EXISTS idx_rag_documents_collection ON rag_documents(collection_id)");
    db.exec("CREATE INDEX IF NOT EXISTS idx_rag_chunks_collection ON rag_chunks(collection_id)");
    db.exec("CREATE INDEX IF NOT EXISTS idx_rag_chunks_document ON rag_chunks(document_id)");
    db.exec("CREATE INDEX IF NOT EXISTS idx_rag_vectors_model ON rag_vectors(model_key)");
    db.exec("CREATE INDEX IF NOT EXISTS idx_agent_threads_updated ON agent_threads(updated_at)");
    db.exec("CREATE INDEX IF NOT EXISTS idx_agent_skills_thread ON agent_skills(thread_id, ordering)");
    db.exec("CREATE INDEX IF NOT EXISTS idx_agent_messages_thread ON agent_messages(thread_id, created_at)");
    db.exec("CREATE INDEX IF NOT EXISTS idx_agent_runs_thread ON agent_runs(thread_id, created_at)");
    db.exec("CREATE INDEX IF NOT EXISTS idx_agent_events_thread ON agent_events(thread_id, created_at)");
    db.exec("CREATE VIRTUAL TABLE IF NOT EXISTS rag_chunk_fts USING fts5(chunk_id UNINDEXED, content, tokenize='unicode61')");
  } catch {
    // Keep startup resilient if a platform SQLite build lacks FTS5.
  }
  try {
    db.exec("CREATE INDEX IF NOT EXISTS idx_ce_memories_scope ON ce_memories(chat_id, branch_id, character_id, status)");
    db.exec("CREATE INDEX IF NOT EXISTS idx_ce_memories_anchor ON ce_memories(anchor_message_id)");
    db.exec("CREATE INDEX IF NOT EXISTS idx_ce_memories_hash ON ce_memories(chat_id, branch_id, character_id, content_hash)");
    db.exec("CREATE INDEX IF NOT EXISTS idx_ce_memories_recent ON ce_memories(chat_id, branch_id, character_id, status, position DESC)");
    db.exec("CREATE INDEX IF NOT EXISTS idx_ce_memories_importance ON ce_memories(chat_id, branch_id, character_id, status, importance DESC)");
    db.exec("CREATE INDEX IF NOT EXISTS idx_ce_memories_pinned ON ce_memories(chat_id, branch_id, character_id, status, pinned DESC, importance DESC)");
    db.exec("CREATE INDEX IF NOT EXISTS idx_ce_message_timeline ON messages(chat_id, branch_id, deleted, sort_order)");
    db.exec("CREATE INDEX IF NOT EXISTS idx_ce_events_scope ON ce_events(chat_id, branch_id, character_id, kind)");
    db.exec("CREATE INDEX IF NOT EXISTS idx_ce_events_anchor ON ce_events(anchor_message_id)");
    db.exec("CREATE INDEX IF NOT EXISTS idx_ce_beliefs_scope ON ce_beliefs(chat_id, branch_id, character_id)");
    db.exec("CREATE INDEX IF NOT EXISTS idx_ce_goals_scope ON ce_goals(chat_id, branch_id, character_id)");
    db.exec("CREATE INDEX IF NOT EXISTS idx_ce_analysis_branch ON ce_analysis_log(chat_id, branch_id, status)");
    db.exec("CREATE INDEX IF NOT EXISTS idx_ce_runs_chat ON ce_runs(chat_id, started_at)");
    db.exec("CREATE INDEX IF NOT EXISTS idx_ce_retrievals_chat ON ce_retrievals(chat_id, branch_id, created_at)");
  } catch {
    // Character engine indexes are a performance aid only.
  }
  try {
    db.exec("CREATE VIRTUAL TABLE IF NOT EXISTS ce_memory_fts USING fts5(memory_id UNINDEXED, content, tokenize='unicode61')");
  } catch {
    // Without FTS5 memory retrieval falls back to LIKE + vectors.
  }
}
