/**
 * An S3 server for the storage tests: SeaweedFS in a container, at the digest
 * the acceptance kit pins (e2e/acceptance/awsHostingKit.ts). With
 * `S3_CONTRACT_LIVE` and `S3_CONTRACT_BACKUP` naming two empty buckets, the
 * same tests run against the server the AWS settings already name instead,
 * which is how they are run on Amazon's own S3.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { CreateBucketCommand } from "@aws-sdk/client-s3";
import { s3ClientFor } from "../../lib/s3ObjectStorage.js";

const IMAGE = "chrislusf/seaweedfs@sha256:99e4fa17c0e5e449e75faa67957a6216b4c342f9c5ab868474c25d5f028c3aef";

export interface S3Server {
  live: string;
  backup: string;
  env: Record<string, string>;
  stop: () => void;
}

/** Why there is no server to test on, or null. CI always has Docker, so there it is never a reason to skip. */
export function s3Unavailable(): string | null {
  if (process.env["S3_CONTRACT_LIVE"] || process.env["CI"]) return null;
  return spawnSync("docker", ["info"], { stdio: "ignore" }).status === 0 ? null : "needs Docker, for an S3 server";
}

async function freePort(): Promise<number> {
  // Each of the server's parts also listens on its port plus ten thousand.
  for (;;) {
    const port = await new Promise<number>((resolve, reject) => {
      const s = net.createServer().once("error", reject).listen(0, "127.0.0.1", () => {
        const { port: p } = s.address() as net.AddressInfo;
        s.close(() => resolve(p));
      });
    });
    if (port < 55_000) return port;
  }
}

export async function startS3(): Promise<S3Server> {
  const [live, backup] = [process.env["S3_CONTRACT_LIVE"], process.env["S3_CONTRACT_BACKUP"]];
  if (live && backup) return { live, backup, env: { STORAGE_BACKEND: "s3" }, stop: () => {} };

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "s3-server-"));
  const config = path.join(dir, "s3.json");
  const [accessKey, secretKey] = ["storage-tests", "storage-tests-secret"];
  fs.writeFileSync(config, JSON.stringify({ identities: [{ name: "app", credentials: [{ accessKey, secretKey }], actions: ["Admin", "Read", "Write", "List", "Tagging"] }] }));
  fs.chmodSync(dir, 0o755);
  const [s3, master, volume, filer] = [await freePort(), await freePort(), await freePort(), await freePort()];
  const id = `s3-tests-${randomBytes(4).toString("hex")}`;
  const stop = () => {
    spawnSync("docker", ["rm", "-f", id], { stdio: "ignore" });
    fs.rmSync(dir, { recursive: true, force: true });
  };
  execFileSync("docker", ["run", "-d", "--name", id, "--network", "host", "-v", `${config}:/s3.json:ro`, IMAGE, "server", "-dir=/data", "-ip=127.0.0.1", "-s3", `-s3.port=${s3}`,
    "-s3.config=/s3.json", `-master.port=${master}`, `-volume.port=${volume}`, `-filer.port=${filer}`, "-volume.max=20", "-master.volumeSizeLimitMB=64"], { stdio: "pipe" });
  const env = { STORAGE_BACKEND: "s3", AWS_ENDPOINT_URL_S3: `http://127.0.0.1:${s3}`, AWS_REGION: "us-east-1", AWS_ACCESS_KEY_ID: accessKey, AWS_SECRET_ACCESS_KEY: secretKey };
  const client = s3ClientFor({ region: env.AWS_REGION, endpoint: env.AWS_ENDPOINT_URL_S3, credentials: { accessKeyId: accessKey, secretAccessKey: secretKey }, maxAttempts: 1 });
  try {
    for (const bucket of ["storage-live", "storage-backup"]) {
      for (const until = Date.now() + 60_000; ; await new Promise((r) => setTimeout(r, 250))) {
        try {
          await client.send(new CreateBucketCommand({ Bucket: bucket }));
          break;
        } catch (err) {
          if (/BucketAlready/.test((err as Error).name)) break;
          if (Date.now() > until) throw err;
        }
      }
    }
  } catch (err) {
    stop();
    throw err;
  }
  return { live: "storage-live", backup: "storage-backup", env, stop };
}
