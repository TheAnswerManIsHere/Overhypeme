/**
 * The admin_config getters (lib/adminConfig.ts): each reads the row's `value`,
 * the only value a setting has since Debug mode went (docs/retired/debug-mode.md),
 * and answers the caller's default for a key with no row or an unreadable number.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { inArray } from "drizzle-orm";
import { db } from "@workspace/db";
import { adminConfigTable } from "@workspace/db/schema";

import { bustConfigCache, getConfigFloat, getConfigInt, getConfigString, getConfigStringWithSource } from "../lib/adminConfig.js";

const P = `t_getters_${randomUUID().slice(0, 8)}_`;
const K = { number: `${P}number`, word: `${P}word`, none: `${P}none` };

describe("the admin_config getters", () => {
  before(async () => {
    await db.insert(adminConfigTable).values([
      { key: K.number, value: "1000.5", dataType: "float", label: K.number, isPublic: false },
      { key: K.word, value: "a word", dataType: "string", label: K.word, isPublic: false },
    ]);
    bustConfigCache();
  });
  after(async () => {
    await db.delete(adminConfigTable).where(inArray(adminConfigTable.key, Object.values(K)));
    bustConfigCache();
  });

  it("read the stored value, and say it was the stored one", async () => {
    assert.equal(await getConfigInt(K.number, -1), 1000);
    assert.equal(await getConfigFloat(K.number, -1), 1000.5);
    assert.equal(await getConfigString(K.word, "x"), "a word");
    assert.deepEqual(await getConfigStringWithSource(K.word, "x"), { value: "a word", source: "admin_config_value" });
  });

  it("answer the default for a key with no row, and for a value that is not a number", async () => {
    assert.equal(await getConfigInt(K.none, 7), 7);
    assert.equal(await getConfigFloat(K.none, 7.5), 7.5);
    assert.equal(await getConfigString(K.none, "x"), "x");
    assert.deepEqual(await getConfigStringWithSource(K.none, "x"), { value: "x", source: "code_default" });
    assert.equal(await getConfigInt(K.word, 7), 7);
    assert.equal(await getConfigFloat(K.word, 7.5), 7.5);
  });
});
