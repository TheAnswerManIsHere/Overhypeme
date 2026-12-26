/**
 * @purpose Stored files on any server that speaks the S3 interface, behind the same client the Google bucket and the local double answer to: exact object states, create-only writes and changes conditional on a state, which S3 does not have, are kept by an identity stored with each object and a per-object lock.
 * @subsystem storage
 *
 * Selected by `STORAGE_BACKEND=s3`. The server, the region and the keys come
 * from the AWS SDK's own settings (`AWS_REGION`, `AWS_ENDPOINT_URL_S3`, the
 * task's role or `AWS_ACCESS_KEY_ID`…). Nothing here is Amazon's alone, so
 * another S3 server replaces it by configuration; `s3ObjectStorage.test.ts` is
 * what such a server must pass. Plan: docs/plans/PLAN_AWS_HOSTING.md, *Storage
 * on S3*.
 *
 * How each thing the callers rely on is kept, without bucket versioning:
 *  - **Generation**: a creation id this module makes when an object is
 *    written, the same for that object's life. **Metageneration**: a revision,
 *    1 and up, that advances with each metadata change. A later object of the
 *    same name is another creation.
 *  - Both travel with the object, in one metadata field with its checksum,
 *    original creation time and custom metadata (`Envelope`): S3 lowercases
 *    metadata names and allows 2 KB in all, so the field is refused, never
 *    cut, when it is too large.
 *  - **Create-only** is S3's own `If-None-Match: *`.
 *  - **Conditional changes** read the state and make the change under the
 *    object's lock (`objectLock.ts`). Every writer is this app.
 *  - **Reading a pinned state** returns the bytes and their identity in one
 *    answer, and is not-found when they are not the ones asked for. There is
 *    no reading of a replaced state.
 *  - **Copies** are made from such a read, never by the server, so a copy can
 *    only hold the state it is named for.
 *  - **Times** are the storage server's clock, which counts whole seconds
 *    (`clockGranularityMs`; the capture waits out the second it opens in).
 */
import { createHash, randomInt } from "node:crypto";
import { Readable } from "node:stream";
import {
  CopyObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
  type S3ClientConfig,
} from "@aws-sdk/client-s3";
import type { File } from "@google-cloud/storage";
import { type BucketClient, isOpaqueKey } from "./localObjectStorage";
import { withObjectLock } from "./objectLock";

const FIELD = "overhype";
/** S3's limit on an object's own metadata, names and values together. */
const METADATA_LIMIT = 2048;
const LIST_CONCURRENCY = 32;
const DEFAULT_TYPE = "application/octet-stream";

/** What is stored in the one metadata field, as base64url of its JSON. */
interface Envelope {
  /** Creation id. */
  i: string;
  /** Revision. */
  r: number;
  /** Base64 MD5 of the bytes. */
  h: string;
  /** Creation time, where the server's own time for the object is not it: after a metadata change, or a move. */
  c?: string;
  /** Last change, for an object moved here with its original dates. */
  u?: string;
  /** The custom metadata callers set. */
  m: Record<string, string>;
}

/** An object's state, in the shape the callers read off Google's client. */
export interface S3State {
  generation: string;
  metageneration: string;
  timeCreated: string;
  updated: string;
  contentType: string;
  size: number;
  md5Hash: string;
  metadata: Record<string, string>;
}

type Preconditions = { ifGenerationMatch?: number | string; ifMetagenerationMatch?: number | string };
type Failure = Error & { code: number };

