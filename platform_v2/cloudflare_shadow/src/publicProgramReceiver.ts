import {
  parsePublicProgram,
  programDigest,
  ProgramInputError,
  type PublicFeatureBlock,
  type PublicProgram,
} from "../../src/services/publicProgram";
import { containsDiscoveryPersonalInformation } from "./eventDiscoveryPrivacy";

export const PUBLIC_PROGRAM_RECEIVER_SCHEMA = "zukan.public-program-receiver/v1" as const;

export interface PublicProgramReceiverStatement {
  bind(...values: Array<string | number | null>): PublicProgramReceiverStatement;
}

export interface PublicProgramReceiverDatabase {
  prepare(query: string): PublicProgramReceiverStatement;
  batch(statements: PublicProgramReceiverStatement[]): Promise<unknown[]>;
}

export interface PublicProgramReceiverSession {
  sessionId: string;
  organizerUserId: string;
  config: Record<string, unknown>;
}

export interface PublicProgramReceiverDependencies {
  actorUserId: string;
  body: Record<string, unknown>;
  database: PublicProgramReceiverDatabase;
  loadSession(sessionId: string): Promise<PublicProgramReceiverSession | null>;
  loadFeatureSession(sessionId: string): Promise<PublicProgramReceiverSession | null>;
  loadSessionByEventCode(eventCode: string): Promise<PublicProgramReceiverSession | null>;
  loadSessionByFeatureSlug(slug: string): Promise<PublicProgramReceiverSession | null>;
  loadRally(sessionId: string): Promise<unknown>;
}

export type PublicProgramReceiverResult = {
  readonly status: 200 | 201 | 400 | 409 | 422 | 500;
  readonly body: Record<string, unknown>;
};

function receiverConfig(program: PublicProgram, digest: string, confirmed: boolean) {
  return {
    schema: PUBLIC_PROGRAM_RECEIVER_SCHEMA,
    source: "nocosil",
    publicProgramSchema: program.schema,
    publicProgramDigest: digest,
    profile: program.profile,
    placeLabel: program.placeLabel,
    description: program.description,
    conditions: program.conditions,
    ...(program.public_page ? { public_page: program.public_page } : {}),
    ...(program.guides ? { guides: program.guides } : {}),
    ...(program.feature ? { feature: program.feature } : {}),
    public_listed: confirmed,
    program_receiver_private: !confirmed,
  };
}

function featureBlockTexts(block: PublicFeatureBlock): string[] {
  if (block.type === "list") return [...block.items];
  if (block.type === "image") return [block.alt, block.caption ?? ""];
  if (block.type === "quote") return [block.text, block.attribution ?? ""];
  return [block.text];
}

const featureUrlEmailPattern = /[\w.+-]+@[\w.-]+\.[a-z]{2,}|(?:@[^\s@/]{3,})/iu;
const featureUrlTelephonePrefixPattern = /(?:\b(?:tel(?:ephone)?|phone|mobile|cell)\s*[:：]?\s*|電話\s*[:：]?\s*|携帯(?:電話)?\s*[:：]?\s*|連絡先\s*[:：]?\s*)/iu;
const featureUrlTelephoneCandidatePattern = /[+\d][\d\s().+\-/‐‑‒–—―−]*\d/gu;

function featureImageUrlContainsPersonalInformation(url: string): boolean {
  let path = url;
  if (/^https:\/\//iu.test(url)) {
    try {
      const parsed = new URL(url);
      if (parsed.username || parsed.password) return true;
      path = `${parsed.pathname}${parsed.search}${parsed.hash}`;
    } catch {
      return true;
    }
  }
  try {
    path = decodeURIComponent(path);
  } catch {
    return true;
  }
  if (featureUrlEmailPattern.test(path)) return true;
  const hasTelephonePrefix = featureUrlTelephonePrefixPattern.test(path);
  for (const match of path.matchAll(featureUrlTelephoneCandidatePattern)) {
    const candidate = match[0];
    const digits = candidate.replace(/\D/gu, "").length;
    if (hasTelephonePrefix ? digits >= 7 : digits >= 9 && /[^\d]/u.test(candidate)) return true;
  }
  return false;
}

