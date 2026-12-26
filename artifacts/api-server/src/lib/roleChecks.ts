/**
 * @purpose Imported by index.ts straight after bootChecks, so it runs before anything that reaches the database loads: reads the role from the start argument and refuses to start, naming what is missing, when that role lacks a setting it needs (lib/processRole.ts).
 * @subsystem hosting
 */
import { missingSettings, roleFrom, setProcessRole } from "./processRole";

const role = roleFrom(process.argv[2]);
const missing = missingSettings(role, process.env);
if (missing.length > 0) {
  throw new Error(`[start] the ${role} role cannot start without: ${missing.join(", ")}`);
}
setProcessRole(role);
