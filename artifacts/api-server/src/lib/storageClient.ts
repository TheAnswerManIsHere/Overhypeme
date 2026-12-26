/**
 * @purpose The one object-storage client every storage call goes through: the Replit-sidecar GCS client, an S3 server when STORAGE_BACKEND=s3, or the local double when it names that.
 * @subsystem storage
 */
import { Storage } from "@google-cloud/storage";
import { selectedBackend } from "./doubleSelection";
import { LocalObjectStorage, type BucketClient } from "./localObjectStorage";
import { S3ObjectStorage, s3ClientFor } from "./s3ObjectStorage";

const REPLIT_SIDECAR_ENDPOINT = "http://127.0.0.1:1106";

export const objectStorageClient = new Storage({
  credentials: {
    audience: "replit",
    subject_token_type: "access_token",
    token_url: `${REPLIT_SIDECAR_ENDPOINT}/token`,
    type: "external_account",
    credential_source: {
      url: `${REPLIT_SIDECAR_ENDPOINT}/credential`,
      format: {
        type: "json",
        subject_token_field_name: "access_token",
      },
    },
    universe_domain: "googleapis.com",
  },
  projectId: "",
});

/** One S3 client per server named, kept for its connections. */
const s3Storage = new Map<string, S3ObjectStorage>();
function s3FromSettings(): S3ObjectStorage {
  const endpoint = process.env.AWS_ENDPOINT_URL_S3 || undefined;
  const region = process.env.AWS_REGION;
  const key = `${region} ${endpoint}`;
  let storage = s3Storage.get(key);
  if (!storage) s3Storage.set(key, (storage = new S3ObjectStorage(s3ClientFor({ region, endpoint }))));
  return storage;
}

/**
 * The client `STORAGE_BACKEND` names: the sidecar GCS client when unset, an S3
 * server for `s3`, or the local double for `local-double` (`doubleSelection.ts`
 * refuses that in a production boot, and re-checks here). `backend` names one
 * outright, for the mover, which holds two at once. `objectStorageClient` stays
 * exported for the maintenance scripts that only ever run against Replit's bucket.
 */
export function storageClient(backend: string | undefined = process.env.STORAGE_BACKEND): BucketClient {
  switch (selectedBackend("STORAGE_BACKEND", { ...process.env, STORAGE_BACKEND: backend })) {
    case "s3":
      return s3FromSettings();
    case "local-double":
      // Cheap (no I/O); selectedBackend has already refused a missing or relative dir.
      return new LocalObjectStorage(process.env.STORAGE_DOUBLE_DIR ?? "");
    default:
      return objectStorageClient as unknown as BucketClient;
  }
}