function isFeatureSlugUniqueFailure(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const messages = [error.message];
  if ((error.message === "D1_ERROR" || error.message.startsWith("D1_ERROR:")) && error.cause instanceof Error) {
    messages.push(error.cause.message);
  }
  return messages.some(message => /idx_public_feature_entries_slug|public_feature_entries\.slug|idx_obs_event_sessions_feature_slug|public_program_feature_slug/iu.test(message));
}

function configMatches(
  session: PublicProgramReceiverSession,
  program: PublicProgram,
  digest: string,
): boolean {
  return session.config.schema === PUBLIC_PROGRAM_RECEIVER_SCHEMA
    && session.config.source === "nocosil"
    && session.config.publicProgramSchema === program.schema
    && session.config.publicProgramDigest === digest
    && session.config.profile === program.profile;
}

async function success(
  dependencies: PublicProgramReceiverDependencies,
  program: PublicProgram,
  session: PublicProgramReceiverSession,
  replayed: boolean,
): Promise<PublicProgramReceiverResult> {
  const rally = program.profile === "stamp_rally"
    ? await dependencies.loadRally(session.sessionId)
    : null;
  return {
    status: replayed ? 200 : 201,
    body: {
      schema: PUBLIC_PROGRAM_RECEIVER_SCHEMA,
      replayed,
      publicationState: session.config.public_listed === true ? "public" : "created_private",
      programId: session.sessionId,
      profile: program.profile,
      ...(program.feature ? { feature: program.feature } : {}),
      session,
      rally,
    },
  };
}

export function decodePublicProgramHandoffPayload(payload: string): PublicProgram {
  const encoded = payload.trim();
  if (!/^[A-Za-z0-9_-]{1,32768}$/u.test(encoded)) throw new ProgramInputError("handoff");
  const normalized = encoded.replace(/-/gu, "+").replace(/_/gu, "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  try {
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    const parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    return parsePublicProgram(parsed, true);
  } catch (error) {
    if (error instanceof ProgramInputError) throw error;
    throw new ProgramInputError("handoff");
  }
}

async function publicEventCode(program: PublicProgram, attempt: number): Promise<string> {
  if (attempt === 0) return ("P" + program.requestId.replace(/-/gu, "").slice(0, 7)).toUpperCase();
  const digest = await programDigest({ schema: "zukan.public-program-code/v1", requestId: program.requestId, attempt });
  return "P" + (BigInt("0x" + digest) % (36n ** 7n)).toString(36).padStart(7, "0").toUpperCase();
}

function isEventCodeUniqueFailure(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const messages = [error.message];
  // D1 exposes SQLite detail in message and (on older bindings) cause.message.
  if ((error.message === "D1_ERROR" || error.message.startsWith("D1_ERROR:")) && error.cause instanceof Error) {
    messages.push(error.cause.message);
  }
  return messages.some(message => /^(?:D1_ERROR:\s*)?UNIQUE constraint failed: observation_event_sessions\.event_code(?:: SQLITE_CONSTRAINT(?:_UNIQUE)?)?$/u.test(message.trim()));
}

