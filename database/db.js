const { DatabaseSync } = require("node:sqlite");
const path = require("path");

const dbPath = path.join(__dirname, "naivora.db");
const db = new DatabaseSync(dbPath);

db.exec(`
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        display_name TEXT NOT NULL,
        email TEXT NOT NULL COLLATE NOCASE UNIQUE,
        password_hash TEXT,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS conversations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id TEXT NOT NULL,
        title TEXT NOT NULL DEFAULT 'New conversation',
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        conversation_id INTEGER NOT NULL,
        role TEXT NOT NULL CHECK(role IN ('user', 'assistant')),
        content TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (conversation_id)
            REFERENCES conversations(id)
            ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS revoked_tokens (
        token_id TEXT PRIMARY KEY,
        expires_at INTEGER NOT NULL
    );
`);

const userColumns = db.prepare("PRAGMA table_info(users)").all();

if (!userColumns.some(column => column.name === "provider")) {
    db.exec("ALTER TABLE users ADD COLUMN provider TEXT NOT NULL DEFAULT 'email'");
}

if (!userColumns.some(column => column.name === "provider_id")) {
    db.exec("ALTER TABLE users ADD COLUMN provider_id TEXT");
}

db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_users_provider_identity
    ON users(provider, provider_id)
    WHERE provider_id IS NOT NULL;

    CREATE INDEX IF NOT EXISTS idx_conversations_user
    ON conversations(user_id);

    CREATE INDEX IF NOT EXISTS idx_messages_conversation
    ON messages(conversation_id);
`);

const conversationColumns = db.prepare(
    "PRAGMA table_info(conversations)"
).all();

if (!conversationColumns.some(column => column.name === "archived")) {
    db.exec(`
        ALTER TABLE conversations
        ADD COLUMN archived INTEGER NOT NULL DEFAULT 0
    `);
}


db.exec(`
    CREATE TABLE IF NOT EXISTS user_question_cycles (
        user_id TEXT PRIMARY KEY,
        question_count INTEGER NOT NULL DEFAULT 0
    );
`);


db.exec(`
  CREATE TABLE IF NOT EXISTS image_provider_usage (
    user_id TEXT NOT NULL,
    usage_date TEXT NOT NULL,
    cloudflare_count INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, usage_date)
  );
