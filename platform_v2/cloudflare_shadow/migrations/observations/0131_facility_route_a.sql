UPDATE ext_sources SET facility_id = (SELECT facility_id FROM ext_facilities WHERE name = '浜松医療センター') WHERE source_id = 'J2-05';
UPDATE ext_sources SET facility_id = (SELECT facility_id FROM ext_facilities WHERE name = '静岡市立静岡病院') WHERE source_id = 'J10-04';
UPDATE ext_sources SET facility_id = (SELECT facility_id FROM ext_facilities WHERE name = '磐田市立総合病院') WHERE source_id = 'J10-05';