const failure = (code: number, message: string): Failure => Object.assign(new Error(message), { code });
const notFound = (name: string) => failure(404, `No such object: ${name}`);
const preconditionFailed = (name: string) => failure(412, `Precondition failed: ${name}`);
const md5 = (bytes: Buffer) => createHash("md5").update(bytes).digest("base64");
const statusOf = (err: unknown) => (err as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode;

/**
 * A creation id: digits only, as the backup's keys need, and later ones sort
 * after earlier ones and after every id Google gave (16 digits). Two in one
 * millisecond differ by their last six.
 */
export const creationId = (): string => `${Date.now()}${String(randomInt(1_000_000)).padStart(6, "0")}`;

function encode(name: string, e: Envelope): Record<string, string> {
  const value = Buffer.from(JSON.stringify(e)).toString("base64url");
  const size = FIELD.length + value.length;
  if (size > METADATA_LIMIT) throw failure(400, `the metadata of ${name} takes ${size} bytes and S3 keeps ${METADATA_LIMIT}: nothing was written`);
  return { [FIELD]: value };
}

interface Answer {
  Metadata?: Record<string, string>;
  LastModified?: Date;
  ContentType?: string;
  ContentLength?: number;
}

function decode(name: string, a: Answer): S3State {
  let e: Envelope | null = null;
  try {
    e = JSON.parse(Buffer.from(a.Metadata?.[FIELD] ?? "", "base64url").toString("utf8")) as Envelope;
  } catch { /* named below */ }
  if (!e || !/^\d+$/.test(e.i) || !Number.isInteger(e.r) || !a.LastModified) {
    throw new Error(`the state of ${name} cannot be established: it was not written by this app`);
  }
  const at = a.LastModified.toISOString();
  return {
    generation: e.i,
    metageneration: String(e.r),
    timeCreated: e.c ?? e.u ?? at,
    updated: e.u ?? at,
    contentType: a.ContentType ?? DEFAULT_TYPE,
    size: a.ContentLength ?? 0,
    md5Hash: e.h,
    metadata: e.m,
  };
}

/** Whether `current` (null: no object) meets the preconditions, as Google reads them. */
function meets(pre: Preconditions, current: S3State | null): boolean {
  if (pre.ifGenerationMatch !== undefined) {
    const want = String(pre.ifGenerationMatch);
    if (want === "0" ? current !== null : current?.generation !== want) return false;
  }
  return pre.ifMetagenerationMatch === undefined || current?.metageneration === String(pre.ifMetagenerationMatch);
}

export class S3File {
  /** Set by a listing, as Google's client fills `File#metadata`. */
  metadata: Partial<S3State> = {};

  constructor(
    private readonly s3: S3Client,
    private readonly bucketName: string,
    readonly name: string,
    /** A handle on one creation (`bucket.file(name, { generation })`). */
    private readonly generation?: string,
  ) {}

  private get at() {
    return { Bucket: this.bucketName, Key: this.name };
  }

  /** The object's state, or null when there is none (or it is not the creation this handle names). */
  private async state(): Promise<S3State | null> {
    if (!isOpaqueKey(this.name)) return null;
    let answer: Answer;
    try {
      answer = await this.s3.send(new HeadObjectCommand(this.at));
    } catch (err) {
      if (statusOf(err) === 404) return null;
      throw err;
    }
    const state = decode(this.name, answer);
    return this.generation !== undefined && state.generation !== this.generation ? null : state;
  }

  private async mustState(): Promise<S3State> {
    const state = await this.state();
    if (!state) throw notFound(this.name);
    return state;
  }

  /** The bytes with the identity they came with, in one answer. */
  private async read(range?: string): Promise<{ state: S3State; body: Readable }> {
    if (!isOpaqueKey(this.name)) throw notFound(this.name);
    try {
      const answer = await this.s3.send(new GetObjectCommand({ ...this.at, ...(range ? { Range: range } : {}) }));
      const body = answer.Body as Readable;
      try {
        const state = decode(this.name, answer);
        if (this.generation !== undefined && state.generation !== this.generation) throw notFound(this.name);
        return { state, body };
      } catch (err) {
        body.destroy();
        throw err;
      }
    } catch (err) {
      if (statusOf(err) === 404) throw notFound(this.name);
      throw err;
    }
  }

  private async readWhole(): Promise<{ state: S3State; bytes: Buffer }> {
    const { state, body } = await this.read();
    const chunks: Buffer[] = [];
    for await (const chunk of body) chunks.push(chunk as Buffer);
    const bytes = Buffer.concat(chunks);
    if (md5(bytes) !== state.md5Hash) throw new Error(`${this.name} was read with a checksum that is not its own`);
    return { state, bytes };
  }

  async exists(): Promise<[boolean]> {
    return [(await this.state()) !== null];
  }

  async getMetadata(): Promise<[S3State]> {
    return [await this.mustState()];
  }

  async download(): Promise<[Buffer]> {
    return [(await this.readWhole()).bytes];
  }

  /** `start` and `end` are inclusive byte places, as in Google's client. Asks for nothing until it is read. */
  createReadStream(range: { start?: number; end?: number } = {}): Readable {
    const asked = range.start === undefined && range.end === undefined ? undefined : `bytes=${range.start ?? 0}-${range.end ?? ""}`;
    const read = () => this.read(asked);
    return Readable.from(
      (async function* () {
        const { body } = await read();
        yield* body;
      })(),
      { objectMode: false },
    );
  }

  private async put(bytes: Buffer, contentType: string | undefined, e: Envelope, createOnly: boolean): Promise<void> {
    if (!isOpaqueKey(this.name)) throw new Error(`refusing a key with an empty, "." or ".." segment: ${this.name}`);
    const command = {
      ...this.at,
      Body: bytes,
      ContentLength: bytes.byteLength,
      ContentMD5: e.h,
      ContentType: contentType ?? DEFAULT_TYPE,
      Metadata: encode(this.name, e),
      ...(createOnly ? { IfNoneMatch: "*" } : {}),
    };
    for (let attempt = 1; ; attempt++) {
      try {
        await this.s3.send(new PutObjectCommand(command));
        return;
      } catch (err) {
        // 409: another write of the name was under way; asked again, S3 says which came first.
        if (createOnly && statusOf(err) === 409 && attempt < 5) {
          await new Promise((r) => setTimeout(r, 50 * attempt));
          continue;
        }
        if (statusOf(err) !== 412 && statusOf(err) !== 409) throw err;
        // Refused because it exists. It may be this very write, whose answer was lost and which the client sent again.
        if ((await this.state())?.generation === e.i) return;
        throw preconditionFailed(this.name);
      }
    }
  }

  /** A new creation, with its metadata. Create-only with `ifGenerationMatch: 0`; otherwise it replaces what the preconditions allow. */
  async save(
    data: Buffer,
    options: { contentType?: string; metadata?: { metadata?: Record<string, string> }; preconditionOpts?: Preconditions } = {},
  ): Promise<void> {
    if (!Buffer.isBuffer(data)) throw new TypeError("s3 storage: save() takes a Buffer");
    await this.write(data, options.contentType, options.metadata?.metadata ?? {}, options.preconditionOpts);
  }

  private async write(bytes: Buffer, contentType: string | undefined, metadata: Record<string, string>, pre: Preconditions = {}): Promise<string> {
    const e: Envelope = { i: creationId(), r: 1, h: md5(bytes), m: metadata };
    if (String(pre.ifGenerationMatch) === "0") await this.put(bytes, contentType, e, true);
    else {
      await withObjectLock(this.bucketName, this.name, async (assertHeld) => {
        if (!meets(pre, await this.state())) throw preconditionFailed(this.name);
        assertHeld();
        await this.put(bytes, contentType, e, false);
      });
    }
    return e.i;
  }

  /** The next revision of the same creation: the entries given replace theirs, and null removes one. */
  async setMetadata(update: { metadata?: Record<string, string | null> }, pre: Preconditions = {}): Promise<[S3State]> {
    return withObjectLock(this.bucketName, this.name, async (assertHeld) => {
      const current = await this.state();
      if (!meets(pre, current)) throw preconditionFailed(this.name);
      if (!current) throw notFound(this.name);
      const merged = { ...current.metadata };
      for (const [k, v] of Object.entries(update.metadata ?? {})) {
        if (v === null) delete merged[k];
        else merged[k] = v;
      }
      const e: Envelope = { i: current.generation, r: Number(current.metageneration) + 1, h: current.md5Hash, c: current.timeCreated, m: merged };
      const Metadata = encode(this.name, e);
      assertHeld();
      // Onto itself: S3 has no other way to change an object's metadata.
      await this.s3.send(
        new CopyObjectCommand({
          ...this.at,
          CopySource: `${this.bucketName}/${this.name.split("/").map(encodeURIComponent).join("/")}`,
          MetadataDirective: "REPLACE",
          Metadata,
          ContentType: current.contentType,
        }),
      );
      return [await this.mustState()] as [S3State];
    });
  }

  /** This state's bytes as a new creation at `destination`, which may be in another bucket. Its own metadata goes along unless other is given. */
  async copy(
    destination: File,
    options: { contentType?: string; metadata?: Record<string, string>; preconditionOpts?: Preconditions } = {},
  ): Promise<[File]> {
    const to = destination as unknown as S3File;
    const createOnly = String(options.preconditionOpts?.ifGenerationMatch) === "0";
    // Asked first, so that work already done is not downloaded again.
    if (createOnly && (await to.state())) throw preconditionFailed(to.name);
    const { state, bytes } = await this.readWhole();
    const id = await to.write(bytes, options.contentType ?? state.contentType, options.metadata ?? state.metadata, options.preconditionOpts);
    const made = await to.state();
    if (!made || made.generation !== id || made.md5Hash !== state.md5Hash || made.size !== state.size) {
      throw new Error(`the copy of ${this.name} at ${to.name} is not what was written`);
    }
    return [destination];
  }

  async delete(options: Preconditions & { ignoreNotFound?: boolean } = {}): Promise<void> {
    await withObjectLock(this.bucketName, this.name, async (assertHeld) => {
      const current = await this.state();
      if (!meets(options, current)) throw preconditionFailed(this.name);
      if (!current) {
        if (options.ignoreNotFound) return;
        throw notFound(this.name);
      }
      assertHeld();
      await this.s3.send(new DeleteObjectCommand(this.at));
    });
  }

  /**
   * Puts an object here as it was elsewhere: create-only, with its identity,
   * dates and metadata, so everything the backup recorded about it still names
   * it. For `mediaMove.ts` alone.
   */
  async putAsWas(bytes: Buffer, was: S3State): Promise<void> {
    if (md5(bytes) !== was.md5Hash) throw new Error(`${this.name} does not have the checksum it was recorded with`);
    const e: Envelope = { i: was.generation, r: Number(was.metageneration), h: was.md5Hash, c: was.timeCreated, u: was.updated, m: was.metadata };
    // Its identity is the source's, so finding it here says nothing about who put it: asked before, not after.
    if (await this.state()) throw preconditionFailed(this.name);
    await this.put(bytes, was.contentType, e, true);
  }
}

export class S3ObjectStorage implements BucketClient {
  readonly clockGranularityMs = 1000;

  constructor(private readonly s3: S3Client) {}

  bucket(bucketName: string) {
    const { s3 } = this;
    // The callers are typed against Google's File; S3File is the subset they use, as the local double is.
    const file = (name: string, options?: { generation?: number | string }): File =>
      new S3File(s3, bucketName, name, options?.generation === undefined ? undefined : String(options.generation)) as unknown as File;
    return {
      file,
      /** Every object under `prefix` in name order. S3's listing carries no metadata, so each one's is read. */
      getFiles: async (options?: { prefix?: string }): Promise<[File[]]> => {
        const names: string[] = [];
        for (let next: string | undefined; ; ) {
          const page = await s3.send(new ListObjectsV2Command({ Bucket: bucketName, Prefix: options?.prefix, ContinuationToken: next }));
          for (const o of page.Contents ?? []) if (o.Key) names.push(o.Key);
          if (!page.IsTruncated) break;
          next = page.NextContinuationToken;
          if (!next) throw new Error(`the listing of ${bucketName} stopped before its end`);
        }
        const found = new Array<File | null>(names.length).fill(null);
        let at = 0;
        const worker = async () => {
          while (at < names.length) {
            const i = at++;
            const f = file(names[i]!);
            try {
              [f.metadata] = await f.getMetadata();
            } catch (err) {
              if ((err as { code?: number }).code === 404) continue; // deleted since the listing
              throw err;
            }
            found[i] = f;
          }
        };
        await Promise.all(Array.from({ length: Math.min(LIST_CONCURRENCY, names.length) }, worker));
        return [found.filter((f) => f !== null)];
      },
    };
  }
}

/** A client for the server the settings name. With an address of its own, buckets are named in the path, as servers other than Amazon's need. */
export function s3ClientFor(config: S3ClientConfig & { endpoint?: string }): S3Client {
  return new S3Client({
    ...config,
    forcePathStyle: Boolean(config.endpoint),
    // Newer checksum headers are refused by some S3 servers; every write here carries its MD5, which all of them check.
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });
}