async function writeWithAvailableEventCode(
  dependencies: PublicProgramReceiverDependencies,
  program: PublicProgram,
  digest: string,
  confirmed: boolean,
  statements: (eventCode: string | null) => PublicProgramReceiverStatement[],
): Promise<PublicProgramReceiverResult | null> {
  // Keep established short invite codes. Only a confirmed collision with another
  // session permits a bounded deterministic alternative; requestId stays canonical.
  for (let attempt = 0; attempt < 8; attempt++) {
    const eventCode = confirmed && !program.feature ? await publicEventCode(program, attempt) : null;
    try {
      await dependencies.database.batch(statements(eventCode));
      return null;
    } catch (error) {
      const existing = program.feature
        ? await dependencies.loadFeatureSession(program.requestId)
        : await dependencies.loadSession(program.requestId);
      if (existing) {
        if (existing.organizerUserId !== dependencies.actorUserId || !configMatches(existing, program, digest)) {
          return { status: 409, body: { error: "public_program_idempotency_conflict" } };
        }
        if (!confirmed || existing.config.public_listed === true) {
          return success(dependencies, program, existing, true);
        }
      }
      if (program.feature && isFeatureSlugUniqueFailure(error)) {
        return { status: 409, body: { error: "public_program_slug_conflict" } };
      }
      if (!isEventCodeUniqueFailure(error)) {
        return { status: 500, body: { error: "public_program_receive_failed" } };
      }
      const codeOwner = eventCode ? await dependencies.loadSessionByEventCode(eventCode) : null;
      if (!codeOwner || codeOwner.sessionId === program.requestId) {
        return { status: 500, body: { error: "public_program_receive_failed" } };
      }
    }
  }
  return { status: 500, body: { error: "public_program_event_code_unavailable" } };
}

