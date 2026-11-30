-- Durable application state. Each namespace is isolated (for example production/preview).
-- Seed/import scripts insert only missing namespaces; this migration never replaces data.
CREATE TABLE IF NOT EXISTS public.app_state (
  namespace text PRIMARY KEY,
  state jsonb NOT NULL,
  revision bigint NOT NULL DEFAULT 0 CHECK (revision >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);
