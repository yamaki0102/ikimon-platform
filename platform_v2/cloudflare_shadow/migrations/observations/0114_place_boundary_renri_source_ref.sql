INSERT INTO place_source_references (source_reference_id, place_id, source_type, source_id, source_confidence, verification_status, precedence_rank, valid_from)
VALUES ('src_plc_98aaae2aa4bd02fa_redraw', 'plc_98aaae2aa4bd02fa', 'record_extent_redraw', 'renri-redraw-20261204', 0.7, 'source_verified', 40, '2026-12-04T09:00:00Z');
UPDATE place_boundaries SET source_reference_id = 'src_plc_98aaae2aa4bd02fa_redraw' WHERE boundary_id = 'bnd_plc_98aaae2aa4bd02fa_v2';
