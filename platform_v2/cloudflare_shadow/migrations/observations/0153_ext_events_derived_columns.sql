ALTER TABLE ext_events ADD COLUMN fee_basic TEXT;
ALTER TABLE ext_events ADD COLUMN fee_free INTEGER;
ALTER TABLE ext_events ADD COLUMN kids INTEGER;
ALTER TABLE ext_events ADD COLUMN indoor INTEGER;
ALTER TABLE ext_events ADD COLUMN apply_required INTEGER;
ALTER TABLE ext_events ADD COLUMN capacity_text TEXT;
ALTER TABLE ext_events ADD COLUMN topic TEXT NOT NULL DEFAULT 'other';
ALTER TABLE ext_events ADD COLUMN topic_ready INTEGER NOT NULL DEFAULT 0;
ALTER TABLE ext_events ADD COLUMN derived_pending INTEGER NOT NULL DEFAULT 1;
ALTER TABLE ext_events ADD COLUMN fee_state TEXT NOT NULL DEFAULT 'unknown';
ALTER TABLE ext_events ADD COLUMN kids_flag INTEGER NOT NULL DEFAULT 0;
ALTER TABLE ext_events ADD COLUMN rain_flag INTEGER NOT NULL DEFAULT 0;
ALTER TABLE ext_events ADD COLUMN noreserve_flag INTEGER NOT NULL DEFAULT 0;
ALTER TABLE ext_events ADD COLUMN start_day TEXT NOT NULL DEFAULT '';
ALTER TABLE ext_events ADD COLUMN end_day TEXT NOT NULL DEFAULT '';
ALTER TABLE ext_events ADD COLUMN ward_code TEXT NOT NULL DEFAULT '';
ALTER TABLE ext_events ADD COLUMN ward_name TEXT;
ALTER TABLE ext_events ADD COLUMN place_name TEXT;
ALTER TABLE ext_events ADD COLUMN zukan_place_id TEXT;
ALTER TABLE ext_events ADD COLUMN organizer_name TEXT;
ALTER TABLE ext_events ADD COLUMN rep_record_id TEXT;
ALTER TABLE ext_events ADD COLUMN rep_url TEXT;
ALTER TABLE ext_events ADD COLUMN rep_source_name TEXT;
ALTER TABLE ext_events ADD COLUMN rep_fetched_at TEXT;
ALTER TABLE ext_events ADD COLUMN rep_first_seen_at TEXT NOT NULL DEFAULT '';
ALTER TABLE ext_events ADD COLUMN sourced INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS ext_events_list_page ON ext_events(city_unit_id,status,sourced,starts_at,event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_topic ON ext_events(city_unit_id,status,sourced,topic,starts_at,event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_fee_state ON ext_events(city_unit_id,status,sourced,fee_state,starts_at,event_id);
CREATE INDEX IF NOT EXISTS ext_events_place ON ext_events(place_id);
CREATE INDEX IF NOT EXISTS ext_events_org ON ext_events(org_id);

CREATE TABLE IF NOT EXISTS ext_event_stats (
  city_unit_id TEXT NOT NULL,
  status TEXT NOT NULL,
  sourced INTEGER NOT NULL,
  ward_code TEXT NOT NULL,
  category TEXT NOT NULL,
  topic TEXT NOT NULL,
  fee_state TEXT NOT NULL,
  kids_flag INTEGER NOT NULL,
  rain_flag INTEGER NOT NULL,
  noreserve_flag INTEGER NOT NULL,
  start_day TEXT NOT NULL,
  end_day TEXT NOT NULL,
  first_seen_at TEXT NOT NULL,
  n INTEGER NOT NULL,
  PRIMARY KEY (city_unit_id,status,sourced,ward_code,category,topic,fee_state,kids_flag,rain_flag,noreserve_flag,start_day,end_day,first_seen_at)
);
CREATE INDEX IF NOT EXISTS ext_event_stats_city_day ON ext_event_stats(city_unit_id,status,sourced,end_day);
CREATE INDEX IF NOT EXISTS ext_event_stats_city_topic ON ext_event_stats(city_unit_id,status,sourced,topic,ward_code,end_day);

CREATE TABLE IF NOT EXISTS ext_event_ward_stats (
  city_unit_id TEXT NOT NULL,
  status TEXT NOT NULL,
  sourced INTEGER NOT NULL,
  code TEXT NOT NULL,
  start_day TEXT NOT NULL,
  end_day TEXT NOT NULL,
  n INTEGER NOT NULL,
  PRIMARY KEY (city_unit_id,status,sourced,code,start_day,end_day)
);
CREATE INDEX IF NOT EXISTS ext_event_ward_stats_city_day ON ext_event_ward_stats(city_unit_id,status,sourced,end_day);

CREATE VIRTUAL TABLE IF NOT EXISTS ext_event_search USING fts5(title, place_name, ward_name, organizer_name, content='ext_events', content_rowid='rowid', tokenize='trigram');

UPDATE ext_events SET
  fee_basic = (SELECT CASE WHEN json_valid(r.raw_json) THEN json_extract(r.raw_json, '$.fee_basic') END FROM ext_item_sources i JOIN ext_source_records r ON r.record_id = i.record_id JOIN ext_sources s ON s.source_id = r.source_id WHERE i.item_kind = 'event' AND i.item_id = ext_events.event_id AND r.gone_at IS NULL AND s.terms_status <> 'blocked' AND r.url LIKE 'http%' AND trim(s.name) <> '' ORDER BY CASE i.role WHEN 'official' THEN 0 ELSE 1 END, r.record_id LIMIT 1),
  fee_free = (SELECT CASE WHEN json_valid(r.raw_json) THEN json_extract(r.raw_json, '$.fee_free') END FROM ext_item_sources i JOIN ext_source_records r ON r.record_id = i.record_id JOIN ext_sources s ON s.source_id = r.source_id WHERE i.item_kind = 'event' AND i.item_id = ext_events.event_id AND r.gone_at IS NULL AND s.terms_status <> 'blocked' AND r.url LIKE 'http%' AND trim(s.name) <> '' ORDER BY CASE i.role WHEN 'official' THEN 0 ELSE 1 END, r.record_id LIMIT 1),
  kids = (SELECT CASE WHEN json_valid(r.raw_json) THEN json_extract(r.raw_json, '$.kids') END FROM ext_item_sources i JOIN ext_source_records r ON r.record_id = i.record_id JOIN ext_sources s ON s.source_id = r.source_id WHERE i.item_kind = 'event' AND i.item_id = ext_events.event_id AND r.gone_at IS NULL AND s.terms_status <> 'blocked' AND r.url LIKE 'http%' AND trim(s.name) <> '' ORDER BY CASE i.role WHEN 'official' THEN 0 ELSE 1 END, r.record_id LIMIT 1),
  indoor = (SELECT CASE WHEN json_valid(r.raw_json) THEN json_extract(r.raw_json, '$.indoor') END FROM ext_item_sources i JOIN ext_source_records r ON r.record_id = i.record_id JOIN ext_sources s ON s.source_id = r.source_id WHERE i.item_kind = 'event' AND i.item_id = ext_events.event_id AND r.gone_at IS NULL AND s.terms_status <> 'blocked' AND r.url LIKE 'http%' AND trim(s.name) <> '' ORDER BY CASE i.role WHEN 'official' THEN 0 ELSE 1 END, r.record_id LIMIT 1),
  apply_required = (SELECT CASE WHEN json_valid(r.raw_json) THEN json_extract(r.raw_json, '$.apply_required') END FROM ext_item_sources i JOIN ext_source_records r ON r.record_id = i.record_id JOIN ext_sources s ON s.source_id = r.source_id WHERE i.item_kind = 'event' AND i.item_id = ext_events.event_id AND r.gone_at IS NULL AND s.terms_status <> 'blocked' AND r.url LIKE 'http%' AND trim(s.name) <> '' ORDER BY CASE i.role WHEN 'official' THEN 0 ELSE 1 END, r.record_id LIMIT 1),
  capacity_text = (SELECT CASE WHEN json_valid(r.raw_json) THEN json_extract(r.raw_json, '$.capacity_text') END FROM ext_item_sources i JOIN ext_source_records r ON r.record_id = i.record_id JOIN ext_sources s ON s.source_id = r.source_id WHERE i.item_kind = 'event' AND i.item_id = ext_events.event_id AND r.gone_at IS NULL AND s.terms_status <> 'blocked' AND r.url LIKE 'http%' AND trim(s.name) <> '' ORDER BY CASE i.role WHEN 'official' THEN 0 ELSE 1 END, r.record_id LIMIT 1)
WHERE topic_ready = 0;

CREATE TRIGGER IF NOT EXISTS ext_events_after_insert_read_model
AFTER INSERT ON ext_events
BEGIN
  INSERT INTO ext_event_search(rowid, title, place_name, ward_name, organizer_name)
  VALUES (NEW.rowid, NEW.title, NEW.place_name, NEW.ward_name, NEW.organizer_name);
  UPDATE ext_events SET updated_at = updated_at WHERE event_id = NEW.event_id;
END;

CREATE TRIGGER IF NOT EXISTS ext_events_after_update_read_model
AFTER UPDATE ON ext_events
BEGIN
  UPDATE ext_event_stats SET n = n - 1
WHERE city_unit_id = COALESCE(OLD.city_unit_id,'') AND status = OLD.status AND sourced = OLD.sourced AND ward_code = OLD.ward_code AND category = COALESCE(OLD.category,'')
  AND topic = COALESCE(OLD.topic,'other') AND fee_state = OLD.fee_state AND kids_flag = OLD.kids_flag AND rain_flag = OLD.rain_flag AND noreserve_flag = OLD.noreserve_flag
  AND start_day = OLD.start_day AND end_day = OLD.end_day AND first_seen_at = OLD.rep_first_seen_at AND OLD.status = 'active';
DELETE FROM ext_event_stats WHERE n <= 0;
  UPDATE ext_event_ward_stats SET n = n - 1
WHERE city_unit_id = COALESCE(OLD.city_unit_id,'') AND status = OLD.status AND sourced = OLD.sourced AND code = OLD.ward_code
  AND start_day = OLD.start_day AND end_day = OLD.end_day AND OLD.status = 'active' AND OLD.ward_code <> '';
DELETE FROM ext_event_ward_stats WHERE n <= 0;
  INSERT INTO ext_event_search(ext_event_search, rowid, title, place_name, ward_name, organizer_name)
  VALUES ('delete', OLD.rowid, OLD.title, OLD.place_name, OLD.ward_name, OLD.organizer_name);
  UPDATE ext_events SET
  place_name = (SELECT p.name FROM ext_places p WHERE p.place_id = NEW.place_id),
  zukan_place_id = (SELECT p.zukan_place_id FROM ext_places p WHERE p.place_id = NEW.place_id),
  ward_code = COALESCE((SELECT p.admin_unit_id FROM ext_places p WHERE p.place_id = NEW.place_id),''),
  ward_name = (SELECT w.name_ja FROM ext_places p JOIN admin_units w ON w.code = p.admin_unit_id AND w.level = 'ward' WHERE p.place_id = NEW.place_id LIMIT 1),
  organizer_name = (SELECT o.display_name FROM ext_orgs o WHERE o.org_id = NEW.org_id),
  rep_record_id = (SELECT r.record_id FROM ext_item_sources i JOIN ext_source_records r ON r.record_id=i.record_id JOIN ext_sources s ON s.source_id=r.source_id WHERE i.item_kind='event' AND i.item_id=NEW.event_id AND r.gone_at IS NULL AND s.terms_status<>'blocked' AND r.url LIKE 'http%' AND trim(s.name)<>'' ORDER BY CASE i.role WHEN 'official' THEN 0 ELSE 1 END, r.record_id LIMIT 1),
  rep_url = (SELECT r.url FROM ext_item_sources i JOIN ext_source_records r ON r.record_id=i.record_id JOIN ext_sources s ON s.source_id=r.source_id WHERE i.item_kind='event' AND i.item_id=NEW.event_id AND r.gone_at IS NULL AND s.terms_status<>'blocked' AND r.url LIKE 'http%' AND trim(s.name)<>'' ORDER BY CASE i.role WHEN 'official' THEN 0 ELSE 1 END, r.record_id LIMIT 1),
  rep_source_name = (SELECT s.name FROM ext_item_sources i JOIN ext_source_records r ON r.record_id=i.record_id JOIN ext_sources s ON s.source_id=r.source_id WHERE i.item_kind='event' AND i.item_id=NEW.event_id AND r.gone_at IS NULL AND s.terms_status<>'blocked' AND r.url LIKE 'http%' AND trim(s.name)<>'' ORDER BY CASE i.role WHEN 'official' THEN 0 ELSE 1 END, r.record_id LIMIT 1),
  rep_fetched_at = (SELECT r.last_seen_at FROM ext_item_sources i JOIN ext_source_records r ON r.record_id=i.record_id JOIN ext_sources s ON s.source_id=r.source_id WHERE i.item_kind='event' AND i.item_id=NEW.event_id AND r.gone_at IS NULL AND s.terms_status<>'blocked' AND r.url LIKE 'http%' AND trim(s.name)<>'' ORDER BY CASE i.role WHEN 'official' THEN 0 ELSE 1 END, r.record_id LIMIT 1),
  rep_first_seen_at = COALESCE((SELECT r.first_seen_at FROM ext_item_sources i JOIN ext_source_records r ON r.record_id=i.record_id JOIN ext_sources s ON s.source_id=r.source_id WHERE i.item_kind='event' AND i.item_id=NEW.event_id AND r.gone_at IS NULL AND s.terms_status<>'blocked' AND r.url LIKE 'http%' AND trim(s.name)<>'' ORDER BY CASE i.role WHEN 'official' THEN 0 ELSE 1 END, r.record_id LIMIT 1),''),
  sourced = CASE WHEN EXISTS (SELECT 1 FROM ext_item_sources i JOIN ext_source_records r ON r.record_id=i.record_id JOIN ext_sources s ON s.source_id=r.source_id WHERE i.item_kind='event' AND i.item_id=NEW.event_id AND r.gone_at IS NULL AND s.terms_status<>'blocked' AND r.url LIKE 'http%' AND trim(s.name)<>'') THEN 1 ELSE 0 END,
  start_day = COALESCE(date(NEW.starts_at,'+9 hours'),''),
  end_day = COALESCE(date(COALESCE(NEW.ends_at,NEW.starts_at),'+9 hours'),''),
  fee_state = CASE WHEN (COALESCE(NEW.fee_free,0) = 1 OR replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(trim(COALESCE(NULLIF(trim(COALESCE(NEW.fee_text,'')),''), CASE WHEN NEW.fee_free=1 THEN CASE WHEN replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(trim(COALESCE(NEW.fee_basic,'')),'０','0'),'１','1'),'２','2'),'３','3'),'４','4'),'５','5'),'６','6'),'７','7'),'８','8'),'９','9'),'　',' ') IN ('','0','0円','無料') THEN '無料' ELSE trim(NEW.fee_basic) END ELSE COALESCE(trim(NEW.fee_basic),'') END)),'０','0'),'１','1'),'２','2'),'３','3'),'４','4'),'５','5'),'６','6'),'７','7'),'８','8'),'９','9'),'　',' '),' ','') IN ('無料','0','0円')) THEN 'free' WHEN (NOT (COALESCE(NEW.fee_free,0) = 1 OR replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(trim(COALESCE(NULLIF(trim(COALESCE(NEW.fee_text,'')),''), CASE WHEN NEW.fee_free=1 THEN CASE WHEN replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(trim(COALESCE(NEW.fee_basic,'')),'０','0'),'１','1'),'２','2'),'３','3'),'４','4'),'５','5'),'６','6'),'７','7'),'８','8'),'９','9'),'　',' ') IN ('','0','0円','無料') THEN '無料' ELSE trim(NEW.fee_basic) END ELSE COALESCE(trim(NEW.fee_basic),'') END)),'０','0'),'１','1'),'２','2'),'３','3'),'４','4'),'５','5'),'６','6'),'７','7'),'８','8'),'９','9'),'　',' '),' ','') IN ('無料','0','0円')) AND (replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(trim(COALESCE(NULLIF(trim(COALESCE(NEW.fee_text,'')),''), CASE WHEN NEW.fee_free=1 THEN CASE WHEN replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(trim(COALESCE(NEW.fee_basic,'')),'０','0'),'１','1'),'２','2'),'３','3'),'４','4'),'５','5'),'６','6'),'７','7'),'８','8'),'９','9'),'　',' ') IN ('','0','0円','無料') THEN '無料' ELSE trim(NEW.fee_basic) END ELSE COALESCE(trim(NEW.fee_basic),'') END)),'０','0'),'１','1'),'２','2'),'３','3'),'４','4'),'５','5'),'６','6'),'７','7'),'８','8'),'９','9'),'　',' '),' ','') GLOB '*[1-9]*円*' OR instr(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(trim(COALESCE(NULLIF(trim(COALESCE(NEW.fee_text,'')),''), CASE WHEN NEW.fee_free=1 THEN CASE WHEN replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(trim(COALESCE(NEW.fee_basic,'')),'０','0'),'１','1'),'２','2'),'３','3'),'４','4'),'５','5'),'６','6'),'７','7'),'８','8'),'９','9'),'　',' ') IN ('','0','0円','無料') THEN '無料' ELSE trim(NEW.fee_basic) END ELSE COALESCE(trim(NEW.fee_basic),'') END)),'０','0'),'１','1'),'２','2'),'３','3'),'４','4'),'５','5'),'６','6'),'７','7'),'８','8'),'９','9'),'　',' '),' ',''),'有料') > 0)) THEN 'paid' ELSE 'unknown' END,
  kids_flag = CASE WHEN COALESCE(NEW.kids,0) = 1 OR COALESCE(NEW.category,'') = 'こそだて' OR instr(COALESCE(NEW.audience,''),'子ども') > 0 THEN 1 ELSE 0 END,
  rain_flag = CASE WHEN COALESCE(NEW.indoor,0) = 1 THEN 1 WHEN NEW.indoor IS NULL AND (SELECT CASE WHEN (trim(COALESCE(p.name,'')) <> '' AND trim(p.name) <> '非公開の会場' AND NOT (instr(lower(COALESCE(p.name,'')),'学校')>0 OR instr(lower(COALESCE(p.name,'')),'中学校')>0 OR instr(lower(COALESCE(p.name,'')),'高校')>0 OR instr(lower(COALESCE(p.name,'')),'幼稚園')>0 OR instr(lower(COALESCE(p.name,'')),'保育園')>0 OR instr(lower(COALESCE(p.name,'')),'こども園')>0 OR instr(lower(COALESCE(p.name,'')),'児童')>0 OR instr(lower(COALESCE(p.name,'')),'自宅')>0 OR instr(lower(COALESCE(p.name,'')),'住所')>0 OR instr(lower(COALESCE(p.name,'')),'番地')>0 OR instr(lower(COALESCE(p.name,'')),'丁目')>0 OR instr(lower(COALESCE(p.name,'')),'号室')>0 OR instr(lower(COALESCE(p.name,'')),'マンション')>0 OR instr(lower(COALESCE(p.name,'')),'アパート')>0 OR instr(lower(COALESCE(p.name,'')),'寮')>0 OR instr(lower(COALESCE(p.name,'')),'private')>0 OR instr(lower(COALESCE(p.name,'')),'school')>0 OR instr(lower(COALESCE(p.name,'')),'home')>0 OR instr(lower(COALESCE(p.name,'')),'residence')>0 OR instr(lower(COALESCE(p.name,'')),'address')>0 OR instr(lower(COALESCE(p.name,'')),'apartment')>0 OR instr(lower(COALESCE(p.name,'')),'condo')>0 OR instr(lower(COALESCE(p.name,'')),'nursery')>0 OR instr(lower(COALESCE(p.name,'')),'kindergarten')>0) AND (instr(p.name,'科学館')>0 OR instr(p.name,'博物館')>0 OR instr(p.name,'美術館')>0 OR instr(p.name,'図書館')>0 OR instr(p.name,'資料館')>0 OR instr(p.name,'記念館')>0 OR instr(p.name,'公民館')>0 OR instr(p.name,'児童館')>0 OR instr(p.name,'会館')>0 OR instr(p.name,'交流館')>0 OR instr(p.name,'学習館')>0 OR instr(p.name,'体育館')>0 OR instr(p.name,'ギャラリー')>0 OR instr(p.name,'ミュージアム')>0 OR instr(p.name,'シアター')>0 OR instr(p.name,'プラネタリウム')>0 OR instr(p.name,'ホール')>0 OR instr(p.name,'センター')>0 OR instr(p.name,'プラザ')>0 OR instr(p.name,'ドーム')>0 OR instr(p.name,'アクトシティ')>0)) THEN 1 ELSE 0 END FROM ext_places p WHERE p.place_id = NEW.place_id) = 1 THEN 1 ELSE 0 END,
  noreserve_flag = CASE WHEN COALESCE(NEW.apply_required,1) = 0 THEN 1 ELSE 0 END
  WHERE event_id = NEW.event_id;
  INSERT INTO ext_event_search(rowid, title, place_name, ward_name, organizer_name)
  SELECT rowid, title, place_name, ward_name, organizer_name FROM ext_events WHERE event_id = NEW.event_id;
  INSERT INTO ext_event_stats (city_unit_id,status,sourced,ward_code,category,topic,fee_state,kids_flag,rain_flag,noreserve_flag,start_day,end_day,first_seen_at,n)
