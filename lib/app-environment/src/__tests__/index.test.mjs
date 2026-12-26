import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { APP_ENVIRONMENTS, appEnvironment, isHostedEnv, isOpenSite, isProductionEnv } from "../index.mjs";

describe("which environment a process is", () => {
  it("is the one APP_ENVIRONMENT names, whatever the build says", () => {
    for (const name of APP_ENVIRONMENTS) {
      for (const NODE_ENV of ["production", "development", "test", undefined]) {
        assert.equal(appEnvironment({ APP_ENVIRONMENT: name, NODE_ENV }), name);
      }
    }
  });

  it("refuses a name it does not know, and a production build that names none", () => {
    for (const value of ["prod", "Production", "live"]) {
      assert.throws(() => appEnvironment({ APP_ENVIRONMENT: value }), /APP_ENVIRONMENT/);
    }
    for (const value of [undefined, "", "  "]) {
      assert.throws(() => appEnvironment({ NODE_ENV: "production", APP_ENVIRONMENT: value }), /APP_ENVIRONMENT is not set/);
    }
  });

  it("is development or test on a developer's machine with nothing set", () => {
    assert.equal(appEnvironment({}), "development");
    assert.equal(appEnvironment({ NODE_ENV: "development", REPLIT_DEPLOYMENT: "0" }), "development");
    assert.equal(appEnvironment({ NODE_ENV: "test" }), "test");
  });

  it("is production in Replit's published deployment, which no other name can claim", () => {
    assert.equal(appEnvironment({ REPLIT_DEPLOYMENT: "1", NODE_ENV: "development" }), "production");
    assert.equal(appEnvironment({ REPLIT_DEPLOYMENT: "1", APP_ENVIRONMENT: "production" }), "production");
    assert.throws(() => appEnvironment({ REPLIT_DEPLOYMENT: "1", APP_ENVIRONMENT: "staging" }), /contradicts/);
  });

  it("staging and a test site are hosted and never production", () => {
    const table = APP_ENVIRONMENTS.map((name) => [name, isProductionEnv({ APP_ENVIRONMENT: name }), isHostedEnv({ APP_ENVIRONMENT: name }), isOpenSite({ APP_ENVIRONMENT: name })]);
    assert.deepEqual(table, [
      ["production", true, true, true],
      ["staging", false, true, true],
      ["preview", false, true, false],
      ["development", false, false, false],
      ["test", false, false, false],
    ]);
  });
});
