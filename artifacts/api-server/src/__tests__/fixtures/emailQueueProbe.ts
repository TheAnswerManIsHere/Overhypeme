/**
 * Child-process probe for `emailQueueing.test.ts`: a process with no Resend key,
 * which the shared test process is not. Answers `canQueueEmail` per role and
 * environment, then, as production's api role, queues the two account emails
 * for the account named in argv, and prints one JSON line.
 */
import { db } from "@workspace/db";
import { queuePasswordResetEmail, sendVerificationEmail } from "../../lib/accountEmails.js";
import { canQueueEmail, isEnabled } from "../../lib/email.js";
import { setProcessRole, type ProcessRole } from "../../lib/processRole.js";

const [id, email] = process.argv.slice(2) as [string, string];
const be = (role: ProcessRole, environment: string) => {
  setProcessRole(role);
  process.env.APP_ENVIRONMENT = environment;
};

const answers: Record<string, boolean> = {};
for (const role of ["api", "worker", "all"] as const) {
  for (const environment of ["production", "staging", "preview", "development"]) {
    be(role, environment);
    answers[`${role} ${environment}`] = canQueueEmail();
  }
}

be("api", "production");
const verification = await sendVerificationEmail(id, email);
await db.transaction((tx) => queuePasswordResetEmail(tx, id, email));

process.stdout.write(JSON.stringify({ enabled: isEnabled(), answers, verification }) + "\n");
process.exit(0);