SELECT COALESCE(city_unit_id,''),status,sourced,ward_code,COALESCE(category,''),COALESCE(topic,'other'),fee_state,kids_flag,rain_flag,noreserve_flag,start_day,end_day,rep_first_seen_at,1
FROM ext_events WHERE event_id = NEW.event_id AND status = 'active'
ON CONFLICT(city_unit_id,status,sourced,ward_code,category,topic,fee_state,kids_flag,rain_flag,noreserve_flag,start_day,end_day,first_seen_at) DO UPDATE SET n = n + 1;
  INSERT INTO ext_event_ward_stats (city_unit_id,status,sourced,code,start_day,end_day,n)
SELECT COALESCE(city_unit_id,''),status,sourced,ward_code,start_day,end_day,1
FROM ext_events WHERE event_id = NEW.event_id AND status = 'active' AND ward_code <> ''
ON CONFLICT(city_unit_id,status,sourced,code,start_day,end_day) DO UPDATE SET n = n + 1;
END;

CREATE TRIGGER IF NOT EXISTS ext_events_after_delete_read_model
AFTER DELETE ON ext_events
BEGIN
  INSERT INTO ext_event_search(ext_event_search, rowid, title, place_name, ward_name, organizer_name)
  VALUES ('delete', OLD.rowid, OLD.title, OLD.place_name, OLD.ward_name, OLD.organizer_name);
  UPDATE ext_event_stats SET n = n - 1
