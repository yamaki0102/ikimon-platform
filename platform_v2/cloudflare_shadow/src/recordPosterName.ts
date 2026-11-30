export async function resolveRecordPosterName(input: {
  owner: boolean;
  visibility: string | null | undefined;
  ownerUserId: string | null | undefined;
  lookup: (userId: string) => Promise<string | null | undefined>;
}): Promise<string | null> {
  const userId = input.ownerUserId?.trim() ?? "";
  if (input.owner || input.visibility !== "public" || !userId || userId.toLowerCase().startsWith("guest")) return null;
  try {
    const name = (await input.lookup(userId))?.trim() ?? "";
    return name || null;
  } catch {
    return null;
  }
}
