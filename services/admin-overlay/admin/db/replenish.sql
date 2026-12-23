-- Drop only the versioning tables; user cases and migration history are kept.
-- The Makefile asks for confirmation. The scripts run this and the migrations
-- that create these tables in one transaction, so a failure restores the
-- previous tables and data. At its restart the admin service makes the
-- SiS 4.0 template and puts it live.

DROP TABLE IF EXISTS live, version_instrument_images, version_instruments, version_documents, prompts, document_chunks, documents, instrument_images, instruments, template_versions, templates, settings;