WHERE city_unit_id = COALESCE(OLD.city_unit_id,'') AND status = OLD.status AND sourced = OLD.sourced AND ward_code = OLD.ward_code AND category = COALESCE(OLD.category,'')
  AND topic = COALESCE(OLD.topic,'other') AND fee_state = OLD.fee_state AND kids_flag = OLD.kids_flag AND rain_flag = OLD.rain_flag AND noreserve_flag = OLD.noreserve_flag
  AND start_day = OLD.start_day AND end_day = OLD.end_day AND first_seen_at = OLD.rep_first_seen_at AND OLD.status = 'active';
DELETE FROM ext_event_stats WHERE n <= 0;
  UPDATE ext_event_ward_stats SET n = n - 1
WHERE city_unit_id = COALESCE(OLD.city_unit_id,'') AND status = OLD.status AND sourced = OLD.sourced AND code = OLD.ward_code
  AND start_day = OLD.start_day AND end_day = OLD.end_day AND OLD.status = 'active' AND OLD.ward_code <> '';
DELETE FROM ext_event_ward_stats WHERE n <= 0;
END;

CREATE TRIGGER IF NOT EXISTS ext_item_sources_after_insert_read_model
AFTER INSERT ON ext_item_sources
WHEN NEW.item_kind = 'event'
BEGIN
  UPDATE ext_events SET updated_at = updated_at, derived_pending = 1 WHERE event_id IN (NEW.item_id);
