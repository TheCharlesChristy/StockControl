import { createChecksummedMigration, type CanonicalMigrationDefinition } from "./integrity";

/**
 * The assistant's chats and the writes it proposed.
 *
 * A conversation belongs to one person and nobody else reads it, which is why
 * every query against these tables is keyed on `user_id` in the application
 * rather than relying on an Admin to behave. It holds what the person typed
 * and what the assistant answered, in plain text, and is aged out on its own
 * short clock (`RETENTION_CHAT_DAYS`). Photographs sent in a message are never
 * stored; only how many there were.
 *
 * `assistant_actions` is deliberately a separate table with no foreign key to
 * the conversation. It is the record that a named person pressed Confirm on a
 * specific change, which has to outlive the chat that led to it (a person may
 * delete their chat; the stock movement it caused remains, and so must the
 * explanation). The stock ledger holds the movement itself; this holds who
 * approved it, what they were shown, and what happened.
 *
 * Money is held as whole millionths of a US dollar, as in `ai_usage_events`.
 */
export const assistantChatMigrationDefinition = Object.freeze({
  name: "0014_assistant_chat",
  version: 14,
  upStatements: Object.freeze([
    `
      create table stockcontrol.assistant_conversations (
        id uuid primary key,
        user_id uuid not null references stockcontrol.users (id) on delete restrict,
        title varchar(120) not null,
        created_at timestamptz not null default now(),
        updated_at timestamptz not null default now()
      )
    `,
    "create index assistant_conversations_user_idx on stockcontrol.assistant_conversations (user_id, updated_at desc)",
    "create index assistant_conversations_updated_idx on stockcontrol.assistant_conversations (updated_at)",
    `
      create table stockcontrol.assistant_messages (
        id uuid primary key,
        conversation_id uuid not null references stockcontrol.assistant_conversations (id) on delete restrict,
        seq integer not null check (seq >= 1),
        role varchar(10) not null check (role in ('user', 'assistant')),
        body text not null,
        steps jsonb not null default '[]'::jsonb,
        image_count smallint not null default 0 check (image_count >= 0),
        cost_micro_usd bigint not null default 0 check (cost_micro_usd >= 0),
        model_calls smallint not null default 0 check (model_calls >= 0),
        priced boolean not null default true,
        created_at timestamptz not null default now(),
        constraint assistant_messages_order unique (conversation_id, seq)
      )
    `,
    `
      create table stockcontrol.assistant_actions (
        id uuid primary key,
        user_id uuid not null references stockcontrol.users (id) on delete restrict,
        conversation_id uuid,
        message_id uuid,
        tool_name varchar(60) not null check (tool_name ~ '^[a-z][a-z0-9_]*$'),
        arguments jsonb not null,
        summary text not null,
        status varchar(10) not null check (status in ('Pending', 'Confirmed', 'Cancelled', 'Expired', 'Failed')),
        result jsonb,
        failure_code varchar(80),
        created_at timestamptz not null default now(),
        expires_at timestamptz not null,
        decided_at timestamptz
      )
    `,
    "create index assistant_actions_user_idx on stockcontrol.assistant_actions (user_id, created_at desc)",
    "create index assistant_actions_message_idx on stockcontrol.assistant_actions (message_id)",
  ]),
  downStatements: Object.freeze([
    "drop table if exists stockcontrol.assistant_actions",
    "drop table if exists stockcontrol.assistant_messages",
    "drop table if exists stockcontrol.assistant_conversations",
  ]),
} satisfies CanonicalMigrationDefinition);

const checkedMigration = createChecksummedMigration(assistantChatMigrationDefinition);

export const assistantChatMigration = checkedMigration.migration;
export const assistantChatMigrationIntegrity = checkedMigration.descriptor;
