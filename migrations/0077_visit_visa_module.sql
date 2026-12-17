-- 2026-12-17: Visit Visa Assistance module (additive only — no existing table touched).
-- Reverse with migrations/0077_visit_visa_module.down.sql.
--
-- All tables are server-only: RLS is ON with NO policies, so the anon /
-- authenticated Supabase roles can neither read nor write them. The Express
-- API (service connection) is the only reader/writer and enforces:
--   • public: active destinations + PUBLISHED routes only;
--   • admin (isAuthenticated + isAdmin): everything, every write audited.
-- No passport scans / bank statements are stored anywhere in this module.

CREATE TABLE IF NOT EXISTS visit_visa_destinations (
  id             varchar(36)  PRIMARY KEY DEFAULT gen_random_uuid()::text,
  country_code   varchar(3)   NOT NULL UNIQUE,
  name           text         NOT NULL,
  slug           varchar(80)  NOT NULL UNIQUE,
  region         text         NOT NULL,
  flag           varchar(16)  NOT NULL DEFAULT '',
  is_schengen    boolean      NOT NULL DEFAULT false,
  active         boolean      NOT NULL DEFAULT true,
  display_order  integer      NOT NULL DEFAULT 100,
  created_at     timestamptz  NOT NULL DEFAULT now(),
  updated_at     timestamptz  NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS visit_visa_categories (
  id                  varchar(36) PRIMARY KEY DEFAULT gen_random_uuid()::text,
  destination_id      varchar(36) NOT NULL REFERENCES visit_visa_destinations(id),
  name                text        NOT NULL,
  purposes            text[]      NOT NULL DEFAULT '{}',
  stay_summary        text,
  conditions_summary  text,
  schengen_group      varchar(40),
  active              boolean     NOT NULL DEFAULT true,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS visit_visa_categories_dest_idx ON visit_visa_categories (destination_id);

CREATE TABLE IF NOT EXISTS visit_visa_routes (
  id                 varchar(36) PRIMARY KEY DEFAULT gen_random_uuid()::text,
  destination_id     varchar(36) NOT NULL REFERENCES visit_visa_destinations(id),
  category_id        varchar(36) NOT NULL REFERENCES visit_visa_categories(id),
  nationality        varchar(3)  NOT NULL,
  passport_type      varchar(20) NOT NULL,
  residence_country  varchar(3)  NOT NULL,
  route_type         varchar(80) NOT NULL,
  application_url    text,
  requirements_url   text,
  appointment_url    text,
  extra_links        jsonb       NOT NULL DEFAULT '[]',
  applicant_route    text        NOT NULL,
  eligibility_note   text,
  extra_caveat       text,
  sponsor_notes      text,
  steps              jsonb       NOT NULL DEFAULT '[]',
  actions            jsonb       NOT NULL DEFAULT '[]',
  dataset_status     varchar(80),
  status             varchar(20) NOT NULL DEFAULT 'draft'
                     CHECK (status IN ('draft','verified','published','needs_review','disabled')),
  last_verified_at   timestamptz,
  verified_by        text,
  review_note        text,
  source_urls        jsonb       NOT NULL DEFAULT '[]',
  approved_by        text,
  published_at       timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (destination_id, category_id, nationality, passport_type, residence_country)
);
CREATE INDEX IF NOT EXISTS visit_visa_routes_dest_idx ON visit_visa_routes (destination_id, status);

CREATE TABLE IF NOT EXISTS visit_visa_checklists (
  id                varchar(36) PRIMARY KEY DEFAULT gen_random_uuid()::text,
  route_id          varchar(36) NOT NULL REFERENCES visit_visa_routes(id),
  item              text        NOT NULL,
  requirement       varchar(12) NOT NULL DEFAULT 'required' CHECK (requirement IN ('required','conditional')),
  notes             text,
  source_url        text,
  last_verified_at  timestamptz,
  active            boolean     NOT NULL DEFAULT true,
  display_order     integer     NOT NULL DEFAULT 100,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS visit_visa_checklists_route_idx ON visit_visa_checklists (route_id);

CREATE TABLE IF NOT EXISTS visit_visa_service_rules (
  id                   varchar(36) PRIMARY KEY DEFAULT gen_random_uuid()::text,
  destination_id       varchar(36) NOT NULL REFERENCES visit_visa_destinations(id),
  service_type         varchar(40) NOT NULL,
  mode                 varchar(40) NOT NULL DEFAULT 'directory_only'
                       CHECK (mode IN ('directory_only','administrative_support_only','regulated_partner_required','paid_support_approved')),
  legal_basis          text,
  source_url           text,
  authorised_provider  text,
  approved_by          text,
  approved_at          timestamptz,
  note                 text,
  updated_at           timestamptz NOT NULL DEFAULT now(),
  UNIQUE (destination_id, service_type)
);

CREATE TABLE IF NOT EXISTS visit_visa_assistance_requests (
  id                 varchar(36) PRIMARY KEY DEFAULT gen_random_uuid()::text,
  reference          varchar(16) NOT NULL UNIQUE,
  user_id            varchar(64),
  nationality        varchar(3)  NOT NULL,
  passport_type      varchar(20) NOT NULL,
  residence_country  varchar(3)  NOT NULL,
  destination_id     varchar(36) NOT NULL REFERENCES visit_visa_destinations(id),
  purpose            varchar(20) NOT NULL,
  support_type       varchar(30) NOT NULL,
  contact_name       text        NOT NULL,
  contact_phone      varchar(32),
  contact_email      text,
  preferred_channel  varchar(16) NOT NULL DEFAULT 'whatsapp',
  message            text,
  consent_contact    boolean     NOT NULL,
  consent_text       text        NOT NULL,
  consented_at       timestamptz NOT NULL,
  status             varchar(20) NOT NULL DEFAULT 'new' CHECK (status IN ('new','contacted','closed','spam')),
  assigned_to        text,
  staff_note         text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS visit_visa_requests_status_idx ON visit_visa_assistance_requests (status, created_at DESC);

CREATE TABLE IF NOT EXISTS visit_visa_audit_log (
  id           bigserial   PRIMARY KEY,
  entity       varchar(40) NOT NULL,
  entity_id    varchar(64),
  action       varchar(40) NOT NULL,
  old_value    jsonb,
  new_value    jsonb,
  actor_id     varchar(64),
  actor_email  text,
  reason       text,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS visit_visa_audit_entity_idx ON visit_visa_audit_log (entity, entity_id, created_at DESC);

CREATE TABLE IF NOT EXISTS visit_visa_link_checks (
  id           bigserial   PRIMARY KEY,
  route_id     varchar(36) NOT NULL REFERENCES visit_visa_routes(id),
  field        varchar(40) NOT NULL,
  url          text        NOT NULL,
  http_status  integer,
  result       varchar(24) NOT NULL,
  final_url    text,
  warning      text,
  checked_by   varchar(64),
  checked_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS visit_visa_link_checks_route_idx ON visit_visa_link_checks (route_id, checked_at DESC);

CREATE TABLE IF NOT EXISTS visit_visa_settings (
  key         varchar(60) PRIMARY KEY,
  value       jsonb       NOT NULL,
  updated_by  text,
  updated_at  timestamptz NOT NULL DEFAULT now()
);
INSERT INTO visit_visa_settings (key, value, updated_by)
VALUES ('review_threshold_days', '30'::jsonb, 'migration 0077')
ON CONFLICT (key) DO NOTHING;

ALTER TABLE visit_visa_destinations        ENABLE ROW LEVEL SECURITY;
ALTER TABLE visit_visa_categories          ENABLE ROW LEVEL SECURITY;
ALTER TABLE visit_visa_routes              ENABLE ROW LEVEL SECURITY;
ALTER TABLE visit_visa_checklists          ENABLE ROW LEVEL SECURITY;
ALTER TABLE visit_visa_service_rules       ENABLE ROW LEVEL SECURITY;
ALTER TABLE visit_visa_assistance_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE visit_visa_audit_log           ENABLE ROW LEVEL SECURITY;
ALTER TABLE visit_visa_link_checks         ENABLE ROW LEVEL SECURITY;
ALTER TABLE visit_visa_settings            ENABLE ROW LEVEL SECURITY;
