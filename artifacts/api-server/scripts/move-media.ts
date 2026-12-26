/**
 * Copies every stored object from one storage backend to an S3 server, each
 * with its bytes, identity, dates, owner and visibility (`src/lib/mediaMove.ts`,
 * docs/plans/PLAN_AWS_HOSTING.md, *Phase 2*):
 *
 *   move-media.ts --from <replit|local-double|s3> --to s3
 *
 * It moves the live bucket (`PRIVATE_OBJECT_DIR`) and, where one is set, the
 * backup bucket (`MEDIA_BACKUP_BUCKET`), each to the bucket of the same name;
 * both backends' settings are given together. Reads the source and never
 * changes it, writes over nothing, and may be run again. Prints counts and the
 * names of what failed, and exits 1 unless the two sides are equal at the end.
 */
import { installStdioGuard } from "../src/lib/stdioGuard.js";
installStdioGuard();

const { storageClient } = await import("../src/lib/storageClient.js");
const { backupBucket, liveBucket } = await import("../src/lib/mediaBackup/config.js");
const { moveBucket } = await import("../src/lib/mediaMove.js");

const arg = (name: string): string | undefined => {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : process.argv[i + 1];
};
const [from, to, live] = [arg("from"), arg("to"), liveBucket()];
if (!from || !to || from === to || !live) {
  console.error("usage: move-media.ts --from <replit|local-double|s3> --to s3, with PRIVATE_OBJECT_DIR set");
  process.exit(2);
}
let complete = true;
for (const bucket of [live, backupBucket()]) {
  if (!bucket) continue;
  const result = await moveBucket(storageClient(from), storageClient(to), bucket);
  console.log(JSON.stringify(result, null, 2));
  complete &&= result.complete;
}
process.exit(complete ? 0 : 1);
