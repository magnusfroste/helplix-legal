-- Helplix tables in SQLite's SQL, translated from the live Supabase schema
-- (supabase/migrations/ is the record it came from; nothing runs those here).
-- Row level security lives in backend.mjs. Data arrives through the import, so no seed rows.

CREATE TABLE profiles (
  id UUID PRIMARY KEY REFERENCES auth_users(id) ON DELETE CASCADE,
  country TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT (now())
);

CREATE TABLE user_roles (
  id UUID PRIMARY KEY DEFAULT (gen_random_uuid()),
  user_id UUID NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('admin', 'user')),
  created_at TIMESTAMPTZ DEFAULT (now()),
  UNIQUE (user_id, role)
);

CREATE TABLE sessions (
  id UUID PRIMARY KEY DEFAULT (gen_random_uuid()),
  title TEXT,
  language TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT (now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT (now()),
  user_id UUID REFERENCES auth_users(id) ON DELETE CASCADE,
  case_type TEXT DEFAULT 'general',
  status TEXT DEFAULT 'active',
  summary TEXT
);
CREATE INDEX idx_sessions_updated_at ON sessions (updated_at DESC);
CREATE INDEX idx_sessions_status ON sessions (status);
CREATE INDEX idx_sessions_user_status ON sessions (user_id, status);

CREATE TABLE log_entries (
  id UUID PRIMARY KEY DEFAULT (gen_random_uuid()),
  session_id UUID NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('question', 'answer', 'system')),
  content TEXT NOT NULL,
  audio_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT (now()),
  user_id UUID REFERENCES auth_users(id) ON DELETE CASCADE
);
CREATE INDEX idx_log_entries_session_id ON log_entries (session_id);
CREATE INDEX idx_log_entries_created_at ON log_entries (created_at);

