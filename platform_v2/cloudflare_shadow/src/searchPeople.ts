import type { Env } from "./core/env";

export interface SearchPerson {
  userId: string;
  displayName: string;
}

const MAX_RESULTS = 50;

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (character) => `\\${character}`);
}

/**
 * Lists people for the "who" axis of search.
 *
 * A person is eligible only when all three conditions hold:
 * 1. CORE_DB personal_pages has a row that the existing personal-page read path treats as public
 *    (published and a parseable, non-null document).
 * 2. OBS_DB zukan_profile_visibility has is_public = 1 for the user.
 * 3. CORE_DB auth_users has the user; auth_users.display_name is the name shown.
 *
 * Reads each database at most once, never throws, and returns [] on any failure.
 */
export async function listSearchPeople(env: Env, nameFilter?: string): Promise<SearchPerson[]> {
  try {
    const visibility = await env.OBS_DB
      .prepare("SELECT user_id FROM zukan_profile_visibility WHERE is_public = 1")
      .all<{ user_id: string }>();
    const publicUserIds = (visibility.results ?? [])
      .map((row) => row.user_id)
      .filter((userId): userId is string => typeof userId === "string" && userId.length > 0);
    if (publicUserIds.length === 0) return [];

    const params: Array<string | number | null> = [JSON.stringify(publicUserIds)];
    let nameClause = "";
    if (typeof nameFilter === "string") {
      nameClause = ` AND LOWER(u.display_name) LIKE ?${params.length + 1} ESCAPE '\\'`;
      params.push(`%${escapeLike(nameFilter.toLowerCase())}%`);
    }

    const rows = await env.CORE_DB
      .prepare(
        `SELECT u.user_id AS user_id, u.display_name AS display_name
           FROM auth_users u
          WHERE EXISTS (
                  SELECT 1
                    FROM personal_pages p
                   WHERE p.owner_user_id = u.user_id
                     AND p.published <> 0
                     AND CASE
                           WHEN typeof(p.document_json) = 'text' THEN
                             CASE
                               WHEN json_valid(p.document_json) THEN
                                 CASE WHEN json_type(p.document_json) <> 'null' THEN 1 ELSE 0 END
                               ELSE 0
                             END
                           ELSE 0
                         END = 1
                )
            AND u.user_id IN (SELECT value FROM json_each(?1))
            ${nameClause}
          ORDER BY u.display_name ASC, u.user_id ASC
          LIMIT ${MAX_RESULTS}`,
      )
      .bind(...params)
      .all<{ user_id: string; display_name: string }>();

    return (rows.results ?? []).map((row) => ({
      userId: row.user_id,
      displayName: row.display_name,
    }));
  } catch {
    return [];
  }
}
