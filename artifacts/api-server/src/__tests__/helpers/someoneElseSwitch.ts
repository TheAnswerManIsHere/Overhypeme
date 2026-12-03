/**
 * @purpose Test helper: turn the Someone Else switch on for a group of tests and back to its default, off, afterwards (plan docs/plans/PLAN_FRIEND_PHOTO_PROTECTIONS.md, increment 1). Files in a shard share one process and one database, so a group that needs it on says so in its own before and after.
 * @subsystem tooling
 */
import { eq } from "drizzle-orm";
import { db } from "@workspace/db";
import { adminConfigTable } from "@workspace/db/schema";
import { SOMEONE_ELSE_CONFIG_KEY, setSomeoneElse } from "../../lib/memberPictures/someoneElse.js";

export async function someoneElseOn(): Promise<void> {
  await setSomeoneElse(true, null);
}

/** Back to the default: no row, which is off. */
export async function someoneElseDefault(): Promise<void> {
  await db.delete(adminConfigTable).where(eq(adminConfigTable.key, SOMEONE_ELSE_CONFIG_KEY));
}
