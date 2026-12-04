UPDATE observation_data_rights
SET record_consent = 'public_summary',
    updated_at = CURRENT_TIMESTAMP
WHERE record_consent = 'private'
  AND visit_id IN (
    SELECT o.observation_id
    FROM observations AS o
    WHERE o.visibility = 'public'
  );