END;

CREATE TRIGGER IF NOT EXISTS ext_item_sources_after_update_read_model
AFTER UPDATE ON ext_item_sources
WHEN NEW.item_kind = 'event'
BEGIN
  UPDATE ext_events SET updated_at = updated_at, derived_pending = 1 WHERE event_id IN (NEW.item_id);
END;

CREATE TRIGGER IF NOT EXISTS ext_item_sources_after_delete_read_model
AFTER DELETE ON ext_item_sources
WHEN OLD.item_kind = 'event'
BEGIN
  UPDATE ext_events SET updated_at = updated_at, derived_pending = 1 WHERE event_id IN (OLD.item_id);
END;

CREATE TRIGGER IF NOT EXISTS ext_source_records_after_insert_read_model
AFTER INSERT ON ext_source_records
WHEN NEW.kind = 'event'
BEGIN
  UPDATE ext_events SET updated_at = updated_at, derived_pending = 1 WHERE event_id IN (SELECT i.item_id FROM ext_item_sources i WHERE i.item_kind = 'event' AND i.record_id = NEW.record_id);
END;

CREATE TRIGGER IF NOT EXISTS ext_source_records_after_update_read_model
AFTER UPDATE ON ext_source_records
WHEN NEW.kind = 'event'
BEGIN
  UPDATE ext_events SET updated_at = updated_at, derived_pending = 1 WHERE event_id IN (SELECT i.item_id FROM ext_item_sources i WHERE i.item_kind = 'event' AND i.record_id = NEW.record_id);