`);
db.exec(`
  CREATE TABLE IF NOT EXISTS global_image_usage (
    usage_date TEXT PRIMARY KEY,
    cloudflare_count INTEGER NOT NULL DEFAULT 0,
    reserved_count INTEGER NOT NULL DEFAULT 0
  );
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS cloudflare_image_reservations (
    reservation_id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    usage_date TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
`);


db.exec(`
  CREATE TABLE IF NOT EXISTS subscriptions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL,
    plan TEXT NOT NULL CHECK(plan IN ('hourly','daily','weekly','monthly','yearly')),
    amount_ugx INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending'
      CHECK(status IN ('pending','active','expired','cancelled')),
    payment_provider TEXT,
    payment_reference TEXT UNIQUE,
    starts_at TEXT,
    expires_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS idx_subscriptions_user_status
  ON subscriptions(user_id, status);
`);


db.exec(`
  CREATE TABLE IF NOT EXISTS openai_usage (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL,
    usage_date TEXT NOT NULL,
    month_key TEXT NOT NULL,
    input_tokens INTEGER NOT NULL DEFAULT 0,
    cached_input_tokens INTEGER NOT NULL DEFAULT 0,
    output_tokens INTEGER NOT NULL DEFAULT 0,
    cost_usd REAL NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE INDEX IF NOT EXISTS idx_openai_usage_user_day
  ON openai_usage(user_id, usage_date);

  CREATE INDEX IF NOT EXISTS idx_openai_usage_user_month
  ON openai_usage(user_id, month_key);

  CREATE INDEX IF NOT EXISTS idx_openai_usage_day
  ON openai_usage(usage_date);

  CREATE TABLE IF NOT EXISTS openai_budget_reservations (
    reservation_id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    usage_date TEXT NOT NULL,
    month_key TEXT NOT NULL,
    reserved_usd REAL NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE INDEX IF NOT EXISTS idx_openai_reservations_user_day
  ON openai_budget_reservations(user_id, usage_date);

  CREATE INDEX IF NOT EXISTS idx_openai_reservations_user_month
  ON openai_budget_reservations(user_id, month_key);

  CREATE INDEX IF NOT EXISTS idx_openai_reservations_day
  ON openai_budget_reservations(usage_date);
`);


db.exec(`
  CREATE TABLE IF NOT EXISTS generated_images (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    conversation_id INTEGER NOT NULL,
    message_id INTEGER,
    prompt TEXT NOT NULL,
    storage_key TEXT NOT NULL UNIQUE,
    mime_type TEXT NOT NULL DEFAULT 'image/png',
    size_bytes INTEGER NOT NULL DEFAULT 0,
    provider TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY(conversation_id) REFERENCES conversations(id) ON DELETE CASCADE,
    FOREIGN KEY(message_id) REFERENCES messages(id) ON DELETE SET NULL
  );

  CREATE INDEX IF NOT EXISTS idx_generated_images_user
    ON generated_images(user_id, created_at);

  CREATE INDEX IF NOT EXISTS idx_generated_images_conversation
    ON generated_images(conversation_id, created_at);

  CREATE TABLE IF NOT EXISTS image_budget_usage (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL,
    usage_date TEXT NOT NULL,
    month_key TEXT NOT NULL,
    cost_usd REAL NOT NULL DEFAULT 0,
    provider TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE INDEX IF NOT EXISTS idx_image_budget_user_day
    ON image_budget_usage(user_id, usage_date);

  CREATE INDEX IF NOT EXISTS idx_image_budget_user_month
    ON image_budget_usage(user_id, month_key);

  CREATE INDEX IF NOT EXISTS idx_image_budget_day
    ON image_budget_usage(usage_date);

  CREATE TABLE IF NOT EXISTS image_budget_reservations (
    reservation_id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    usage_date TEXT NOT NULL,
    month_key TEXT NOT NULL,
    reserved_usd REAL NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE INDEX IF NOT EXISTS idx_image_reservations_user_day
    ON image_budget_reservations(user_id, usage_date);

  CREATE INDEX IF NOT EXISTS idx_image_reservations_user_month
    ON image_budget_reservations(user_id, month_key);

  CREATE INDEX IF NOT EXISTS idx_image_reservations_day
    ON image_budget_reservations(usage_date);
`);


db.exec(`
  CREATE TABLE IF NOT EXISTS teams (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    logo TEXT,
    mission TEXT NOT NULL,
    project_name TEXT NOT NULL,
    project_description TEXT NOT NULL,
    problems TEXT NOT NULL DEFAULT '',
    beneficiaries TEXT NOT NULL DEFAULT '',
    expected_outcomes TEXT NOT NULL DEFAULT '',
    roles TEXT NOT NULL DEFAULT '[]',
    preferred_tools TEXT NOT NULL DEFAULT '[]',
    category TEXT NOT NULL DEFAULT 'General',
    visibility TEXT NOT NULL CHECK(visibility IN ('open','private')),
    workspace_config TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'pending',
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS team_members (
    team_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'member',
    status TEXT NOT NULL DEFAULT 'active',
    joined_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(team_id,user_id),
    FOREIGN KEY(team_id) REFERENCES teams(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS team_invitations (
    id TEXT PRIMARY KEY,
    team_id TEXT NOT NULL,
    invited_user_id TEXT,
    invited_email TEXT,
    invited_by TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(team_id) REFERENCES teams(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS team_messages (
    id TEXT PRIMARY KEY,
    team_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    content TEXT NOT NULL,
    reply_to TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(team_id) REFERENCES teams(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS team_ai_messages (
    id TEXT PRIMARY KEY,
    team_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('user','assistant')),
    content TEXT NOT NULL,
    provider TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(team_id) REFERENCES teams(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_team_ai_messages_history
    ON team_ai_messages(team_id,user_id,created_at);

  CREATE TABLE IF NOT EXISTS team_feature_requests (
    id TEXT PRIMARY KEY,
    team_id TEXT NOT NULL,
    requested_by TEXT NOT NULL,
    request_text TEXT NOT NULL,
    ai_proposal TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    reviewed_by TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(team_id) REFERENCES teams(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS team_workspace_history (
    id TEXT PRIMARY KEY,
    team_id TEXT NOT NULL,
    actor_id TEXT NOT NULL,
    action TEXT NOT NULL,
    details TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(team_id) REFERENCES teams(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS team_subscriptions (
    team_id TEXT PRIMARY KEY,
    plan TEXT NOT NULL DEFAULT 'free',
    status TEXT NOT NULL DEFAULT 'inactive',
    starts_at TEXT,
    expires_at TEXT,
    payment_reference TEXT UNIQUE,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(team_id) REFERENCES teams(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_teams_visibility ON teams(visibility,status);
  CREATE INDEX IF NOT EXISTS idx_team_members_user ON team_members(user_id,status);
  CREATE INDEX IF NOT EXISTS idx_team_messages_team ON team_messages(team_id,created_at);
  CREATE INDEX IF NOT EXISTS idx_team_requests_team ON team_feature_requests(team_id,status);
  CREATE INDEX IF NOT EXISTS idx_team_history_team ON team_workspace_history(team_id,created_at);
`);

module.exports = db;
