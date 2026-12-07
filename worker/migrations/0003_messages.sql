-- Conversation text: the one place it is kept (PLAN section 6). Only complete question/answer
-- pairs are written; the prompt takes the last turns of a session from here, never from the
-- client. Deletion by session and the 30-day TTL come with the chat UI (stage 3.5).
CREATE TABLE messages (
  id INTEGER PRIMARY KEY,
  sid TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  text TEXT NOT NULL,
  created_at INTEGER NOT NULL
) STRICT;

CREATE INDEX messages_by_session ON messages (sid, id);
CREATE INDEX messages_by_age ON messages (created_at);