END;

CREATE TRIGGER IF NOT EXISTS ext_source_records_after_delete_read_model
AFTER DELETE ON ext_source_records
WHEN OLD.kind = 'event'
BEGIN
  UPDATE ext_events SET updated_at = updated_at, derived_pending = 1 WHERE event_id IN (SELECT i.item_id FROM ext_item_sources i WHERE i.item_kind = 'event' AND i.record_id = OLD.record_id);
END;

CREATE TRIGGER IF NOT EXISTS ext_sources_after_update_read_model
AFTER UPDATE OF name, terms_status, operator ON ext_sources
BEGIN
  UPDATE ext_events SET updated_at = updated_at, derived_pending = 1 WHERE event_id IN (SELECT i.item_id FROM ext_item_sources i JOIN ext_source_records r ON r.record_id = i.record_id WHERE i.item_kind = 'event' AND r.source_id = NEW.source_id);
END;

CREATE TRIGGER IF NOT EXISTS ext_places_after_update_read_model
AFTER UPDATE OF name, admin_unit_id, zukan_place_id ON ext_places
BEGIN
  UPDATE ext_events SET updated_at = updated_at, derived_pending = 1 WHERE event_id IN (SELECT event_id FROM ext_events WHERE place_id = NEW.place_id);
END;

CREATE TRIGGER IF NOT EXISTS ext_places_after_delete_read_model
AFTER DELETE ON ext_places
BEGIN
  UPDATE ext_events SET updated_at = updated_at, derived_pending = 1 WHERE event_id IN (SELECT event_id FROM ext_events WHERE place_id = OLD.place_id);
