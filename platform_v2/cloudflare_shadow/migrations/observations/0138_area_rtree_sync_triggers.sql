CREATE TRIGGER IF NOT EXISTS trg_area_polygon_rtree_ins
AFTER INSERT ON production_import_area_polygon_readmodel
BEGIN
  INSERT OR REPLACE INTO production_import_area_polygon_rtree (id, min_lng, max_lng, min_lat, max_lat)
  VALUES (NEW.rowid, NEW.bbox_min_lng, NEW.bbox_max_lng, NEW.bbox_min_lat, NEW.bbox_max_lat);
END;

CREATE TRIGGER IF NOT EXISTS trg_area_polygon_rtree_upd
AFTER UPDATE OF bbox_min_lng, bbox_max_lng, bbox_min_lat, bbox_max_lat ON production_import_area_polygon_readmodel
BEGIN
  INSERT OR REPLACE INTO production_import_area_polygon_rtree (id, min_lng, max_lng, min_lat, max_lat)
  VALUES (NEW.rowid, NEW.bbox_min_lng, NEW.bbox_max_lng, NEW.bbox_min_lat, NEW.bbox_max_lat);
END;

CREATE TRIGGER IF NOT EXISTS trg_area_polygon_rtree_del
AFTER DELETE ON production_import_area_polygon_readmodel
BEGIN
  DELETE FROM production_import_area_polygon_rtree WHERE id = OLD.rowid;
END;

CREATE TRIGGER IF NOT EXISTS trg_field_point_rtree_ins
AFTER INSERT ON production_import_field_detail_readmodel
WHEN NEW.public_lat IS NOT NULL AND NEW.public_lng IS NOT NULL
BEGIN
  INSERT OR REPLACE INTO production_import_field_point_rtree (id, min_lng, max_lng, min_lat, max_lat)
  VALUES (NEW.rowid, NEW.public_lng, NEW.public_lng, NEW.public_lat, NEW.public_lat);
END;

CREATE TRIGGER IF NOT EXISTS trg_field_point_rtree_upd
AFTER UPDATE OF public_lat, public_lng ON production_import_field_detail_readmodel
BEGIN
  DELETE FROM production_import_field_point_rtree WHERE id = OLD.rowid;
  INSERT INTO production_import_field_point_rtree (id, min_lng, max_lng, min_lat, max_lat)
  SELECT NEW.rowid, NEW.public_lng, NEW.public_lng, NEW.public_lat, NEW.public_lat
   WHERE NEW.public_lat IS NOT NULL AND NEW.public_lng IS NOT NULL;
END;

CREATE TRIGGER IF NOT EXISTS trg_field_point_rtree_del
AFTER DELETE ON production_import_field_detail_readmodel
BEGIN
  DELETE FROM production_import_field_point_rtree WHERE id = OLD.rowid;
END;
