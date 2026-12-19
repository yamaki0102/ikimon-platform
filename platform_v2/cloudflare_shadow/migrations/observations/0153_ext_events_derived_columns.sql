ALTER TABLE ext_events ADD COLUMN fee_basic TEXT;
ALTER TABLE ext_events ADD COLUMN fee_free INTEGER;
ALTER TABLE ext_events ADD COLUMN kids INTEGER;
ALTER TABLE ext_events ADD COLUMN indoor INTEGER;
ALTER TABLE ext_events ADD COLUMN apply_required INTEGER;
ALTER TABLE ext_events ADD COLUMN capacity_text TEXT;
ALTER TABLE ext_events ADD COLUMN topic TEXT;

CREATE INDEX IF NOT EXISTS ext_events_city_status_starts ON ext_events(city_unit_id, status, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_city_status_topic ON ext_events(city_unit_id, status, topic);
CREATE INDEX IF NOT EXISTS ext_events_city_status_fee_free ON ext_events(city_unit_id, status, fee_free);

UPDATE ext_events SET
  fee_basic = COALESCE(fee_basic, (SELECT CASE WHEN json_valid(r.raw_json) THEN json_extract(r.raw_json, '$.fee_basic') END FROM ext_item_sources i JOIN ext_source_records r ON r.record_id = i.record_id JOIN ext_sources s ON s.source_id = r.source_id WHERE i.item_kind = 'event' AND i.item_id = ext_events.event_id AND r.gone_at IS NULL AND s.terms_status <> 'blocked' AND r.url LIKE 'http%' AND trim(s.name) <> '' ORDER BY CASE i.role WHEN 'official' THEN 0 ELSE 1 END, r.record_id LIMIT 1)),
  fee_free = COALESCE(fee_free, (SELECT CASE WHEN json_valid(r.raw_json) THEN json_extract(r.raw_json, '$.fee_free') END FROM ext_item_sources i JOIN ext_source_records r ON r.record_id = i.record_id JOIN ext_sources s ON s.source_id = r.source_id WHERE i.item_kind = 'event' AND i.item_id = ext_events.event_id AND r.gone_at IS NULL AND s.terms_status <> 'blocked' AND r.url LIKE 'http%' AND trim(s.name) <> '' ORDER BY CASE i.role WHEN 'official' THEN 0 ELSE 1 END, r.record_id LIMIT 1)),
  kids = COALESCE(kids, (SELECT CASE WHEN json_valid(r.raw_json) THEN json_extract(r.raw_json, '$.kids') END FROM ext_item_sources i JOIN ext_source_records r ON r.record_id = i.record_id JOIN ext_sources s ON s.source_id = r.source_id WHERE i.item_kind = 'event' AND i.item_id = ext_events.event_id AND r.gone_at IS NULL AND s.terms_status <> 'blocked' AND r.url LIKE 'http%' AND trim(s.name) <> '' ORDER BY CASE i.role WHEN 'official' THEN 0 ELSE 1 END, r.record_id LIMIT 1)),
  indoor = COALESCE(indoor, (SELECT CASE WHEN json_valid(r.raw_json) THEN json_extract(r.raw_json, '$.indoor') END FROM ext_item_sources i JOIN ext_source_records r ON r.record_id = i.record_id JOIN ext_sources s ON s.source_id = r.source_id WHERE i.item_kind = 'event' AND i.item_id = ext_events.event_id AND r.gone_at IS NULL AND s.terms_status <> 'blocked' AND r.url LIKE 'http%' AND trim(s.name) <> '' ORDER BY CASE i.role WHEN 'official' THEN 0 ELSE 1 END, r.record_id LIMIT 1)),
  apply_required = COALESCE(apply_required, (SELECT CASE WHEN json_valid(r.raw_json) THEN json_extract(r.raw_json, '$.apply_required') END FROM ext_item_sources i JOIN ext_source_records r ON r.record_id = i.record_id JOIN ext_sources s ON s.source_id = r.source_id WHERE i.item_kind = 'event' AND i.item_id = ext_events.event_id AND r.gone_at IS NULL AND s.terms_status <> 'blocked' AND r.url LIKE 'http%' AND trim(s.name) <> '' ORDER BY CASE i.role WHEN 'official' THEN 0 ELSE 1 END, r.record_id LIMIT 1)),
  capacity_text = COALESCE(capacity_text, (SELECT CASE WHEN json_valid(r.raw_json) THEN json_extract(r.raw_json, '$.capacity_text') END FROM ext_item_sources i JOIN ext_source_records r ON r.record_id = i.record_id JOIN ext_sources s ON s.source_id = r.source_id WHERE i.item_kind = 'event' AND i.item_id = ext_events.event_id AND r.gone_at IS NULL AND s.terms_status <> 'blocked' AND r.url LIKE 'http%' AND trim(s.name) <> '' ORDER BY CASE i.role WHEN 'official' THEN 0 ELSE 1 END, r.record_id LIMIT 1))
WHERE topic IS NULL;

CREATE TRIGGER IF NOT EXISTS ext_events_derived_after_insert
AFTER INSERT ON ext_events
WHEN NEW.topic IS NULL
BEGIN
  UPDATE ext_events SET
    fee_basic = COALESCE(fee_basic, (SELECT CASE WHEN json_valid(r.raw_json) THEN json_extract(r.raw_json, '$.fee_basic') END FROM ext_item_sources i JOIN ext_source_records r ON r.record_id = i.record_id JOIN ext_sources s ON s.source_id = r.source_id WHERE i.item_kind = 'event' AND i.item_id = NEW.event_id AND r.gone_at IS NULL AND s.terms_status <> 'blocked' AND r.url LIKE 'http%' AND trim(s.name) <> '' ORDER BY CASE i.role WHEN 'official' THEN 0 ELSE 1 END, r.record_id LIMIT 1)),
    fee_free = COALESCE(fee_free, (SELECT CASE WHEN json_valid(r.raw_json) THEN json_extract(r.raw_json, '$.fee_free') END FROM ext_item_sources i JOIN ext_source_records r ON r.record_id = i.record_id JOIN ext_sources s ON s.source_id = r.source_id WHERE i.item_kind = 'event' AND i.item_id = NEW.event_id AND r.gone_at IS NULL AND s.terms_status <> 'blocked' AND r.url LIKE 'http%' AND trim(s.name) <> '' ORDER BY CASE i.role WHEN 'official' THEN 0 ELSE 1 END, r.record_id LIMIT 1)),
    kids = COALESCE(kids, (SELECT CASE WHEN json_valid(r.raw_json) THEN json_extract(r.raw_json, '$.kids') END FROM ext_item_sources i JOIN ext_source_records r ON r.record_id = i.record_id JOIN ext_sources s ON s.source_id = r.source_id WHERE i.item_kind = 'event' AND i.item_id = NEW.event_id AND r.gone_at IS NULL AND s.terms_status <> 'blocked' AND r.url LIKE 'http%' AND trim(s.name) <> '' ORDER BY CASE i.role WHEN 'official' THEN 0 ELSE 1 END, r.record_id LIMIT 1)),
    indoor = COALESCE(indoor, (SELECT CASE WHEN json_valid(r.raw_json) THEN json_extract(r.raw_json, '$.indoor') END FROM ext_item_sources i JOIN ext_source_records r ON r.record_id = i.record_id JOIN ext_sources s ON s.source_id = r.source_id WHERE i.item_kind = 'event' AND i.item_id = NEW.event_id AND r.gone_at IS NULL AND s.terms_status <> 'blocked' AND r.url LIKE 'http%' AND trim(s.name) <> '' ORDER BY CASE i.role WHEN 'official' THEN 0 ELSE 1 END, r.record_id LIMIT 1)),
    apply_required = COALESCE(apply_required, (SELECT CASE WHEN json_valid(r.raw_json) THEN json_extract(r.raw_json, '$.apply_required') END FROM ext_item_sources i JOIN ext_source_records r ON r.record_id = i.record_id JOIN ext_sources s ON s.source_id = r.source_id WHERE i.item_kind = 'event' AND i.item_id = NEW.event_id AND r.gone_at IS NULL AND s.terms_status <> 'blocked' AND r.url LIKE 'http%' AND trim(s.name) <> '' ORDER BY CASE i.role WHEN 'official' THEN 0 ELSE 1 END, r.record_id LIMIT 1)),
    capacity_text = COALESCE(capacity_text, (SELECT CASE WHEN json_valid(r.raw_json) THEN json_extract(r.raw_json, '$.capacity_text') END FROM ext_item_sources i JOIN ext_source_records r ON r.record_id = i.record_id JOIN ext_sources s ON s.source_id = r.source_id WHERE i.item_kind = 'event' AND i.item_id = NEW.event_id AND r.gone_at IS NULL AND s.terms_status <> 'blocked' AND r.url LIKE 'http%' AND trim(s.name) <> '' ORDER BY CASE i.role WHEN 'official' THEN 0 ELSE 1 END, r.record_id LIMIT 1))
  WHERE event_id = NEW.event_id AND topic IS NULL;
END;

CREATE TRIGGER IF NOT EXISTS ext_item_sources_event_derived_after_insert
AFTER INSERT ON ext_item_sources
WHEN NEW.item_kind = 'event'
BEGIN
  UPDATE ext_events SET
    fee_basic = COALESCE(fee_basic, (SELECT CASE WHEN json_valid(r.raw_json) THEN json_extract(r.raw_json, '$.fee_basic') END FROM ext_item_sources i JOIN ext_source_records r ON r.record_id = i.record_id JOIN ext_sources s ON s.source_id = r.source_id WHERE i.item_kind = 'event' AND i.item_id = NEW.item_id AND r.gone_at IS NULL AND s.terms_status <> 'blocked' AND r.url LIKE 'http%' AND trim(s.name) <> '' ORDER BY CASE i.role WHEN 'official' THEN 0 ELSE 1 END, r.record_id LIMIT 1)),
    fee_free = COALESCE(fee_free, (SELECT CASE WHEN json_valid(r.raw_json) THEN json_extract(r.raw_json, '$.fee_free') END FROM ext_item_sources i JOIN ext_source_records r ON r.record_id = i.record_id JOIN ext_sources s ON s.source_id = r.source_id WHERE i.item_kind = 'event' AND i.item_id = NEW.item_id AND r.gone_at IS NULL AND s.terms_status <> 'blocked' AND r.url LIKE 'http%' AND trim(s.name) <> '' ORDER BY CASE i.role WHEN 'official' THEN 0 ELSE 1 END, r.record_id LIMIT 1)),
    kids = COALESCE(kids, (SELECT CASE WHEN json_valid(r.raw_json) THEN json_extract(r.raw_json, '$.kids') END FROM ext_item_sources i JOIN ext_source_records r ON r.record_id = i.record_id JOIN ext_sources s ON s.source_id = r.source_id WHERE i.item_kind = 'event' AND i.item_id = NEW.item_id AND r.gone_at IS NULL AND s.terms_status <> 'blocked' AND r.url LIKE 'http%' AND trim(s.name) <> '' ORDER BY CASE i.role WHEN 'official' THEN 0 ELSE 1 END, r.record_id LIMIT 1)),
    indoor = COALESCE(indoor, (SELECT CASE WHEN json_valid(r.raw_json) THEN json_extract(r.raw_json, '$.indoor') END FROM ext_item_sources i JOIN ext_source_records r ON r.record_id = i.record_id JOIN ext_sources s ON s.source_id = r.source_id WHERE i.item_kind = 'event' AND i.item_id = NEW.item_id AND r.gone_at IS NULL AND s.terms_status <> 'blocked' AND r.url LIKE 'http%' AND trim(s.name) <> '' ORDER BY CASE i.role WHEN 'official' THEN 0 ELSE 1 END, r.record_id LIMIT 1)),
    apply_required = COALESCE(apply_required, (SELECT CASE WHEN json_valid(r.raw_json) THEN json_extract(r.raw_json, '$.apply_required') END FROM ext_item_sources i JOIN ext_source_records r ON r.record_id = i.record_id JOIN ext_sources s ON s.source_id = r.source_id WHERE i.item_kind = 'event' AND i.item_id = NEW.item_id AND r.gone_at IS NULL AND s.terms_status <> 'blocked' AND r.url LIKE 'http%' AND trim(s.name) <> '' ORDER BY CASE i.role WHEN 'official' THEN 0 ELSE 1 END, r.record_id LIMIT 1)),
    capacity_text = COALESCE(capacity_text, (SELECT CASE WHEN json_valid(r.raw_json) THEN json_extract(r.raw_json, '$.capacity_text') END FROM ext_item_sources i JOIN ext_source_records r ON r.record_id = i.record_id JOIN ext_sources s ON s.source_id = r.source_id WHERE i.item_kind = 'event' AND i.item_id = NEW.item_id AND r.gone_at IS NULL AND s.terms_status <> 'blocked' AND r.url LIKE 'http%' AND trim(s.name) <> '' ORDER BY CASE i.role WHEN 'official' THEN 0 ELSE 1 END, r.record_id LIMIT 1))
  WHERE event_id = NEW.item_id AND topic IS NULL;
END;

CREATE TRIGGER IF NOT EXISTS ext_source_records_event_derived_after_insert
AFTER INSERT ON ext_source_records
WHEN NEW.kind = 'event'
BEGIN
  UPDATE ext_events SET
    fee_basic = COALESCE(fee_basic, CASE WHEN json_valid(NEW.raw_json) THEN json_extract(NEW.raw_json, '$.fee_basic') END),
    fee_free = COALESCE(fee_free, CASE WHEN json_valid(NEW.raw_json) THEN json_extract(NEW.raw_json, '$.fee_free') END),
    kids = COALESCE(kids, CASE WHEN json_valid(NEW.raw_json) THEN json_extract(NEW.raw_json, '$.kids') END),
    indoor = COALESCE(indoor, CASE WHEN json_valid(NEW.raw_json) THEN json_extract(NEW.raw_json, '$.indoor') END),
    apply_required = COALESCE(apply_required, CASE WHEN json_valid(NEW.raw_json) THEN json_extract(NEW.raw_json, '$.apply_required') END),
    capacity_text = COALESCE(capacity_text, CASE WHEN json_valid(NEW.raw_json) THEN json_extract(NEW.raw_json, '$.capacity_text') END)
  WHERE topic IS NULL AND event_id IN (SELECT i.item_id FROM ext_item_sources i WHERE i.item_kind = 'event' AND i.record_id = NEW.record_id);
END;

CREATE TRIGGER IF NOT EXISTS ext_source_records_event_derived_after_update
AFTER UPDATE OF raw_json ON ext_source_records
WHEN NEW.kind = 'event'
BEGIN
  UPDATE ext_events SET
    fee_basic = COALESCE(fee_basic, CASE WHEN json_valid(NEW.raw_json) THEN json_extract(NEW.raw_json, '$.fee_basic') END),
    fee_free = COALESCE(fee_free, CASE WHEN json_valid(NEW.raw_json) THEN json_extract(NEW.raw_json, '$.fee_free') END),
    kids = COALESCE(kids, CASE WHEN json_valid(NEW.raw_json) THEN json_extract(NEW.raw_json, '$.kids') END),
    indoor = COALESCE(indoor, CASE WHEN json_valid(NEW.raw_json) THEN json_extract(NEW.raw_json, '$.indoor') END),
    apply_required = COALESCE(apply_required, CASE WHEN json_valid(NEW.raw_json) THEN json_extract(NEW.raw_json, '$.apply_required') END),
    capacity_text = COALESCE(capacity_text, CASE WHEN json_valid(NEW.raw_json) THEN json_extract(NEW.raw_json, '$.capacity_text') END)
  WHERE topic IS NULL AND event_id IN (SELECT i.item_id FROM ext_item_sources i WHERE i.item_kind = 'event' AND i.record_id = NEW.record_id);
END;