END;

CREATE TRIGGER IF NOT EXISTS ext_orgs_after_update_read_model
AFTER UPDATE OF display_name ON ext_orgs
BEGIN
  UPDATE ext_events SET updated_at = updated_at, derived_pending = 1 WHERE event_id IN (SELECT event_id FROM ext_events WHERE org_id = NEW.org_id);
END;

CREATE TRIGGER IF NOT EXISTS ext_orgs_after_delete_read_model
AFTER DELETE ON ext_orgs
BEGIN
  UPDATE ext_events SET updated_at = updated_at, derived_pending = 1 WHERE event_id IN (SELECT event_id FROM ext_events WHERE org_id = OLD.org_id);
END;

CREATE TRIGGER IF NOT EXISTS admin_units_after_update_read_model
AFTER UPDATE OF name_ja, parent_code, level, valid_to ON admin_units
BEGIN
  UPDATE ext_events SET updated_at = updated_at, derived_pending = 1 WHERE event_id IN (SELECT e.event_id FROM ext_events e JOIN ext_places p ON p.place_id = e.place_id WHERE p.admin_unit_id IN (NEW.code, OLD.code));
END;

UPDATE ext_events SET updated_at = updated_at;
INSERT INTO ext_event_search(ext_event_search) VALUES('rebuild');
