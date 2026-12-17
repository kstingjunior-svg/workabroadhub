-- Reverses 0077_visit_visa_module.sql (+ 0078 seed). Drops ONLY the visit_visa_* tables.
-- Destructive for those tables: export visit_visa_assistance_requests and
-- visit_visa_audit_log first if they hold anything you need.
DROP TABLE IF EXISTS visit_visa_link_checks;
DROP TABLE IF EXISTS visit_visa_checklists;
DROP TABLE IF EXISTS visit_visa_assistance_requests;
DROP TABLE IF EXISTS visit_visa_service_rules;
DROP TABLE IF EXISTS visit_visa_routes;
DROP TABLE IF EXISTS visit_visa_categories;
DROP TABLE IF EXISTS visit_visa_destinations;
DROP TABLE IF EXISTS visit_visa_audit_log;
DROP TABLE IF EXISTS visit_visa_settings;