export async function receivePublicProgram(
  dependencies: PublicProgramReceiverDependencies,
): Promise<PublicProgramReceiverResult> {
  let program: PublicProgram;
  try {
    program = parsePublicProgram(dependencies.body.program, true);
  } catch (error) {
    return {
      status: 400,
      body: {
        error: "public_program_invalid",
        field: error instanceof ProgramInputError ? error.field : "program",
      },
    };
  }
  if ([program.title, program.placeLabel, program.description, program.conditions,
    ...program.stations.map((station) => station.name),
    ...(program.guides ?? []).flatMap((guide) => [guide.name, guide.intro]),
    ...(program.feature
      ? [
          program.feature.slug,
          program.feature.lead,
          program.feature.author,
          ...program.feature.references.places,
          ...program.feature.references.records,
          ...program.feature.references.species,
          ...program.feature.body.flatMap(featureBlockTexts),
        ]
      : [])]
    .some(containsDiscoveryPersonalInformation)
    || (program.feature !== undefined
      && program.feature.body.some((block) => block.type === "image" && featureImageUrlContainsPersonalInformation(block.url)))) {
    return { status: 422, body: { error: "public_program_personal_information" } };
  }

  const digest = await programDigest(program);
  const confirmPublication = dependencies.body.confirmPublication === true;
  const existing = program.feature
    ? await dependencies.loadFeatureSession(program.requestId)
    : await dependencies.loadSession(program.requestId);
  const slugOwner = program.feature
    ? await dependencies.loadSessionByFeatureSlug(program.feature.slug)
    : null;
  if (existing) {
    if (
      existing.organizerUserId !== dependencies.actorUserId
      || !configMatches(existing, program, digest)
    ) {
      return { status: 409, body: { error: "public_program_idempotency_conflict" } };
    }
    if (slugOwner && slugOwner.sessionId !== program.requestId) {
      return { status: 409, body: { error: "public_program_slug_conflict" } };
    }
    if (confirmPublication && existing.config.public_listed !== true) {
      const confirmedConfig = receiverConfig(program, digest, true);
      const writeFailure = await writeWithAvailableEventCode(dependencies, program, digest, true, (eventCode) => [
        program.feature
          ? dependencies.database.prepare(
            "UPDATE public_feature_entries SET title = ?, slug = ?, config_json = ?, updated_at = CURRENT_TIMESTAMP WHERE session_id = ? AND organizer_user_id = ?"
          ).bind(program.title, program.feature.slug, JSON.stringify(confirmedConfig), program.requestId, dependencies.actorUserId)
          : dependencies.database.prepare(
            "UPDATE observation_event_sessions SET event_code = COALESCE(event_code, ?), config_json = ?, updated_at = CURRENT_TIMESTAMP WHERE session_id = ? AND organizer_user_id = ?"
          ).bind(eventCode, JSON.stringify(confirmedConfig), program.requestId, dependencies.actorUserId),
      ]);
      if (writeFailure) return writeFailure;
      const promoted = program.feature
        ? await dependencies.loadFeatureSession(program.requestId)
        : await dependencies.loadSession(program.requestId);
      if (!promoted || promoted.organizerUserId !== dependencies.actorUserId || !configMatches(promoted, program, digest) || promoted.config.public_listed !== true) {
        return { status: 500, body: { error: "public_program_publication_readback_failed" } };
      }
      return success(dependencies, program, promoted, true);
    }
    return success(dependencies, program, existing, true);
  }
  if (slugOwner) {
    return { status: 409, body: { error: "public_program_slug_conflict" } };
  }

  const config = receiverConfig(program, digest, confirmPublication);
  const featurePublishedAt = program.feature?.publishedAt;
  const statements = (eventCode: string | null): PublicProgramReceiverStatement[] => {
    const result: PublicProgramReceiverStatement[] = program.feature
      ? [
        dependencies.database.prepare(
          "INSERT INTO public_feature_entries (session_id, organizer_user_id, title, slug, started_at, config_json) VALUES (?, ?, ?, ?, ?, ?)"
        ).bind(
          program.requestId,
          dependencies.actorUserId,
          program.title,
          program.feature!.slug,
          program.startsAt || featurePublishedAt || new Date().toISOString(),
          JSON.stringify(config),
        ),
      ]
      : [
        dependencies.database.prepare(
          "INSERT INTO observation_event_sessions ("
          + "session_id, legacy_event_id, event_code, title, organizer_user_id, corporation_id, "
          + "plan, primary_mode, active_modes_json, location_lat, location_lng, location_radius_m, "
          + "started_at, ended_at, target_species_json, config_json, field_id, template_source_session_id"
          + ") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
        ).bind(
          program.requestId, null, eventCode, program.title, dependencies.actorUserId, null,
          "community", "discovery", JSON.stringify(["discovery"]), null, null, 1000,
          program.startsAt || featurePublishedAt || new Date().toISOString(), program.endsAt || null, JSON.stringify([]), JSON.stringify(config), null, null,
        ),
      ];

    if (program.profile === "stamp_rally") {
      const courseId = "program-rally-" + program.requestId;
      result.push(
        dependencies.database.prepare(
          "INSERT INTO observation_rally_courses "
          + "(course_id, session_id, title, status, config_json, created_by) "
          + "VALUES (?, ?, ?, ?, ?, ?)"
        ).bind(
          courseId,
          program.requestId,
          program.title,
          "preflight",
          JSON.stringify({ source: "nocosil", publicProgramDigest: digest }),
          dependencies.actorUserId,
        ),
      );
      for (const [index, station] of program.stations.entries()) {
        result.push(
          dependencies.database.prepare(
            "INSERT INTO observation_rally_stations ("
            + "station_id, course_id, field_id, code, name, description, lat, lng, radius_m, "
            + "polygon_json, route_geojson, is_private, access_note, danger_note, status, sort_order"
            + ") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?)"
          ).bind(
            "program-station-" + program.requestId + "-" + station.id,
            courseId, null, station.id, station.name, "", null, null, null,
            JSON.stringify(null), JSON.stringify(null), 0, "", "", index,
          ),
        );
      }
    }
    return result;
  };
  const writeFailure = await writeWithAvailableEventCode(dependencies, program, digest, confirmPublication, statements);
  if (writeFailure) return writeFailure;

  const created = program.feature
    ? await dependencies.loadFeatureSession(program.requestId)
    : await dependencies.loadSession(program.requestId);
  if (
    !created
    || created.organizerUserId !== dependencies.actorUserId
    || !configMatches(created, program, digest)
  ) {
    return { status: 500, body: { error: "public_program_readback_failed" } };
  }
  return success(dependencies, program, created, false);
}
