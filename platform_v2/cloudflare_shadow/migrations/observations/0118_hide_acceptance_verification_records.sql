UPDATE observations
SET emergency_hidden = 1
WHERE observation_id IN (
  'acceptance-v1-obs-01',
  'acceptance-v1-obs-02',
  'acceptance-v1-obs-03',
  'acceptance-v1-obs-04',
  'acceptance-v1-obs-05',
  'acceptance-v1-obs-06',
  'acceptance-v1-obs-07',
  'acceptance-v1-obs-08',
  'acceptance-v1-obs-09'
)
AND emergency_hidden = 0;
