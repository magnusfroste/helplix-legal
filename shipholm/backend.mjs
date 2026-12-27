// Who may see what – the row level security policies of the live Supabase project
// (pg_policies, 59 in force), one entry per CREATE POLICY. Policies of one command are OR'ed;
// a table without a policy for a command refuses it. Edge functions holding
// SUPABASE_SERVICE_ROLE_KEY pass them all.

// has_role(auth.uid(), 'admin')
const admin = "EXISTS (SELECT 1 FROM user_roles WHERE user_roles.user_id = auth_uid() AND user_roles.role = 'admin')";
const own = 'auth_uid() = user_id';

// Configuration tables: admins write; who reads differs per table.
const adminWrites = (table) => [
  { table, for: 'insert', check: admin },
  { table, for: 'update', using: admin },
  { table, for: 'delete', using: admin },
];
const ownRows = (table) => [
  { table, for: 'select', using: own },
  { table, for: 'insert', check: own },
  { table, for: 'update', using: own, check: own },
  { table, for: 'delete', using: own },
];

export const policies = [
  // A user's own data
  ...ownRows('sessions'),
  ...ownRows('log_entries'),
  ...ownRows('reports'),
  { table: 'profiles', for: 'select', using: 'auth_uid() = id' },
  { table: 'profiles', for: 'insert', check: 'auth_uid() = id' },
  { table: 'profiles', for: 'update', using: 'auth_uid() = id', check: 'auth_uid() = id' },

  // Roles: users see their own, admins see and change all.
  // server.mjs checks an insert after the row is written, so a plain admin check would see the
  // row being inserted and let anyone make themselves admin. Leave that row out of the check,
  // as Postgres does (its WITH CHECK never sees the row it is checking).
  { table: 'user_roles', for: 'select', to: 'authenticated', using: `(auth_uid() = user_id) OR ${admin}` },
  { table: 'user_roles', for: 'insert', check: "EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = auth_uid() AND r.role = 'admin' AND r.rowid <> user_roles.rowid)" },
  { table: 'user_roles', for: 'update', using: admin },
  { table: 'user_roles', for: 'delete', using: admin },

  // Read by every signed-in user, written by admins
  { table: 'feature_flags', for: 'select', to: 'authenticated', using: 'true' },
  ...adminWrites('feature_flags'),
  { table: 'jurisdiction_prompts', for: 'select', to: 'authenticated', using: 'true' },
  ...adminWrites('jurisdiction_prompts'),

  // Read and written by admins only
  ...['behavior_guidelines', 'phase_instructions', 'report_templates'].flatMap((table) => [
    { table, for: 'select', to: 'authenticated', using: admin },
    ...adminWrites(table),
  ]),
  ...['ai_config', 'test_cases', 'test_runs', 'test_scores', 'test_benchmarks'].flatMap((table) => [
    { table, for: 'select', using: admin },
    ...adminWrites(table),
  ]),
];

export const open = [];

export const rpc = {
  // has_role(_user_id uuid, _role app_role) – SECURITY DEFINER in Postgres, so not filtered here either.
  // The edge functions (manage-role, verify-admin, testbench-*, test-ai-connection) call it.
  has_role({ _user_id, _role }, { sql }) {
    return sql('SELECT EXISTS (SELECT 1 FROM user_roles WHERE user_id = ? AND role = ?) AS ok', _user_id, _role)[0]?.ok === 1;
  },
};
