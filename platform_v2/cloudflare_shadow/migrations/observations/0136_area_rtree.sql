CREATE VIRTUAL TABLE IF NOT EXISTS production_import_area_polygon_rtree USING rtree(id, min_lng, max_lng, min_lat, max_lat);
INSERT INTO production_import_area_polygon_rtree (id, min_lng, max_lng, min_lat, max_lat)
SELECT rowid, bbox_min_lng, bbox_max_lng, bbox_min_lat, bbox_max_lat
  FROM production_import_area_polygon_readmodel;

CREATE VIRTUAL TABLE IF NOT EXISTS production_import_field_point_rtree USING rtree(id, min_lng, max_lng, min_lat, max_lat);
INSERT INTO production_import_field_point_rtree (id, min_lng, max_lng, min_lat, max_lat)
SELECT rowid, public_lng, public_lng, public_lat, public_lat
  FROM production_import_field_detail_readmodel
 WHERE public_lat IS NOT NULL AND public_lng IS NOT NULL;