CREATE TABLE reports (
  id UUID PRIMARY KEY DEFAULT (gen_random_uuid()),
  session_id UUID NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  user_id UUID REFERENCES auth_users(id) ON DELETE CASCADE,
  timeline_report TEXT,
  legal_report TEXT,
  entries_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT (now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT (now()),
  interpretation_report TEXT
);
CREATE INDEX idx_reports_session_id ON reports (session_id);

CREATE TABLE ai_config (
  id UUID PRIMARY KEY DEFAULT (gen_random_uuid()),
  config_key TEXT NOT NULL UNIQUE,
  endpoint_url TEXT NOT NULL,
  api_key TEXT NOT NULL,
  model_name TEXT NOT NULL DEFAULT 'gpt-4o',
  is_active BOOLEAN NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT (now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT (now())
);

CREATE TABLE feature_flags (
  id UUID PRIMARY KEY DEFAULT (gen_random_uuid()),
  feature_key TEXT NOT NULL UNIQUE,
  enabled BOOLEAN NOT NULL DEFAULT 0,
  description TEXT,
  requires_connection TEXT,
  created_at TIMESTAMPTZ DEFAULT (now()),
  updated_at TIMESTAMPTZ DEFAULT (now())
);

CREATE TABLE jurisdiction_prompts (
  id UUID PRIMARY KEY DEFAULT (gen_random_uuid()),
  country_code TEXT NOT NULL UNIQUE,
  system_prompt TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT (now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT (now()),
  question_intensity INTEGER NOT NULL DEFAULT 70 CHECK (question_intensity >= 0 AND question_intensity <= 100)
);

CREATE TABLE phase_instructions (
  id UUID PRIMARY KEY DEFAULT (gen_random_uuid()),
  country_code TEXT NOT NULL,
  phase TEXT NOT NULL,
  instruction TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT (now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT (now()),
  UNIQUE (country_code, phase)
);

CREATE TABLE behavior_guidelines (
  id UUID PRIMARY KEY DEFAULT (gen_random_uuid()),
  country_code TEXT,
  guideline_key TEXT NOT NULL,
  guideline_text TEXT NOT NULL,
  is_enabled BOOLEAN NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT (now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT (now()),
  UNIQUE (country_code, guideline_key)
);

CREATE TABLE report_templates (
  id UUID PRIMARY KEY DEFAULT (gen_random_uuid()),
  country_code TEXT NOT NULL,
  report_type TEXT NOT NULL,
  template_text TEXT NOT NULL,
  section_header TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT (now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT (now()),
  UNIQUE (country_code, report_type)
);

CREATE TABLE test_cases (
  id UUID PRIMARY KEY DEFAULT (gen_random_uuid()),
  country_code TEXT NOT NULL,
  case_type TEXT NOT NULL,
  title TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'synthetic' CHECK (source IN ('synthetic', 'real', 'research')),
  source_url TEXT,
  difficulty TEXT NOT NULL DEFAULT 'medium' CHECK (difficulty IN ('easy', 'medium', 'hard')),
  scenario JSONB NOT NULL DEFAULT ('{}'),
  simulated_answers JSONB NOT NULL DEFAULT ('[]'),
  expected_facts JSONB NOT NULL DEFAULT ('[]'),
  expected_legal_issues JSONB NOT NULL DEFAULT ('[]'),
  expected_timeline JSONB NOT NULL DEFAULT ('[]'),
  scoring_rubric JSONB NOT NULL DEFAULT ('{"fact_coverage": 0.25, "legal_accuracy": 0.30, "professionalism": 0.05, "language_quality": 0.10, "question_quality": 0.15, "timeline_accuracy": 0.15}'),
  created_by UUID REFERENCES auth_users(id) ON DELETE SET NULL,
  is_active BOOLEAN NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT (now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT (now())
);
CREATE INDEX idx_test_cases_country ON test_cases (country_code);
CREATE INDEX idx_test_cases_type ON test_cases (case_type);
CREATE INDEX idx_test_cases_active ON test_cases (is_active);

CREATE TABLE test_runs (
  id UUID PRIMARY KEY DEFAULT (gen_random_uuid()),
  test_case_id UUID NOT NULL REFERENCES test_cases(id) ON DELETE CASCADE,
  ai_config_snapshot JSONB NOT NULL DEFAULT ('{}'),
  conversation_log JSONB NOT NULL DEFAULT ('[]'),
  generated_report JSONB NOT NULL DEFAULT ('{}'),
  started_at TIMESTAMPTZ NOT NULL DEFAULT (now()),
  completed_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'completed', 'failed', 'evaluating')),
  run_by UUID REFERENCES auth_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT (now())
);
CREATE INDEX idx_test_runs_case ON test_runs (test_case_id);
CREATE INDEX idx_test_runs_status ON test_runs (status);

CREATE TABLE test_scores (
  id UUID PRIMARY KEY DEFAULT (gen_random_uuid()),
  test_run_id UUID NOT NULL REFERENCES test_runs(id) ON DELETE CASCADE,
  overall_score INTEGER NOT NULL DEFAULT 0 CHECK (overall_score >= 0 AND overall_score <= 100),
  fact_coverage INTEGER NOT NULL DEFAULT 0 CHECK (fact_coverage >= 0 AND fact_coverage <= 100),
  legal_accuracy INTEGER NOT NULL DEFAULT 0 CHECK (legal_accuracy >= 0 AND legal_accuracy <= 100),
  timeline_accuracy INTEGER NOT NULL DEFAULT 0 CHECK (timeline_accuracy >= 0 AND timeline_accuracy <= 100),
  language_quality INTEGER NOT NULL DEFAULT 0 CHECK (language_quality >= 0 AND language_quality <= 100),
  professionalism INTEGER NOT NULL DEFAULT 0 CHECK (professionalism >= 0 AND professionalism <= 100),
  question_quality INTEGER NOT NULL DEFAULT 0 CHECK (question_quality >= 0 AND question_quality <= 100),
  gap_detection INTEGER NOT NULL DEFAULT 0 CHECK (gap_detection >= 0 AND gap_detection <= 100),
  evaluation_details JSONB NOT NULL DEFAULT ('{}'),
  evaluator_notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT (now())
);
CREATE INDEX idx_test_scores_run ON test_scores (test_run_id);

CREATE TABLE test_benchmarks (
  id UUID PRIMARY KEY DEFAULT (gen_random_uuid()),
  benchmark_date DATE NOT NULL DEFAULT (date('now')),
  country_code TEXT NOT NULL,
  case_type TEXT NOT NULL,
  avg_overall_score NUMERIC NOT NULL DEFAULT 0,
  avg_fact_coverage NUMERIC NOT NULL DEFAULT 0,
  avg_legal_accuracy NUMERIC NOT NULL DEFAULT 0,
  tests_run INTEGER NOT NULL DEFAULT 0,
  ai_config_snapshot JSONB NOT NULL DEFAULT ('{}'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT (now())
);
CREATE INDEX idx_test_benchmarks_date ON test_benchmarks (benchmark_date);
CREATE INDEX idx_test_benchmarks_country ON test_benchmarks (country_code);

-- update_updated_at_column()
CREATE TRIGGER sessions_updated_at AFTER UPDATE ON sessions FOR EACH ROW
BEGIN UPDATE sessions SET updated_at = now() WHERE id = NEW.id AND updated_at = OLD.updated_at; END;
CREATE TRIGGER reports_updated_at AFTER UPDATE ON reports FOR EACH ROW
BEGIN UPDATE reports SET updated_at = now() WHERE id = NEW.id AND updated_at = OLD.updated_at; END;
CREATE TRIGGER feature_flags_updated_at AFTER UPDATE ON feature_flags FOR EACH ROW
BEGIN UPDATE feature_flags SET updated_at = now() WHERE id = NEW.id AND updated_at IS OLD.updated_at; END;
CREATE TRIGGER jurisdiction_prompts_updated_at AFTER UPDATE ON jurisdiction_prompts FOR EACH ROW
BEGIN UPDATE jurisdiction_prompts SET updated_at = now() WHERE id = NEW.id AND updated_at = OLD.updated_at; END;
CREATE TRIGGER phase_instructions_updated_at AFTER UPDATE ON phase_instructions FOR EACH ROW
BEGIN UPDATE phase_instructions SET updated_at = now() WHERE id = NEW.id AND updated_at = OLD.updated_at; END;
CREATE TRIGGER behavior_guidelines_updated_at AFTER UPDATE ON behavior_guidelines FOR EACH ROW
BEGIN UPDATE behavior_guidelines SET updated_at = now() WHERE id = NEW.id AND updated_at = OLD.updated_at; END;
CREATE TRIGGER report_templates_updated_at AFTER UPDATE ON report_templates FOR EACH ROW
BEGIN UPDATE report_templates SET updated_at = now() WHERE id = NEW.id AND updated_at = OLD.updated_at; END;
CREATE TRIGGER ai_config_updated_at AFTER UPDATE ON ai_config FOR EACH ROW
BEGIN UPDATE ai_config SET updated_at = now() WHERE id = NEW.id AND updated_at = OLD.updated_at; END;
CREATE TRIGGER test_cases_updated_at AFTER UPDATE ON test_cases FOR EACH ROW
BEGIN UPDATE test_cases SET updated_at = now() WHERE id = NEW.id AND updated_at = OLD.updated_at; END;

-- handle_new_user(): every new account gets a profile with its country (default SE)
CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth_users FOR EACH ROW
BEGIN
  INSERT INTO profiles (id, country) VALUES (NEW.id, COALESCE(json_extract(NEW.raw_user_meta_data, '$.country'), 'SE'));
END;
