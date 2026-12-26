/**
 * Someone Else's availability decision (plan docs/plans/PLAN_FRIEND_PHOTO_PROTECTIONS.md,
 * increment 1, intent 1 and 2): the switch is off unless saved on, and
 * unreadable reads as off; only the country code US is admitted (Q52: 1); a
 * missing country is refused on the published app only.
 */
import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { db } from "@workspace/db";
import { adminConfigTable } from "@workspace/db/schema";
import {
  countryOf, isSomeoneElseOn, locationAllows, setSomeoneElse, someoneElseAvailability, someoneElseRefusal, SOMEONE_ELSE_CONFIG_KEY,
} from "../lib/memberPictures/someoneElse.js";
import { someoneElseDefault } from "./helpers/someoneElseSwitch.js";
import { SOMEONE_TICK } from "../lib/photoConfirmationWording.js";

const req = (country?: string) => ({ get: (name: string) => (name.toLowerCase() === "cf-ipcountry" ? country : undefined) }) as never;

describe("Someone Else's availability", () => {
  after(someoneElseDefault);

  it("reads the country Cloudflare reports, trimmed and upper-cased; nothing when absent or blank", () => {
    assert.equal(countryOf(req(" us ")), "US");
    assert.equal(countryOf(req("")), null);
    assert.equal(countryOf(req()), null);
  });

  it("admits only the country code US: other countries and the US territories, which have their own codes, are refused", () => {
    assert.equal(locationAllows("US", {}), true);
    for (const c of ["CA", "MX", "GB", "DE", "PR", "GU", "VI", "AS", "MP", "UM", "XX", "T1"]) assert.equal(locationAllows(c, {}), false, c);
  });

  it("a missing country is refused on the published app and admitted anywhere else", () => {
    assert.equal(locationAllows(null, { REPLIT_DEPLOYMENT: "1" }), false);
    assert.equal(locationAllows(null, { REPLIT_DEPLOYMENT: "0" }), true);
    assert.equal(locationAllows(null, { APP_ENVIRONMENT: "staging", NODE_ENV: "production" }), true, "a production build elsewhere is not production");
    assert.equal(locationAllows("CA", { REPLIT_DEPLOYMENT: "0" }), false, "a reported country is checked everywhere");
  });

  it("the switch: off with no row, on only when saved on, the switch read before the country", async () => {
    await someoneElseDefault();
    assert.equal(await isSomeoneElseOn(), false);
    assert.equal(await someoneElseRefusal("US"), "off");
    assert.equal(await someoneElseRefusal("CA"), "off", "off says off, wherever the request is from");
    await setSomeoneElse(true, null);
    assert.equal(await someoneElseRefusal("US"), null);
    assert.equal(await someoneElseRefusal("CA"), "location");
    await db.update(adminConfigTable).set({ value: "yes" }).where(eq(adminConfigTable.key, SOMEONE_ELSE_CONFIG_KEY));
    assert.equal(await isSomeoneElseOn(), false, "any value but on is off");
    await setSomeoneElse(false, null);
    assert.equal(await isSomeoneElseOn(), false);
  });

  it("what the page reads: available, or the reason, explained only when it is the country", async () => {
    await someoneElseDefault();
    // The tick's words and version ride along whatever the answer (increment 2, intent 5).
    const tick = { version: SOMEONE_TICK.version, person: SOMEONE_TICK.person, pet: SOMEONE_TICK.pet };
    assert.deepEqual(await someoneElseAvailability(req("US")), { available: false, reason: "off", message: null, tick });
    await setSomeoneElse(true, null);
    assert.deepEqual(await someoneElseAvailability(req("US")), { available: true, reason: null, message: null, tick });
    assert.deepEqual(await someoneElseAvailability(req("FR")), {
      available: false, reason: "location", message: "Overhyping someone else is available in the United States only for now", tick,
    });
  });
});
